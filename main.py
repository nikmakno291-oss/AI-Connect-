from __future__ import annotations

import json
import os
import sqlite3
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psutil
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = DATA_DIR / "ai_connect.db"
CONFIG_PATH = ROOT / "config.json"

DEFAULT_CONFIG = {
    "app_name": "AI Connect",
    "host": "0.0.0.0",
    "port": 8000,
    "ollama_url": "http://127.0.0.1:11434",
    "ollama_model": "qwen2.5:3b",
    "chat_mode": "shared",
}


def load_config() -> dict[str, Any]:
    if not CONFIG_PATH.exists():
        CONFIG_PATH.write_text(json.dumps(DEFAULT_CONFIG, indent=2), encoding="utf-8")
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return {**DEFAULT_CONFIG, **data}
    except (OSError, json.JSONDecodeError):
        return DEFAULT_CONFIG.copy()


CONFIG = load_config()
app = FastAPI(title="AI Connect", version="0.1.0")
app.mount("/web", StaticFiles(directory=WEB_DIR), name="web")


def connect_db() -> sqlite3.Connection:
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    return db


def init_db() -> None:
    with connect_db() as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(username, id)")


init_db()


class LoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=24, pattern=r"^[a-zA-Z0-9_-]+$")


class ChatRequest(BaseModel):
    username: str = Field(min_length=2, max_length=24)
    message: str = Field(min_length=1, max_length=6000)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def get_ollama_tags() -> dict[str, Any]:
    url = CONFIG["ollama_url"].rstrip("/") + "/api/tags"
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=2.5) as response:
            data = json.loads(response.read().decode("utf-8"))
        models = [item.get("name", "") for item in data.get("models", [])]
        return {"online": True, "models": models}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return {"online": False, "models": []}


def ask_ollama(prompt: str) -> str:
    url = CONFIG["ollama_url"].rstrip("/") + "/api/chat"
    payload = {
        "model": CONFIG["ollama_model"],
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
    }
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            data = json.loads(response.read().decode("utf-8"))
        return data.get("message", {}).get("content", "").strip() or "Модель вернула пустой ответ."
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"Ollama вернул ошибку {exc.code}: {detail}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise RuntimeError("Локальная модель не отвечает. Запустите Ollama и проверьте выбранную модель.") from exc


@app.get("/")
def index() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


@app.get("/api/status")
def status() -> dict[str, Any]:
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage(str(ROOT))
    ollama = get_ollama_tags()
    with connect_db() as db:
        users = db.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        messages = db.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
    return {
        "name": CONFIG["app_name"],
        "server": "online",
        "time": now_iso(),
        "cpu_percent": psutil.cpu_percent(interval=0.15),
        "ram_percent": memory.percent,
        "ram_used_gb": round(memory.used / (1024 ** 3), 1),
        "ram_total_gb": round(memory.total / (1024 ** 3), 1),
        "disk_percent": disk.percent,
        "ollama_online": ollama["online"],
        "models": ollama["models"],
        "selected_model": CONFIG["ollama_model"],
        "chat_mode": CONFIG["chat_mode"],
        "users": users,
        "messages": messages,
    }


@app.post("/api/login")
def login(payload: LoginRequest) -> dict[str, str]:
    username = payload.username.strip()
    with connect_db() as db:
        db.execute(
            "INSERT OR IGNORE INTO users(username, created_at) VALUES(?, ?)",
            (username, now_iso()),
        )
    return {"username": username}


@app.get("/api/history/{username}")
def history(username: str) -> dict[str, Any]:
    with connect_db() as db:
        rows = db.execute(
            "SELECT role, content, created_at FROM messages WHERE username = ? ORDER BY id DESC LIMIT 100",
            (username,),
        ).fetchall()
    return {"messages": [dict(row) for row in reversed(rows)]}


@app.post("/api/chat")
def chat(payload: ChatRequest) -> dict[str, str]:
    username = payload.username.strip()
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Сообщение не может быть пустым.")

    with connect_db() as db:
        exists = db.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone()
        if not exists:
            raise HTTPException(status_code=401, detail="Сначала войдите в систему.")
        db.execute(
            "INSERT INTO messages(username, role, content, created_at) VALUES(?, 'user', ?, ?)",
            (username, message, now_iso()),
        )

    try:
        answer = ask_ollama(message)
    except RuntimeError as exc:
        answer = (
            "AI Connect пока не подключён к языковой модели. "
            f"{exc} Установите Ollama, загрузите модель и повторите запрос."
        )

    with connect_db() as db:
        db.execute(
            "INSERT INTO messages(username, role, content, created_at) VALUES(?, 'assistant', ?, ?)",
            (username, answer, now_iso()),
        )
    return {"answer": answer}


@app.get("/api/devices")
def devices() -> dict[str, Any]:
    return {
        "devices": [{
            "name": os.environ.get("COMPUTERNAME") or os.environ.get("HOSTNAME") or "This computer",
            "role": "host",
            "status": "online",
            "cpu_percent": psutil.cpu_percent(interval=0.1),
            "ram_percent": psutil.virtual_memory().percent,
        }]
    }
