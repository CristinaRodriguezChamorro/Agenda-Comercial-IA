import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import COOKIE, create_app


PASSWORD = "test-only-password-12345"
HEADER = {"X-Agenda-Request": "1"}
PAYLOAD = {
    "client": "Cliente de prueba",
    "pickup_date": "2027-01-04",
    "items": [
        {"product": "Pollo", "quantity": "2 kg", "preparation": "Fileteado"},
        {"product": "Ternera", "quantity": "3 unidades"},
    ],
    "notes": "Pedido ficticio",
}


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = str(Path(self.directory.name) / "orders.sqlite3")
        self.addCleanup(self.directory.cleanup)

    def app(self, production=False, password=PASSWORD):
        return create_app(database_path=self.path, password=password, production=production)

    def login(self, client):
        response = client.post("/api/login", json={"password": PASSWORD}, headers=HEADER)
        self.assertEqual(response.status_code, 200, response.text)

    def test_frontend_served(self):
        with TestClient(self.app()) as client:
            for path, content_type in (
                ("/", "text/html"),
                ("/static/app.js", "javascript"),
                ("/static/styles.css", "text/css"),
            ):
                response = client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertIn(content_type, response.headers["content-type"])
            self.assertIn("Content-Security-Policy", client.get("/").headers)

    def test_authentication(self):
        with TestClient(self.app()) as client:
            self.assertEqual(client.get("/health").status_code, 200)
            self.assertFalse(client.get("/api/session").json()["authenticated"])
            self.assertEqual(client.get("/api/orders").status_code, 401)
            self.assertEqual(client.post("/api/login", json={"password": PASSWORD}).status_code, 403)
            self.assertEqual(client.post("/api/login", json={"password": "wrong"}, headers=HEADER).status_code, 401)
            self.login(client)
            self.assertTrue(client.get("/api/session").json()["authenticated"])
            self.assertEqual(client.post("/api/orders", json=PAYLOAD).status_code, 403)
            self.assertEqual(client.post("/api/logout", headers=HEADER).status_code, 200)
            self.assertEqual(client.get("/api/orders").status_code, 401)

    def test_crud_persistence_and_shared_data(self):
        with TestClient(self.app()) as client:
            self.login(client)
            created = client.post("/api/orders", json=PAYLOAD, headers=HEADER)
            self.assertEqual(created.status_code, 201, created.text)
            order = created.json()
            self.assertEqual(order["slot"], "unknown")
            self.assertEqual(order["status"], "pending")
            self.assertEqual(len(order["items"]), 2)
            oid = order["id"]
            self.assertEqual(client.get(f"/api/orders/{oid}").json()["client"], PAYLOAD["client"])
            # Segundo navegador; misma base de datos.
            with TestClient(self.app()) as other:
                self.login(other)
                self.assertEqual(other.get("/api/orders").json()[0]["id"], oid)
            updated = dict(PAYLOAD, slot="morning", items=[{"product": "Pollo", "quantity": "3 kg"}])
            result = client.put(f"/api/orders/{oid}", json=updated, headers=HEADER)
            self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(len(result.json()["items"]), 1)
            self.assertEqual(result.json()["slot"], "morning")
            for status in ("prepared", "delivered"):
                result = client.patch(f"/api/orders/{oid}/status", json={"status": status}, headers=HEADER)
                self.assertEqual(result.status_code, 200, result.text)
                self.assertEqual(result.json()["status"], status)
        # Nuevo ciclo de vida de la aplicación con el mismo archivo.
        with TestClient(self.app()) as restarted:
            self.login(restarted)
            saved = restarted.get(f"/api/orders/{oid}").json()
            self.assertEqual(saved["status"], "delivered")
            self.assertEqual(saved["items"][0]["quantity"], "3 kg")
            self.assertEqual(restarted.delete(f"/api/orders/{oid}", headers=HEADER).status_code, 204)
            self.assertEqual(restarted.get("/api/orders").json(), [])
            self.assertEqual(restarted.get(f"/api/orders/{oid}").status_code, 404)
        import sqlite3
        with sqlite3.connect(self.path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM order_items").fetchone()[0], 0)

    def test_invalid_input_and_unknown_order(self):
        with TestClient(self.app()) as client:
            self.login(client)
            cases = [
                dict(PAYLOAD, client="   "),
                dict(PAYLOAD, pickup_date="2027-02-31"),
                dict(PAYLOAD, items=[]),
                dict(PAYLOAD, slot="night"),
                dict(PAYLOAD, items=[{"product": "Pollo", "quantity": ""}]),
            ]
            for payload in cases:
                self.assertEqual(client.post("/api/orders", json=payload, headers=HEADER).status_code, 422)
            self.assertEqual(client.put("/api/orders/999", json=PAYLOAD, headers=HEADER).status_code, 404)
            self.assertEqual(client.delete("/api/orders/999", headers=HEADER).status_code, 404)

    def test_production_cookie_and_password_rotation(self):
        with TestClient(self.app(production=True), base_url="https://testserver") as client:
            response = client.post("/api/login", json={"password": PASSWORD}, headers=HEADER)
            cookie = response.headers["set-cookie"]
            self.assertIn("HttpOnly", cookie)
            self.assertIn("Secure", cookie)
            self.assertIn("SameSite=strict", cookie)
            token = client.cookies.get(COOKIE)
            self.assertTrue(client.get("/api/session").json()["authenticated"])
        with TestClient(self.app(production=True, password=PASSWORD + "-rotated"), base_url="https://testserver") as client:
            client.cookies.set(COOKIE, token)
            self.assertFalse(client.get("/api/session").json()["authenticated"])


if __name__ == "__main__":
    unittest.main()
