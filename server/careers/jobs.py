import json
from contextlib import closing
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, uuid4, uuid5

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.careers.resumes import resume_file_url
from server.careers.time import normalize_time, parse_time
from server.documents.catalog import available_document
from server.documents.repository import decode_document
from server.storage.db import connect

router = APIRouter(prefix="/api/jobs")
JobStatus = Literal["to_apply", "applied", "interviewing", "offer", "closed", "rejected"]


class JobInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company: str = Field(min_length=1, max_length=200)
    title: str = Field(min_length=1, max_length=200)
    url: str = Field(default="", max_length=2000)
    description: str = Field(default="", max_length=20000)
    status: JobStatus = "to_apply"
    notes: str = Field(default="", max_length=4000)

    channel: str = Field(default="", max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=20)
    tracked_resume_id: str | None = None
    submitted_at: datetime | None = None
    interview_at: datetime | None = None

    @field_validator("submitted_at", "interview_at", mode="before")
    @classmethod
    def validate_timestamp(cls, value):
        return parse_time(value) if value is not None else None

    @field_validator("tags")
    @classmethod
    def validate_tags(cls, values):
        cleaned = list(dict.fromkeys(value.strip() for value in values if value.strip()))
        if any(len(value) > 40 for value in cleaned):
            raise ValueError("标签最多 40 字符")
        return cleaned

    @field_validator("company", "title")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Required field")
        return value.strip()

    @field_validator("url")
    @classmethod
    def safe_url(cls, value: str) -> str:
        if value and (urlsplit(value).scheme not in {"http", "https"} or not urlsplit(value).netloc):
            raise ValueError("Invalid URL")
        return value


class JobPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company: str | None = None
    title: str | None = None
    url: str | None = None
    description: str | None = None
    status: JobStatus | None = None
    notes: str | None = None

    channel: str | None = None
    tags: list[str] | None = None
    tracked_resume_id: str | None = None
    submitted_at: str | None = None
    interview_at: str | None = None

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set or any(getattr(self, field) is None for field in self.model_fields_set - {"tracked_resume_id", "submitted_at", "interview_at"}):
            raise ValueError("Empty patch or null field")
        return self


class DocumentLinks(BaseModel):
    model_config = ConfigDict(extra="forbid")
    document_ids: list[str] = Field(max_length=100)

    @field_validator("document_ids")
    @classmethod
    def unique(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate documents")
        return ids


JOB_SELECT = """SELECT j.*,
    COALESCE(j.submitted_at, (SELECT max(a.submitted_at) FROM applications a WHERE a.job_id=j.id)) AS display_submitted_at,
    (SELECT a.resume_version_id FROM applications a WHERE a.job_id=j.id
     ORDER BY a.submitted_at DESC,a.id LIMIT 1) AS latest_resume_id,
    COALESCE(r.label, (SELECT rv.label FROM applications a JOIN resume_versions rv ON rv.id=a.resume_version_id
                      WHERE a.job_id=j.id ORDER BY a.submitted_at DESC,a.id LIMIT 1)) AS resume_label,
    (SELECT min(due_at) FROM reminders m WHERE m.job_id=j.id AND m.kind='interview' AND m.completed_at IS NULL) AS interview_at
    FROM jobs j LEFT JOIN resume_versions r ON r.id=j.tracked_resume_id"""


def public_job(row):
    job = dict(row)
    job.pop("deleted")
    if job.pop("rejected"):
        job["status"] = "rejected"
    job["tags"] = json.loads(job["tags"])
    job["submitted_at"] = job.pop("display_submitted_at")
    return job


def interview_id(job_id: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"mini-paw:job-interview:{job_id}"))


def write_interview(connection, job_id: str, when: datetime | None):
    existing = connection.execute(
        "SELECT id FROM reminders WHERE job_id=? AND kind='interview' AND completed_at IS NULL ORDER BY due_at,id LIMIT 1",
        (job_id,),
    ).fetchone()
    reminder = existing["id"] if existing else interview_id(job_id)
    if when is None:
        connection.execute("DELETE FROM reminders WHERE id=? AND completed_at IS NULL", (reminder,))
    else:
        connection.execute(
            """INSERT INTO reminders(id,job_id,kind,due_at) VALUES (?,?,'interview',?)
               ON CONFLICT(id) DO UPDATE SET due_at=excluded.due_at,completed_at=NULL""",
            (reminder, job_id, normalize_time(when)),
        )


def job_columns(data: JobInput):
    values = data.model_dump(exclude={"interview_at"})
    values["rejected"] = int(data.status == "rejected")
    if data.status == "rejected":
        values["status"] = "closed"
    values["tags"] = json.dumps(data.tags, ensure_ascii=False)
    values["submitted_at"] = normalize_time(data.submitted_at) if data.submitted_at else None
    return values


def verify_resume(connection, id: str | None):
    if id is not None and not connection.execute("SELECT 1 FROM resume_versions WHERE id=?", (id,)).fetchone():
        raise HTTPException(404, "找不到简历版本")


@router.get("")
def list_jobs(request: Request, status: JobStatus | None = None):
    with closing(connect(request.app.state.db_path)) as connection:
        where = " WHERE j.deleted=0"
        params = ()
        if status is not None:
            where += " AND j.status=? AND j.rejected=?"
            params = ("closed" if status == "rejected" else status, int(status == "rejected"))
        rows = connection.execute(JOB_SELECT + where + " ORDER BY j.company,j.title,j.id", params)
        return {"items": [public_job(row) for row in rows]}


@router.post("")
def create(data: JobInput, request: Request):
    id = str(uuid4())
    job = {"id": id} | job_columns(data)
    if data.submitted_at and job["status"] == "to_apply":
        job["status"] = "applied"
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        verify_resume(connection, data.tracked_resume_id)
        connection.execute(
            """INSERT INTO jobs(id,company,title,url,description,status,notes,channel,tags,tracked_resume_id,submitted_at,rejected)
               VALUES(:id,:company,:title,:url,:description,:status,:notes,:channel,:tags,:tracked_resume_id,:submitted_at,:rejected)""", job)
        if data.submitted_at and data.tracked_resume_id:
            connection.execute(
                "INSERT INTO applications(id,job_id,resume_version_id,submitted_at,notes) VALUES(?,?,?,?,?)",
                (str(uuid4()), id, data.tracked_resume_id, job["submitted_at"], data.notes),
            )
        write_interview(connection, id, data.interview_at)
        return public_job(connection.execute(JOB_SELECT + " WHERE j.id=?", (id,)).fetchone())


@router.delete("/{id}")
def delete(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        if not connection.execute("UPDATE jobs SET deleted=1 WHERE id=? AND deleted=0", (id,)).rowcount:
            raise HTTPException(404, "找不到岗位")
    return {"ok": True}


@router.get("/{id}")
def detail(id: str, request: Request):
    state = request.app.state
    with closing(connect(state.db_path)) as connection:
        row = connection.execute(JOB_SELECT + " WHERE j.id=? AND j.deleted=0", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到岗位")
        job = public_job(row)
        documents = [decode_document(item) for item in connection.execute(
            "SELECT d.* FROM documents d JOIN job_documents jd ON d.id=jd.document_id WHERE jd.job_id=? ORDER BY d.relative_path,d.id", (id,))]
        job["applications"] = [dict(item) for item in connection.execute(
            """SELECT a.*,r.label AS resume_label FROM applications a
               JOIN resume_versions r ON r.id=a.resume_version_id WHERE job_id=? ORDER BY submitted_at DESC,a.id""", (id,))]
        for item in job["applications"]:
            item["file_url"] = resume_file_url(item["resume_version_id"])
        job["reminders"] = [dict(item) for item in connection.execute("SELECT * FROM reminders WHERE job_id=? ORDER BY due_at,id", (id,))]
    job["documents"] = [available_document(state.settings.source_dir, document) for document in documents]
    return job


@router.patch("/{id}")
def update(id: str, data: JobPatch, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute("SELECT * FROM jobs WHERE id=? AND deleted=0", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到岗位")
        fields = {key: row[key] for key in JobInput.model_fields if key != "interview_at"}
        fields["tags"] = json.loads(fields["tags"])
        if row["rejected"]:
            fields["status"] = "rejected"
        changes = data.model_dump(exclude_unset=True)
        validated = JobInput.model_validate(fields | changes)
        verify_resume(connection, validated.tracked_resume_id)
        columns = job_columns(validated)
        values = {field: columns[field] for field in changes if field != "interview_at"}
        if "status" in changes:
            values["rejected"] = columns["rejected"]
        if values:
            assignments = ", ".join(f"{field}=?" for field in values)
            connection.execute(f"UPDATE jobs SET {assignments} WHERE id=?", (*values.values(), id))
        if {"submitted_at", "tracked_resume_id"} & changes.keys() and validated.submitted_at and validated.tracked_resume_id:
            if not connection.execute("SELECT 1 FROM applications WHERE job_id=?", (id,)).fetchone():
                connection.execute(
                    "INSERT INTO applications(id,job_id,resume_version_id,submitted_at,notes) VALUES(?,?,?,?,?)",
                    (str(uuid4()), id, validated.tracked_resume_id, columns["submitted_at"], validated.notes),
                )
                connection.execute("UPDATE jobs SET status='applied' WHERE id=? AND status='to_apply'", (id,))
        if "interview_at" in changes:
            write_interview(connection, id, validated.interview_at)
        return public_job(connection.execute(JOB_SELECT + " WHERE j.id=?", (id,)).fetchone())


@router.put("/{id}/documents")
def link_documents(id: str, data: DocumentLinks, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        if connection.execute("SELECT 1 FROM jobs WHERE id=? AND deleted=0", (id,)).fetchone() is None:
            raise HTTPException(404, "找不到岗位")
        for document_id in data.document_ids:
            if connection.execute("SELECT 1 FROM documents WHERE id=?", (document_id,)).fetchone() is None:
                raise HTTPException(404, "找不到关联资料")
        connection.execute("DELETE FROM job_documents WHERE job_id=?", (id,))
        connection.executemany("INSERT INTO job_documents VALUES (?,?)", [(id, document_id) for document_id in data.document_ids])
    return detail(id, request)
