import json
from contextlib import closing
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from server.briefs.repository import now
from server.storage.db import connect

router = APIRouter(prefix='/api/articles')

class ArticleInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)
    category: Literal['简报', 'AI 日报', '随记', '技术复盘']
    body: str = Field(min_length=1, max_length=50000)
    tags: list[str] = Field(default_factory=list, max_length=10)

    @field_validator('title', 'body')
    @classmethod
    def valid_text(cls, value):
        try:
            value.encode('utf-8')
        except UnicodeEncodeError:
            raise ValueError('无效文字') from None
        return value

    @field_validator('tags')
    @classmethod
    def valid_tags(cls, tags):
        tags = list(dict.fromkeys(tag.strip() for tag in tags if tag.strip()))
        for tag in tags:
            try:
                tag.encode('utf-8')
            except UnicodeEncodeError:
                raise ValueError('无效标签') from None
            if len(tag) > 40:
                raise ValueError('标签过长')
        return tags

def item(row):
    return {**dict(row), 'tags': json.loads(row['tags'])}

@router.get('')
def list_articles(request: Request):
    with closing(connect(request.app.state.db_path)) as db:
        return {'items': [item(row) for row in db.execute('SELECT * FROM articles ORDER BY updated_at DESC, id DESC')]}

@router.get('/{id}')
def get_article(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db:
        row = db.execute('SELECT * FROM articles WHERE id=?', (id,)).fetchone()
    if row is None:
        raise HTTPException(404, '找不到该文章。')
    return item(row)

@router.post('')
def create_article(payload: ArticleInput, request: Request):
    id, timestamp = str(uuid4()), now()
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute('INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?, ?)', (id, payload.title, payload.category, payload.body, json.dumps(payload.tags), timestamp, timestamp))
    return JSONResponse(get_article(id, request), status_code=201)

@router.put('/{id}')
def update_article(id: str, payload: ArticleInput, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        result = db.execute('UPDATE articles SET title=?, category=?, body=?, tags=?, updated_at=? WHERE id=?', (payload.title, payload.category, payload.body, json.dumps(payload.tags), now(), id))
        if not result.rowcount:
            raise HTTPException(404, '找不到该文章。')
    return get_article(id, request)

@router.delete('/{id}')
def delete_article(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        if not db.execute('DELETE FROM articles WHERE id=?', (id,)).rowcount:
            raise HTTPException(404, '找不到该文章。')
    return Response(status_code=204)
