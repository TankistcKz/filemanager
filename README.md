# FileVault v4

Браузерный файловый менеджер с авторизацией, разделением по пользователям и общей папкой.

## Стек
- **Бэкенд**: Python, FastAPI, SQLAlchemy (async), PostgreSQL, JWT (python-jose), bcrypt
- **Фронтенд**: TypeScript, Vite, nginx
- **Docker**: три контейнера — db, app, frontend

## Запуск

```bash
# 1. Клонировать / распаковать проект

# 2. Запустить
docker compose up --build -d

# 3. Открыть браузер
http://localhost

# Первый вход
Логин: admin
Пароль: admin   ← обязательно смените!
```

## Структура файлов на сервере

```
/srv/filevault/
├── users/
│   ├── admin/      ← личная папка администратора
│   ├── alice/      ← личная папка alice
│   └── bob/
└── shared/         ← общая папка для всех
```

## Управление пользователями

Только администратор:
- Создать пользователя (с паролем и флагом is_admin)
- Заблокировать / разблокировать
- Удалить

Каждый пользователь:
- Сменить свой пароль

## API

| Метод  | URL                        | Описание                    |
|--------|----------------------------|-----------------------------|
| POST   | /api/auth/login            | Получить JWT токены         |
| POST   | /api/auth/refresh          | Обновить access token       |
| GET    | /api/auth/me               | Текущий пользователь        |
| POST   | /api/auth/change-password  | Сменить пароль              |
| GET    | /api/files/list            | Список личных файлов        |
| POST   | /api/files/upload          | Загрузить в личную папку    |
| GET    | /api/files/download        | Скачать личный файл         |
| DELETE | /api/files/delete          | Удалить личный файл/папку   |
| POST   | /api/files/mkdir           | Создать папку               |
| POST   | /api/files/rename          | Переименовать               |
| GET    | /api/files/preview         | Предпросмотр текста         |
| GET    | /api/shared/*              | То же самое для общей папки |
| GET    | /api/admin/users           | Список пользователей        |
| POST   | /api/admin/users           | Создать пользователя        |
| DELETE | /api/admin/users/{id}      | Удалить пользователя        |
| PATCH  | /api/admin/users/{id}      | Заблокировать/разблокировать|

Swagger UI: http://localhost/api/docs

## Полезные команды

```bash
# Посмотреть логи
docker compose logs -f app

# Перезапустить только бэкенд
docker compose restart app

# Подключиться к БД
docker compose exec db psql -U fv -d filevault

# Остановить всё
docker compose down

# Удалить вместе с данными (ОСТОРОЖНО)
docker compose down -v
```

## Смена секретного ключа

В `docker-compose.yml` найдите:
```yaml
SECRET_KEY: "замените-на-случайную-строку-в-продакшене"
```
Сгенерируйте:
```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```
