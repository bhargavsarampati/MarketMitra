import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app

try:
    import hosted
    from werkzeug.test import Client
except ModuleNotFoundError as exc:
    if exc.name not in ("werkzeug", "psycopg", "psycopg_pool", "prometheus_client"):
        raise
    hosted = None


@unittest.skipUnless(hosted, "Install backend/requirements.txt for hosted API tests")
class HostedTests(unittest.TestCase):
    def test_rate_limit_exposes_retry_after_header(self):
        origin = "https://studio.example.test"
        with patch.dict(os.environ, FRONTEND_ORIGIN=origin, DATABASE_URL="test", METRICS_TOKEN=""), \
                patch.object(hosted, "open_pool", return_value=None), \
                patch.object(hosted.HostedApi, "api", side_effect=app.Problem(429, "Wait before trying again.", 125)):
            response = Client(hosted.create_app()).get("/api/status")
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["Retry-After"], "125")
        self.assertEqual(response.json["retryAfter"], 125)

    def test_web_session_and_ai_access(self):
        origin = "https://studio.example.test"
        db = app.open_db(":memory:")
        self.addCleanup(db.close)
        with patch.dict(os.environ, FRONTEND_ORIGIN=origin, DATABASE_URL="test", GROQ_API_KEY="fixture"), \
                patch.object(hosted, "open_pool", return_value=None), \
                patch.object(hosted, "SimpleNamespace", return_value=type("Server", (), dict(pool=None, db=db))()):
            client = Client(hosted.create_app())
            self.assertEqual(client.get("/healthz").status_code, 200)
            cookie = client.get("/api/me").headers["Set-Cookie"]
            for field in ("__Host-mm=", "Secure", "HttpOnly", "SameSite=Strict"):
                self.assertIn(field, cookie)
            self.assertFalse(client.get("/api/status").json["online"])
            self.assertEqual(client.post("/api/logout", json={}, headers={"Origin": "https://wrong.test"}).status_code, 403)
            def post(name, **body):
                return client.post("/api/" + name, json=body, headers={"Origin": origin})
            self.assertEqual(client.get("/api/products").status_code, 403)
            self.assertEqual(post("save-product").status_code, 403)
            for route in ("check-groq", "analyze", "generate", "extend", "regenerate", "refine"):
                self.assertEqual(post(route, mode="ai").status_code, 403)
            self.assertEqual(post("generate", mode="template", approved=True,
                                  product=dict(app.studio.EMPTY, product="Tea")).status_code, 200)
            self.assertEqual(post("register", email="test@example.test", password="fixture-password").status_code, 200)
            self.assertTrue(client.get("/api/status").json["online"])
            self.assertEqual(len(client.get("/api/history").json), 1)
            item = dict(app.studio.EMPTY, product="Tea", price="799", photo="/solea-serum.jpg")
            self.assertEqual(post("save-product", product=dict(item, price="-1")).status_code, 400)
            ref = post("save-product", product=item).json
            route = "/api/products/" + ref["id"]
            self.assertEqual(client.get(route).json["product"]["photo"], item["photo"])
            self.assertNotIn("photo", client.get("/api/products").json[0])
            revised = post("save-product", **ref, product=dict(item, price="499")).json
            self.assertEqual(revised["revision"], 1)
            self.assertEqual(post("save-product", **ref, product=item).status_code, 409)
            self.assertEqual(post("remove-product", **ref).status_code, 409)
            self.assertEqual(client.get(route).json["product"]["price"], "499")
            self.assertEqual(post("logout").status_code, 200)
            self.assertFalse(client.get("/api/status").json["online"])
            self.assertEqual(post("register", email="other@example.test", password="fixture-password").status_code, 200)
            self.assertEqual(client.get("/api/products").json, [])
            self.assertEqual(client.get(route).status_code, 404)
            self.assertEqual(post("save-product", **revised, product=item).status_code, 409)
            self.assertEqual(post("remove-product", **revised).status_code, 409)
            self.assertEqual(post("login", email="test@example.test", password="fixture-password").status_code, 200)
            self.assertEqual(post("remove-product", **revised).status_code, 200)
            self.assertEqual(client.get("/api/products").json, [])
            self.assertEqual(len(client.get("/api/history").json), 1)
