"""Almacenamiento SQLite. Cada operación abre su propia conexión."""
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from .models import OrderInput

SCHEMA = """
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client TEXT NOT NULL,
    pickup_date TEXT NOT NULL,
    slot TEXT NOT NULL CHECK(slot IN ('unknown','morning','afternoon')),
    status TEXT NOT NULL CHECK(status IN ('pending','prepared','delivered')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product TEXT NOT NULL,
    quantity TEXT NOT NULL,
    preparation TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_orders_pickup ON orders(pickup_date, status);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
"""


def utc_now():
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, path: str):
        self.path = Path(path).expanduser().resolve()

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)

    @staticmethod
    def _order(conn, row):
        if row is None:
            return None
        result = dict(row)
        result["items"] = [dict(item) for item in conn.execute(
            "SELECT product, quantity, preparation FROM order_items WHERE order_id=? ORDER BY id",
            (row["id"],),
        )]
        return result

    @staticmethod
    def _insert_items(conn, order_id, items):
        conn.executemany(
            "INSERT INTO order_items(order_id, product, quantity, preparation) VALUES (?,?,?,?)",
            [(order_id, item.product, item.quantity, item.preparation) for item in items],
        )

    def list_orders(self):
        with self.connect() as conn:
            # Una transacción de lectura garantiza una instantánea coherente.
            conn.execute("BEGIN")
            rows = conn.execute(
                """SELECT * FROM orders ORDER BY pickup_date,
                CASE slot WHEN 'morning' THEN 0 WHEN 'afternoon' THEN 1 ELSE 2 END,
                id"""
            ).fetchall()
            return [self._order(conn, row) for row in rows]

    def get_order(self, order_id):
        with self.connect() as conn:
            conn.execute("BEGIN")
            return self._order(conn, conn.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone())

    def create_order(self, data: OrderInput):
        now = utc_now()
        with self.connect() as conn:
            cur = conn.execute(
                """INSERT INTO orders(client,pickup_date,slot,status,notes,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?)""",
                (data.client, data.pickup_date.isoformat(), data.slot, data.status, data.notes, now, now),
            )
            order_id = cur.lastrowid
            self._insert_items(conn, order_id, data.items)
            return self._order(conn, conn.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone())

    def update_order(self, order_id, data: OrderInput):
        with self.connect() as conn:
            cur = conn.execute(
                """UPDATE orders SET client=?,pickup_date=?,slot=?,status=?,notes=?,updated_at=? WHERE id=?""",
                (data.client, data.pickup_date.isoformat(), data.slot, data.status, data.notes, utc_now(), order_id),
            )
            if cur.rowcount == 0:
                return None
            conn.execute("DELETE FROM order_items WHERE order_id=?", (order_id,))
            self._insert_items(conn, order_id, data.items)
            return self._order(conn, conn.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone())

    def set_status(self, order_id, status):
        with self.connect() as conn:
            cur = conn.execute("UPDATE orders SET status=?,updated_at=? WHERE id=?", (status, utc_now(), order_id))
            if cur.rowcount == 0:
                return None
            return self._order(conn, conn.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone())

    def delete_order(self, order_id):
        with self.connect() as conn:
            return conn.execute("DELETE FROM orders WHERE id=?", (order_id,)).rowcount > 0

    def add_session(self, token_hash, expires_at, now):
        with self.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
            conn.execute("INSERT INTO sessions VALUES (?,?)", (token_hash, expires_at))

    def has_session(self, token_hash, now):
        with self.connect() as conn:
            return conn.execute(
                "SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?", (token_hash, now)
            ).fetchone() is not None

    def delete_session(self, token_hash):
        with self.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
