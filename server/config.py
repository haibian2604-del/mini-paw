import os
from pathlib import Path

from pydantic import BaseModel, Field


class Settings(BaseModel):
    source_dir: Path
    data_dir: Path
    model_base_url: str | None = None
    model_id: str | None = None
    reasoning_effort: str = "default"
    model_supports_reasoning: bool = False
    model_api_key: str | None = Field(default=None, repr=False)

    @classmethod
    def from_env(cls) -> "Settings":
        names = ("source_dir", "data_dir")
        required = {name: os.getenv(f"MINI_PAW_{name.upper()}") for name in names}
        missing = [f"MINI_PAW_{name.upper()}" for name, value in required.items() if not value]
        if missing:
            raise ValueError("Missing directory settings: " + ", ".join(missing))
        return cls(
            **required,
            model_base_url=os.getenv("MINI_PAW_MODEL_BASE_URL"),
            model_id=os.getenv("MINI_PAW_MODEL_ID"),
            model_api_key=os.getenv("MINI_PAW_MODEL_API_KEY"),
        )

    def prepare_directories(self) -> "Settings":
        paths = {
            name: getattr(self, name).expanduser().resolve()
            for name in ("source_dir", "data_dir")
        }
        if not paths["source_dir"].is_dir():
            raise ValueError("The source directory must exist")
        source, data = paths["source_dir"], paths["data_dir"]
        if within(source, data) or within(data, source):
            raise ValueError("Workspace directories must not overlap")
        data.mkdir(parents=True, exist_ok=True)
        return self.model_copy(update=paths)


def within(path: Path, directory: Path) -> bool:
    if path.is_relative_to(directory):
        return True
    # On a case-insensitive volume, two spellings can identify the same directory.
    return directory.exists() and any(
        ancestor.exists() and ancestor.samefile(directory)
        for ancestor in (path, *path.parents)
    )
