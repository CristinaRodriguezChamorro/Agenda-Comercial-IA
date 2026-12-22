import hashlib
import hmac
import os
import secrets
import threading
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .db import Database
from .models import LoginInput, Order, OrderInput, StatusInput

STATIC = Path(__file__).parent / "static"
COOKIE = "agenda_session"
SESSION_LIFETIME = 60 * 60 * 12


def create_app(database_path=None, password=None, production=None):
    if production is None:
        production = bool(os.getenv("RAILWAY_ENVIRONMENT")) or os.getenv("APP_ENV") == "production"
    db = Database(database_path or os.getenv("DATABASE_PATH", "./data/agenda.sqlite3"))
    password = password if password is not None else os.getenv("APP_PASSWORD", "")
    password_key = hashlib.sha256(password.encode()).digest()

    @asynccontextmanager
    async def lifespan(_app):
        if len(password) < 16:
            raise RuntimeError("Configura APP_PASSWORD con al menos 16 caracteres antes de arrancar.")
        db.initialize()
        yield

    app = FastAPI(title="Agenda Comercial IA", version="0.1.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    attempts = deque()
    lock = threading.Lock()

    def token_hash(token):
        # Vincular el hash a la contraseña invalida las sesiones al rotarla.
        return hmac.new(password_key, token.encode(), hashlib.sha256).hexdigest()

    def require_session(request: Request):
        token = request.cookies.get(COOKIE, "")
        if not token or len(token) > 128 or not db.has_session(token_hash(token), int(time.time())):
            raise HTTPException(401, "Inicia sesión para continuar.")
        return token

    def require_write_header(request: Request):
        # Cabecera personalizada y cookie SameSite: las escrituras no se aceptan desde formularios externos.
        if request.headers.get("X-Agenda-Request") != "1":
            raise HTTPException(403, "Petición no autorizada.")

    @app.middleware("http")
    async def headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        if request.url.path.startswith("/api") or request.url.path == "/":
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(STATIC / "index.html")

    @app.get("/health", include_in_schema=False)
    def health():
        with db.connect() as conn:
            conn.execute("SELECT 1 FROM orders LIMIT 1")
        return {"status": "ok"}

    @app.get("/api/session")
    def session(request: Request):
        token = request.cookies.get(COOKIE, "")
        return {"authenticated": bool(token and len(token) <= 128 and db.has_session(token_hash(token), int(time.time())))}

    @app.post("/api/login", dependencies=[Depends(require_write_header)])
    def login(data: LoginInput, request: Request, response: Response):
        now = int(time.time())
        with lock:
            while attempts and attempts[0] <= now - 60:
                attempts.popleft()
            if len(attempts) >= 15:
                raise HTTPException(429, "Demasiados intentos. Espera un minuto.")
            if not secrets.compare_digest(data.password.encode(), password.encode()):
                attempts.append(now)
                raise HTTPException(401, "Contraseña incorrecta.")
        old = request.cookies.get(COOKIE, "")
        if old and len(old) <= 128:
            db.delete_session(token_hash(old))
        token = secrets.token_urlsafe(32)
        db.add_session(token_hash(token), now + SESSION_LIFETIME, now)
        response.set_cookie(COOKIE, token, max_age=SESSION_LIFETIME, httponly=True,
                            secure=production, samesite="strict", path="/")
        return {"authenticated": True}

    @app.post("/api/logout", dependencies=[Depends(require_write_header)])
    def logout(request: Request, response: Response):
        token = request.cookies.get(COOKIE, "")
        if token and len(token) <= 128:
            db.delete_session(token_hash(token))
        response.delete_cookie(COOKIE, path="/", secure=production, httponly=True, samesite="strict")
        return {"authenticated": False}

    def found(result):
        if result is None:
            raise HTTPException(404, "El pedido ya no existe.")
        return result

    @app.get("/api/orders", response_model=list[Order], dependencies=[Depends(require_session)])
    def orders():
        return db.list_orders()

    @app.get("/api/orders/{order_id}", response_model=Order, dependencies=[Depends(require_session)])
    def order(order_id: int):
        return found(db.get_order(order_id))

    write_deps = [Depends(require_session), Depends(require_write_header)]

    @app.post("/api/orders", response_model=Order, status_code=201, dependencies=write_deps)
    def create(data: OrderInput):
        return db.create_order(data)

    @app.put("/api/orders/{order_id}", response_model=Order, dependencies=write_deps)
    def update(order_id: int, data: OrderInput):
        return found(db.update_order(order_id, data))

    @app.patch("/api/orders/{order_id}/status", response_model=Order, dependencies=write_deps)
    def status(order_id: int, data: StatusInput):
        return found(db.set_status(order_id, data.status))

    @app.delete("/api/orders/{order_id}", status_code=204, dependencies=write_deps)
    def delete(order_id: int):
        if not db.delete_order(order_id):
            raise HTTPException(404, "El pedido ya no existe.")
        return Response(status_code=204)

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app


app = create_app()
