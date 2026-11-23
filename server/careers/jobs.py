from contextlib import closing
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.careers.resumes import resume_file_url
from server.documents.catalog import available_document
from server.documents.repository import decode_document
from server.storage.db import connect

router = APIRouter(prefix="/api/jobs")
JobStatus = Literal["to_apply", "applied", "interviewing", "offer", "closed"]


class JobInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company: str = Field(min_length=1, max_length=200)
    title: str = Field(min_length=1, max_length=200)
    url: str = Field(default="", max_length=2000)
    description: str = Field(default="", max_length=20000)
    status: JobStatus = "to_apply"
    notes: str = Field(default="", max_length=4000)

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

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set or any(getattr(self, field) is None for field in self.model_fields_set):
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


@router.get("")
def list_jobs(request: Request, status: JobStatus | None = None):
    with closing(connect(request.app.state.db_path)) as connection:
        if status is None:
            rows = connection.execute("SELECT * FROM jobs ORDER BY company,title,id").fetchall()
        else:
            rows = connection.execute("SELECT * FROM jobs WHERE status=? ORDER BY company,title,id", (status,)).fetchall()
    return {"items": [dict(row) for row in rows]}


@router.post("")
def create(data: JobInput, request: Request):
    job = {"id": str(uuid4())} | data.model_dump()
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("INSERT INTO jobs (id,company,title,url,description,status,notes) VALUES (:id,:company,:title,:url,:description,:status,:notes)", job)
    return job


@router.get("/{id}")
def detail(id: str, request: Request):
    state = request.app.state
    with closing(connect(state.db_path)) as connection:
        row = connection.execute("SELECT * FROM jobs WHERE id=?", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到岗位")
        job = dict(row)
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
        row = connection.execute("SELECT * FROM jobs WHERE id=?", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到岗位")
        fields = {key: row[key] for key in JobInput.model_fields}
        validated = JobInput.model_validate(fields | data.model_dump(exclude_unset=True)).model_dump()
        values = {field: validated[field] for field in data.model_fields_set}
        assignments = ", ".join(f"{field}=?" for field in values)
        connection.execute(f"UPDATE jobs SET {assignments} WHERE id=?", (*values.values(), id))
        job = dict(connection.execute("SELECT * FROM jobs WHERE id=?", (id,)).fetchone())
    return job


@router.put("/{id}/documents")
def link_documents(id: str, data: DocumentLinks, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        if connection.execute("SELECT 1 FROM jobs WHERE id=?", (id,)).fetchone() is None:
            raise HTTPException(404, "找不到岗位")
        for document_id in data.document_ids:
            if connection.execute("SELECT 1 FROM documents WHERE id=?", (document_id,)).fetchone() is None:
                raise HTTPException(404, "找不到关联资料")
        connection.execute("DELETE FROM job_documents WHERE job_id=?", (id,))
        connection.executemany("INSERT INTO job_documents VALUES (?,?)", [(id, document_id) for document_id in data.document_ids])
    return detail(id, request)
