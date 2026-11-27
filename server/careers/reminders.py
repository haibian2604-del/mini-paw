from contextlib import closing
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from server.careers.time import normalize_time, parse_time
from server.storage.db import connect

router = APIRouter()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ReminderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["interview", "follow_up"]
    due_at: AwareDatetime

    @field_validator("due_at", mode="before")
    @classmethod
    def valid_time(cls, value):
        return parse_time(value)


class ReminderPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    due_at: AwareDatetime | None = None
    completed: Literal[True] | None = None

    @field_validator("due_at", mode="before")
    @classmethod
    def valid_time(cls, value):
        return parse_time(value)

    @model_validator(mode="after")
    def one_operation(self):
        if len(self.model_fields_set) != 1 or any(getattr(self, name) is None for name in self.model_fields_set):
            raise ValueError("Choose reschedule or complete")
        return self


def encode(row, now: datetime) -> dict:
    item = dict(row)
    item["is_due"] = item["completed_at"] is None and datetime.fromisoformat(item["due_at"]) <= now
    return item


class WorkspaceReminderInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=200)
    due_at: AwareDatetime

    @field_validator("due_at", mode="before")
    @classmethod
    def valid_time(cls, value):
        return parse_time(value)


@router.get("/api/reminders")
def list_reminders(request: Request, include_completed: bool = False):
    now = utc_now()
    with closing(connect(request.app.state.db_path)) as connection:
        rows = connection.execute(
            """SELECT r.id,r.job_id,r.kind,r.due_at,r.completed_at,j.company,j.title
               FROM reminders r JOIN jobs j ON j.id=r.job_id
               WHERE j.deleted=0 AND (? OR r.completed_at IS NULL)
               UNION ALL
               SELECT id,'' AS job_id,'follow_up',due_at,completed_at,'工作区',title
               FROM workspace_reminders WHERE (? OR completed_at IS NULL)
               ORDER BY due_at,id""", (include_completed, include_completed)
        ).fetchall()
    return {"items": [encode(row, now) for row in rows]}


@router.post("/api/reminders")
def create_workspace(data: WorkspaceReminderInput, request: Request):
    reminder = {"id": str(uuid4()), "title": data.title, "due_at": normalize_time(data.due_at), "completed_at": None}
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO workspace_reminders (id,title,due_at) VALUES (:id,:title,:due_at)", reminder
        )
    return encode(reminder, utc_now())


@router.delete("/api/reminders/{id}")
def delete_reminder(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("DELETE FROM reminders WHERE id=?", (id,))
        connection.execute("DELETE FROM workspace_reminders WHERE id=?", (id,))
    return {"status": "ok"}


@router.post("/api/jobs/{job_id}/reminders")
def create(job_id: str, data: ReminderInput, request: Request):
    reminder = {
        "id": str(uuid4()), "job_id": job_id, "kind": data.kind,
        "due_at": normalize_time(data.due_at), "completed_at": None,
    }
    with closing(connect(request.app.state.db_path)) as connection, connection:
        if connection.execute("SELECT 1 FROM jobs WHERE id=? AND deleted=0", (job_id,)).fetchone() is None:
            raise HTTPException(404, "找不到岗位")
        connection.execute(
            "INSERT INTO reminders (id,job_id,kind,due_at,completed_at) VALUES (:id,:job_id,:kind,:due_at,:completed_at)",
            reminder,
        )
    return encode(reminder, utc_now())


@router.patch("/api/reminders/{id}")
def update(id: str, data: ReminderPatch, request: Request):
    now = utc_now()
    with closing(connect(request.app.state.db_path)) as connection, connection:
        # Acquire the write lock before inspecting completion state.
        connection.execute("BEGIN IMMEDIATE")
        table = "reminders"
        row = connection.execute("SELECT * FROM reminders WHERE id=?", (id,)).fetchone()
        if row is None:
            table = "workspace_reminders"
            row = connection.execute("SELECT * FROM workspace_reminders WHERE id=?", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到提醒")
        if data.due_at is not None:
            if row["completed_at"] is not None:
                raise HTTPException(409, "已完成提醒无法改期")
            connection.execute(f"UPDATE {table} SET due_at=? WHERE id=?", (normalize_time(data.due_at), id))
        else:
            connection.execute(f"UPDATE {table} SET completed_at=COALESCE(completed_at,?) WHERE id=?", (normalize_time(now), id))
        row = connection.execute(f"SELECT * FROM {table} WHERE id=?", (id,)).fetchone()
    return encode(row, now)
