import json
from contextlib import closing
from pathlib import Path
from typing import Literal
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

TASK_KEYS = ("id,request_id,goal,status,error_code,model_id,model_profile_id,source_names_json,result,"
             "created_at,started_at,finished_at,role_name,role_instructions,skill_name,skill_description,skill_body,"
             "reasoning_effort,folder_id,folder_path,include_descendants,confirmed_sources_json")
STEP_KEYS = "id,task_id,step_index,title,description,status,output,finished_at"


def _task(row) -> dict:
    task = dict(row)
    task["source_names"] = json.loads(task.pop("source_names_json"))
    # 片段只在服务端用于构建消息与复核；HTTP 边界由 _public 剔除。
    task["confirmed_sources"] = json.loads(task.pop("confirmed_sources_json") or "[]")
    task["include_descendants"] = bool(task["include_descendants"])
    return task


def skill_snapshot(task: dict) -> dict | None:
    """任务行上的 Skill 快照；未选 Skill 的任务（含旧任务）为 None。"""
    if task["skill_name"] is None:
        return None
    return {"name": task["skill_name"], "description": task["skill_description"], "body": task["skill_body"]}


def _find(db_path: Path, column: str, value: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {TASK_KEYS} FROM tasks WHERE {column}=?", (value,)).fetchone()
        if row is None:
            return None
        steps = connection.execute(
            f"SELECT {STEP_KEYS} FROM task_steps WHERE task_id=? ORDER BY step_index", (row["id"],),
        ).fetchall()
    return {**_task(row), "steps": [dict(step) for step in steps]}


def create_task(
    db_path: Path, task_id: str, request_id: str, goal: str, model_id: str,
    model_profile_id: str | None = None, role_name: str | None = None, role_instructions: str | None = None,
    skill_name: str | None = None, skill_description: str | None = None, skill_body: str | None = None, reasoning_effort: str = "default",
    folder_id: str | None = None, folder_path: str | None = None, include_descendants: bool = False,
    confirmed_sources_json: str | None = None,
) -> dict:
    """记录规划模型、所选档案、角色与 Skill 快照；执行时按档案解析并按实际模型覆写 model_id。
    工作目录任务另固化目录 ID、路径快照、子目录开关与已确认片段。"""
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO tasks (id,request_id,goal,status,model_id,model_profile_id,role_name,role_instructions,"
            "skill_name,skill_description,skill_body,created_at,reasoning_effort,folder_id,folder_path,"
            "include_descendants,confirmed_sources_json) VALUES (?,?,?,'planning',?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (task_id, request_id, goal, model_id, model_profile_id, role_name, role_instructions,
             skill_name, skill_description, skill_body, now(), reasoning_effort, folder_id, folder_path,
             int(include_descendants), confirmed_sources_json),
        )
    return get_task(db_path, task_id)


def get_task(db_path: Path, task_id: str) -> dict | None:
    return _find(db_path, "id", task_id)


def get_task_by_request(db_path: Path, request_id: str) -> dict | None:
    return _find(db_path, "request_id", request_id)


def list_tasks(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(f"SELECT {TASK_KEYS} FROM tasks ORDER BY created_at DESC, id DESC").fetchall()
    return [_task(row) for row in rows]


def save_plan(db_path: Path, task_id: str, steps: list[dict]) -> dict | None:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute(
            "UPDATE tasks SET status='awaiting_confirmation' WHERE id=? AND status='planning'", (task_id,),
        )
        if cursor.rowcount == 0:
            return None
        connection.executemany(
            "INSERT INTO task_steps (id,task_id,step_index,title,description) VALUES (?,?,?,?,?)",
            [(str(uuid4()), task_id, step["index"], step["title"], step["description"]) for step in steps],
        )
    return get_task(db_path, task_id)


def finish_task(
    db_path: Path, task_id: str, status: Literal["completed", "failed", "cancelled"], *,
    result: str | None = None, error_code: str | None = None,
) -> None:
    # awaiting_confirmation 是计划流的成功态：流结束时的 on_cancel 不得把它标成取消。
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE tasks SET status=?,result=?,error_code=?,finished_at=? "
            "WHERE id=? AND status IN ('planning','running')",
            (status, result, error_code, now(), task_id),
        )


def start_run(
    db_path: Path, task_id: str, source_names: list[str], model_id: str, step_ids: list[str] | None = None,
    step_edits: list[dict] | None = None,
) -> Literal["started", "wrong_state", "missing"]:
    """仅 awaiting_confirmation 任务转为 running，并记录来源名与本次执行的模型（可能与计划时的不同）。"""
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute(
            "UPDATE tasks SET status='running',source_names_json=?,model_id=?,started_at=? "
            "WHERE id=? AND status='awaiting_confirmation'",
            (json.dumps(source_names, ensure_ascii=False), model_id, now(), task_id),
        )
        if cursor.rowcount:
            if step_ids is not None:
                placeholders = ",".join("?" for _ in step_ids)
                connection.execute(
                    f"DELETE FROM task_steps WHERE task_id=? AND id NOT IN ({placeholders})",
                    (task_id, *step_ids),
                )
            if step_edits:
                connection.executemany(
                    "UPDATE task_steps SET title=?,description=? WHERE task_id=? AND id=?",
                    [(step["title"], step["description"], task_id, step["id"]) for step in step_edits],
                )
            return "started"
        exists = connection.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone() is not None
        return "wrong_state" if exists else "missing"


def finish_step(
    db_path: Path, step_id: str, status: Literal["completed", "failed"], *, output: str | None = None,
) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE task_steps SET status=?,output=?,finished_at=? WHERE id=? AND status='pending'",
            (status, output, now(), step_id),
        )


def interrupt_running(db_path: Path) -> None:
    """重启后把遗留进行态标为中断；进行中的步骤与断开路径保持一致，标为失败。"""
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE task_steps SET status='failed',finished_at=? WHERE status='pending' AND task_id IN "
            "(SELECT id FROM tasks WHERE status IN ('planning','running'))",
            (now(),),
        )
        connection.execute(
            "UPDATE tasks SET status='failed',error_code='interrupted',finished_at=? WHERE status IN ('planning','running')",
            (now(),),
        )
