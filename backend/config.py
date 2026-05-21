from pydantic_settings import BaseSettings
from pathlib import Path


class Settings(BaseSettings):
    # База данных
    database_url: str = "postgresql+asyncpg://fv:fv@db:5432/filevault"

    # JWT
    secret_key: str = "CHANGE_ME_IN_PRODUCTION"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60
    refresh_token_expire_days: int = 30

    # Файлы
    files_root: Path = Path("/srv/filevault")

    @property
    def users_dir(self) -> Path:
        return self.files_root / "users"

    @property
    def shared_dir(self) -> Path:
        return self.files_root / "shared"

    class Config:
        env_file = ".env"


settings = Settings()

# Создаём директории при старте
settings.users_dir.mkdir(parents=True, exist_ok=True)
settings.shared_dir.mkdir(parents=True, exist_ok=True)
