"""
FileVault — FastAPI backend
Авторизация: JWT (Bearer)
Пользователи: PostgreSQL
Файлы: /srv/filevault/users/<username>/  и  /srv/filevault/shared/
"""
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import select

from auth import (
    AdminUser,
    CurrentUser,
    DB,
    create_access_token,
    create_refresh_token,
    hash_password,
    verify_password,
)
from config import settings
from database import get_db, init_db
from files import delete_path, file_info, list_dir, make_dir, rename_path, safe_path
from models import User


# ── СТАРТ ─────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    # Создать первого администратора если БД пустая
    from database import AsyncSessionLocal
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User).limit(1))
        if result.scalar_one_or_none() is None:
            admin = User(
                username="admin",
                hashed_password=hash_password("admin"),
                is_admin=True,
            )
            db.add(admin)
            await db.commit()
            settings.users_dir.joinpath("admin").mkdir(exist_ok=True)
            print("✅ Создан администратор: admin / admin")
    yield


app = FastAPI(title="FileVault", version="4.0.0", lifespan=lifespan, docs_url="/api/docs")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── СХЕМЫ ─────────────────────────────────────────────────────────────────────

class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    is_admin: bool
    username: str


class UserOut(BaseModel):
    id: int
    username: str
    is_admin: bool
    is_active: bool


class CreateUserRequest(BaseModel):
    username: str
    password: str
    is_admin: bool = False


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


# ── АВТОРИЗАЦИЯ ───────────────────────────────────────────────────────────────

@app.post("/api/auth/login", response_model=TokenResponse)
async def login(
    form: Annotated[OAuth2PasswordRequestForm, Depends()],
    db: DB,
):
    result = await db.execute(select(User).where(User.username == form.username))
    user = result.scalar_one_or_none()
    if not user or not verify_password(form.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Неверный логин или пароль")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Аккаунт заблокирован")
    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        is_admin=user.is_admin,
        username=user.username,
    )


class RefreshRequest(BaseModel):
    refresh_token: str


@app.post("/api/auth/refresh", response_model=TokenResponse)
async def refresh(body: RefreshRequest, db: DB):
    from jose import JWTError, jwt
    try:
        payload = jwt.decode(body.refresh_token, settings.secret_key, algorithms=[settings.algorithm])
        if payload.get("type") != "refresh":
            raise HTTPException(status_code=401, detail="Неверный токен")
        user = await db.get(User, int(payload["sub"]))
        if not user or not user.is_active:
            raise HTTPException(status_code=401, detail="Пользователь не найден")
    except JWTError:
        raise HTTPException(status_code=401, detail="Неверный токен")
    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        is_admin=user.is_admin,
        username=user.username,
    )


@app.get("/api/auth/me", response_model=UserOut)
async def me(user: CurrentUser):
    return UserOut(id=user.id, username=user.username, is_admin=user.is_admin, is_active=user.is_active)


@app.post("/api/auth/change-password")
async def change_password(body: ChangePasswordRequest, user: CurrentUser, db: DB):
    if not verify_password(body.old_password, user.hashed_password):
        raise HTTPException(status_code=400, detail="Неверный текущий пароль")
    user.hashed_password = hash_password(body.new_password)
    await db.commit()
    return {"ok": True}


# ── УПРАВЛЕНИЕ ПОЛЬЗОВАТЕЛЯМИ (только админ) ──────────────────────────────────

@app.get("/api/admin/users", response_model=list[UserOut])
async def list_users(admin: AdminUser, db: DB):
    result = await db.execute(select(User).order_by(User.id))
    return [UserOut(id=u.id, username=u.username, is_admin=u.is_admin, is_active=u.is_active)
            for u in result.scalars()]


@app.post("/api/admin/users", response_model=UserOut)
async def create_user(body: CreateUserRequest, admin: AdminUser, db: DB):
    result = await db.execute(select(User).where(User.username == body.username))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Пользователь уже существует")
    user = User(
        username=body.username,
        hashed_password=hash_password(body.password),
        is_admin=body.is_admin,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    # Создать личную директорию
    settings.users_dir.joinpath(body.username).mkdir(exist_ok=True)
    return UserOut(id=user.id, username=user.username, is_admin=user.is_admin, is_active=user.is_active)


@app.delete("/api/admin/users/{user_id}")
async def delete_user(user_id: int, admin: AdminUser, db: DB):
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Не найдено")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="Нельзя удалить себя")
    await db.delete(user)
    await db.commit()
    return {"ok": True}


@app.patch("/api/admin/users/{user_id}")
async def toggle_user(user_id: int, admin: AdminUser, db: DB):
    """Заблокировать / разблокировать пользователя."""
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Не найдено")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="Нельзя заблокировать себя")
    user.is_active = not user.is_active
    await db.commit()
    return {"ok": True, "is_active": user.is_active}


# ── ЛИЧНЫЕ ФАЙЛЫ ──────────────────────────────────────────────────────────────

def user_base(user: User) -> Path:
    base = settings.users_dir / user.username
    base.mkdir(exist_ok=True)
    return base


@app.get("/api/files/list")
async def files_list(user: CurrentUser, path: str = Query(default="")):
    return {"path": path, "items": list_dir(user_base(user), path), "zone": "personal"}


@app.post("/api/files/upload")
async def files_upload(
    user: CurrentUser,
    files: list[UploadFile] = File(...),
    path: str = Query(default=""),
):
    base = user_base(user)
    target_dir = safe_path(base, path)
    results = []
    for upload in files:
        safe_name = Path(upload.filename).name
        dest = target_dir / safe_name
        content = await upload.read()
        dest.write_bytes(content)
        results.append({"name": safe_name, "size": len(content)})
    return {"uploaded": results}


@app.get("/api/files/download")
async def files_download(user: CurrentUser, path: str = Query(...)):
    target = safe_path(user_base(user), path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Файл не найден")
    mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(path=target, filename=target.name, media_type=mime)


@app.delete("/api/files/delete")
async def files_delete(user: CurrentUser, path: str = Query(...)):
    delete_path(user_base(user), path)
    return {"ok": True}


@app.post("/api/files/mkdir")
async def files_mkdir(user: CurrentUser, path: str = Query(default=""), name: str = Query(...)):
    created = make_dir(user_base(user), path, name)
    return {"ok": True, "created": created}


@app.post("/api/files/rename")
async def files_rename(user: CurrentUser, path: str = Query(...), new_name: str = Query(...)):
    name = rename_path(user_base(user), path, new_name)
    return {"ok": True, "name": name}


@app.get("/api/files/preview")
async def files_preview(user: CurrentUser, path: str = Query(...)):
    target = safe_path(user_base(user), path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Не найдено")
    if target.stat().st_size > 512 * 1024:
        raise HTTPException(status_code=413, detail="Файл слишком большой")
    try:
        return {"content": target.read_text(encoding="utf-8"), "name": target.name}
    except UnicodeDecodeError:
        raise HTTPException(status_code=415, detail="Бинарный файл")


# ── ОБЩАЯ ПАПКА ───────────────────────────────────────────────────────────────

SHARED = settings.shared_dir


@app.get("/api/shared/list")
async def shared_list(user: CurrentUser, path: str = Query(default="")):
    return {"path": path, "items": list_dir(SHARED, path), "zone": "shared"}


@app.post("/api/shared/upload")
async def shared_upload(
    user: CurrentUser,
    files: list[UploadFile] = File(...),
    path: str = Query(default=""),
):
    target_dir = safe_path(SHARED, path)
    results = []
    for upload in files:
        safe_name = Path(upload.filename).name
        dest = target_dir / safe_name
        content = await upload.read()
        dest.write_bytes(content)
        results.append({"name": safe_name, "size": len(content)})
    return {"uploaded": results}


@app.get("/api/shared/download")
async def shared_download(user: CurrentUser, path: str = Query(...)):
    target = safe_path(SHARED, path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Файл не найден")
    mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(path=target, filename=target.name, media_type=mime)


@app.delete("/api/shared/delete")
async def shared_delete(user: CurrentUser, path: str = Query(...)):
    delete_path(SHARED, path)
    return {"ok": True}


@app.post("/api/shared/mkdir")
async def shared_mkdir(user: CurrentUser, path: str = Query(default=""), name: str = Query(...)):
    created = make_dir(SHARED, path, name)
    return {"ok": True, "created": created}


@app.post("/api/shared/rename")
async def shared_rename(user: CurrentUser, path: str = Query(...), new_name: str = Query(...)):
    name = rename_path(SHARED, path, new_name)
    return {"ok": True, "name": name}


@app.get("/api/shared/preview")
async def shared_preview(user: CurrentUser, path: str = Query(...)):
    target = safe_path(SHARED, path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Не найдено")
    if target.stat().st_size > 512 * 1024:
        raise HTTPException(status_code=413, detail="Файл слишком большой")
    try:
        return {"content": target.read_text(encoding="utf-8"), "name": target.name}
    except UnicodeDecodeError:
        raise HTTPException(status_code=415, detail="Бинарный файл")


# ── ФРОНТЕНД ──────────────────────────────────────────────────────────────────

STATIC = Path(__file__).parent.parent / "frontend" / "dist"

if STATIC.exists():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")

    @app.get("/{full_path:path}", response_class=HTMLResponse)
    async def spa(full_path: str):
        return HTMLResponse((STATIC / "index.html").read_text())
else:
    @app.get("/")
    async def no_frontend():
        return {"message": "Фронтенд не собран", "docs": "/api/docs"}


# ── ЗАПУСК ────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)

