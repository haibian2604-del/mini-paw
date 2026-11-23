import sqlite3
from contextlib import closing
from datetime import datetime
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from server.careers.resumes import resume_file_url
from server.careers.time import normalize_time
from server.storage.db import connect

router = APIRouter(prefix="/api/jobs")


class ApplicationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resume_version_id: str = Field(min_length=1)
    submitted_at: datetime
    notes: str = Field(default="", max_length=4000)

    @field_validator("submitted_at", mode="before")
    @classmethod
    def timestamp_string(cls, value) -> datetime:
        if not isinstance(value, str):
            raise ValueError("Expected an ISO timestamp")
        return datetime.fromisoformat(value)

    @field_validator("submitted_at")
    @classmethod
    def zoned_time(cls, value: datetime) -> datetime:
        normalize_time(value)
        return value


@router.post("/{id}/applications")
def create_application(id: str, data: ApplicationInput, request: Request):
    application = {
        "id": str(uuid4()),
        "job_id": id,
        "resume_version_id": data.resume_version_id,
        "submitted_at": normalize_time(data.submitted_at),
        "notes": data.notes,
    }
    try:
        with closing(connect(request.app.state.db_path)) as connection, connection:
            if connection.execute("SELECT 1 FROM jobs WHERE id=?", (id,)).fetchone() is None:
                raise HTTPException(404, "找不到岗位")
            resume = connection.execute("SELECT label FROM resume_versions WHERE id=?", (data.resume_version_id,)).fetchone()
            if resume is None:
                raise HTTPException(404, "找不到简历版本")
            connection.execute(
                """INSERT INTO applications (id,job_id,resume_version_id,submitted_at,notes)
                   VALUES (:id,:job_id,:resume_version_id,:submitted_at,:notes)""",
                application,
            )
            connection.execute("UPDATE jobs SET status='applied' WHERE id=? AND status='to_apply'", (id,))
    except sqlite3.Error:
        raise HTTPException(500, "无法登记投递") from None
    return application | {"resume_label": resume["label"], "file_url": resume_file_url(data.resume_version_id)}
