from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, field_validator

from server.documents.files import list_sources, preview_sources

router = APIRouter(prefix="/api/sources")


class PreviewRequest(BaseModel):
    names: list[str] = Field(min_length=1, max_length=4)

    @field_validator("names")
    @classmethod
    def unique_names(cls, names: list[str]) -> list[str]:
        if len(set(names)) != len(names):
            raise ValueError("Source names must be unique")
        return names


@router.get("")
def sources(request: Request):
    return {"items": list_sources(request.app.state.settings.source_dir)}


@router.post("/preview")
def preview(selection: PreviewRequest, request: Request):
    return {"items": preview_sources(request.app.state.settings.source_dir, selection.names)}
