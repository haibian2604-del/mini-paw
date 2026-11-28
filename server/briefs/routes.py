import json
from contextlib import closing
from typing import Literal
from uuid import NAMESPACE_URL, uuid4, uuid5

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, field_validator, model_validator

from server.briefs.repository import create_run, finish_run, get_run, list_runs, now
from server.briefs.service import GenerationResponse, generate
from server.documents.files import resolve_source
from server.settings import resolve_global_model
from server.storage.db import connect

router = APIRouter(prefix="/api/briefs")


class ConfirmedSource(BaseModel):
    source_id: str = Field(pattern=r"^S[1-4]$")
    name: str = Field(min_length=1, max_length=255)
    text: str = Field(min_length=1, max_length=4000)

    @field_validator("text")
    @classmethod
    def nonblank_text(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("Empty excerpt")
        return text


class BriefRequest(BaseModel):
    topic: str
    sources: list[ConfirmedSource] = Field(min_length=1, max_length=4)

    @field_validator("topic")
    @classmethod
    def valid_topic(cls, topic: str) -> str:
        topic = topic.strip()
        if not 1 <= len(topic) <= 200:
            raise ValueError("Invalid topic length")
        return topic

    @model_validator(mode="after")
    def unique_sources(self):
        if len({source.source_id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source identifiers")
        if len({source.name for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source names")
        return self


@router.post("/stream")
async def stream(selection: BriefRequest, request: Request):
    state = request.app.state
    settings = resolve_global_model(request)
    sources = []
    for source in selection.sources:
        metadata = resolve_source(settings.source_dir, source.name)
        sources.append({"source_id": source.source_id, "name": metadata["name"], "text": source.text, "format": metadata["format"]})
    if not all((settings.model_base_url, settings.model_id, settings.model_api_key)):
        return JSONResponse({"error": {"code": "model_not_configured", "message": "请配置模型地址、名称和密钥。"}}, status_code=503)
    if state.generation_busy:
        return JSONResponse({"error": {"code": "generation_busy", "message": "已有生成正在进行，请稍后重试。"}}, status_code=409)

    # This check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    id = str(uuid4())
    try:
        references = [{
            "source_id": source["source_id"], "name": source["name"], "format": source["format"],
            "excerpt": source["text"].strip()[:240],
        } for source in sources]
        create_run(state.db_path, id, selection.topic, references, settings.model_id)
        return GenerationResponse(
            generate(id, state.db_path, settings, selection.topic, sources, state.model_stream, "default"),
            state=state, on_cancel=lambda: finish_run(state.db_path, id, "cancelled"),
        )
    except BaseException:
        state.generation_busy = False
        raise


@router.get("/{id}")
def detail(id: str, request: Request):
    run = get_run(request.app.state.db_path, id)
    if run is None:
        raise HTTPException(404, "找不到该简报")
    return run


@router.delete("/{id}", status_code=204)
def delete(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        cursor = db.execute("DELETE FROM brief_runs WHERE id=? AND status!='running'", (id,))
        if not cursor.rowcount:
            if db.execute("SELECT 1 FROM brief_runs WHERE id=?", (id,)).fetchone():
                raise HTTPException(409, "生成中的简报无法删除")
            raise HTTPException(404, "找不到该简报")
    return Response(status_code=204)


@router.get("")
def history(request: Request):
    return {"items": list_runs(request.app.state.db_path)}


class AssistantBriefRequest(BaseModel):
    kind: Literal["chat", "task"]
    id: str = Field(min_length=1, max_length=100)


@router.post("/from-assistant")
def save_assistant_brief(data: AssistantBriefRequest, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        if data.kind == "chat":
            row = db.execute(
                """SELECT user_text AS title, assistant_text AS markdown, model_id, source_names_json
                   FROM chat_turns WHERE id=? AND status='completed'""", (data.id,),
            ).fetchone()
        else:
            row = db.execute(
                """SELECT goal AS title, result AS markdown, model_id, source_names_json
                   FROM tasks WHERE id=? AND status='completed'""", (data.id,),
            ).fetchone()
        if row is None or not row["markdown"]:
            raise HTTPException(404, "找不到已完成的助手结果")
        brief_id = str(uuid5(NAMESPACE_URL, f"mini-paw:assistant:{data.kind}:{data.id}"))
        sources = [{"source_id": f"S{index}", "name": name}
                   for index, name in enumerate(json.loads(row["source_names_json"]), 1)]
        stamp = now()
        db.execute(
            """INSERT OR IGNORE INTO brief_runs
               (id,topic,status,sources,model_id,created_at,finished_at,result_markdown)
               VALUES(?,?,'completed',?,?,?,?,?)""",
            (brief_id, row["title"].splitlines()[0][:120], json.dumps(sources, ensure_ascii=False),
             row["model_id"], stamp, stamp, row["markdown"]),
        )
    return {"id": brief_id}
