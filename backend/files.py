import mimetypes
import shutil
from datetime import datetime
from pathlib import Path

from fastapi import HTTPException


def human_size(size: int) -> str:
    for unit in ["Б", "КБ", "МБ", "ГБ", "ТБ"]:
        if size < 1024:
            return f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} ПБ"


def safe_path(base: Path, relative: str) -> Path:
    """Разрешить путь внутри base. Защита от path traversal."""
    base = base.resolve()
    cleaned = relative.lstrip("/").lstrip(".")
    target = (base / cleaned).resolve()
    if not str(target).startswith(str(base)):
        raise HTTPException(status_code=403, detail="Доступ запрещён")
    return target


def file_info(path: Path, base: Path) -> dict:
    stat = path.stat()
    return {
        "name": path.name,
        "path": str(path.relative_to(base)),
        "is_dir": path.is_dir(),
        "size": stat.st_size if path.is_file() else None,
        "size_human": human_size(stat.st_size) if path.is_file() else None,
        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "mime": mimetypes.guess_type(path.name)[0] if path.is_file() else None,
        "ext": path.suffix.lower().lstrip(".") if path.is_file() else None,
    }


def list_dir(base: Path, rel_path: str) -> list[dict]:
    target = safe_path(base, rel_path)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=404, detail="Директория не найдена")
    items = []
    for item in sorted(target.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower())):
        try:
            items.append(file_info(item, base))
        except Exception:
            continue
    return items


def delete_path(base: Path, rel_path: str) -> None:
    target = safe_path(base, rel_path)
    if not target.exists():
        raise HTTPException(status_code=404, detail="Не найдено")
    if target.resolve() == base.resolve():
        raise HTTPException(status_code=403, detail="Нельзя удалить корень")
    shutil.rmtree(target) if target.is_dir() else target.unlink()


def make_dir(base: Path, rel_path: str, name: str) -> str:
    parent = safe_path(base, rel_path)
    safe_name = name.replace("/", "").replace("..", "").strip()
    if not safe_name:
        raise HTTPException(status_code=400, detail="Недопустимое имя")
    new_dir = parent / safe_name
    if new_dir.exists():
        raise HTTPException(status_code=409, detail="Уже существует")
    new_dir.mkdir(parents=True)
    return str(new_dir.relative_to(base))


def rename_path(base: Path, rel_path: str, new_name: str) -> str:
    target = safe_path(base, rel_path)
    if not target.exists():
        raise HTTPException(status_code=404, detail="Не найдено")
    safe_name = Path(new_name).name
    if not safe_name:
        raise HTTPException(status_code=400, detail="Недопустимое имя")
    dest = target.parent / safe_name
    if dest.exists():
        raise HTTPException(status_code=409, detail="Имя уже занято")
    target.rename(dest)
    return safe_name
