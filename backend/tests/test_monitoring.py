import os
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app

try:
    from prometheus_client.parser import text_string_to_metric_families
    from werkzeug.test import Client
    from werkzeug.wrappers import Request
    import hosted
    from monitoring import Monitoring
except ModuleNotFoundError as exc:
    if exc.name not in ("prometheus_client", "werkzeug", "psycopg", "psycopg_pool"):
        raise
    hosted = None


TOKEN = "test-scrape-credential-" + "a" * 32


@unittest.skipUnless(hosted, "Install backend/requirements.txt for monitoring tests")
class MonitoringTests(unittest.TestCase):
    def client(self, token=TOKEN, pool=None):
        db = app.open_db(":memory:")
        self.addCleanup(db.close)
        server = type("Server", (), dict(pool=pool, db=db))()
        with patch.dict(os.environ, FRONTEND_ORIGIN="https://studio.example.test",
                        DATABASE_URL="test", METRICS_TOKEN=token), \
                patch.object(hosted, "open_pool", return_value=pool), \
                patch.object(hosted, "SimpleNamespace", return_value=server):
            return Client(hosted.create_app())

    def metrics(self, client):
        response = client.get("/metrics", headers={"Authorization": "Bearer " + TOKEN})
        self.assertEqual(response.status_code, 200)
        return {sample.name + str(sorted(sample.labels.items())): sample
                for family in text_string_to_metric_families(response.text) for sample in family.samples}

    def test_scrape_auth_is_closed_and_does_not_set_session(self):
        client = self.client()
        self.assertEqual(client.get("/metrics").status_code, 401)
        self.assertEqual(client.get("/metrics", headers={"Authorization": "Bearer wrong"}).status_code, 401)
        self.assertEqual(client.get("/metrics", headers={"Authorization": "Bearer \u2603"}).status_code, 401)
        headers = {"Authorization": "Bearer " + TOKEN}
        result = client.get("/metrics", headers=headers)
        self.assertIn("text/plain", result.content_type)
        self.assertEqual(result.headers["Cache-Control"], "private, no-store")
        self.assertNotIn("Set-Cookie", result.headers)
        self.assertNotIn(TOKEN, result.get_data(as_text=True))
        head = client.head("/metrics", headers=headers)
        self.assertEqual(head.status_code, 200)
        self.assertEqual(head.data, b"")
        self.assertEqual(client.post("/metrics", headers=headers).status_code, 405)
        self.assertEqual(self.client("").get("/metrics", headers=headers).status_code, 404)
        with self.assertRaises(RuntimeError):
            Monitoring(None, "short")

    def test_labels_are_bounded_and_errors_and_timings_are_recorded(self):
        client = self.client()
        client.get("/api/me")
        for secret in ("private-product-123", "other-product-456"):
            client.get("/api/products/" + secret + "?email=private@example.test")
        for route in ("/api/unknown-one", "/api/unknown-two"):
            client.open(route, method="ARBITRARY-METHOD")
        with patch.object(hosted.HostedApi, "api", side_effect=RuntimeError("sensitive input")):
            self.assertEqual(client.get("/api/status").status_code, 500)
        samples = list(self.metrics(client).values())
        requests = [sample for sample in samples if sample.name == "marketmitra_http_requests_total"]
        totals = {(s.labels["method"], s.labels["route"], s.labels["status"]): s.value for s in requests}
        self.assertEqual(totals[("GET", "/api/me", "200")], 1)
        self.assertEqual(totals[("GET", "/api/products/:id", "403")], 2)
        self.assertEqual(totals[("OTHER", "unmatched", "404")], 2)
        self.assertEqual(totals[("GET", "/api/status", "500")], 1)
        self.assertFalse(any("/metrics" == s.labels.get("route") for s in samples))
        self.assertTrue(any(s.name == "marketmitra_http_request_duration_seconds_count" and s.value > 0 for s in samples))
        self.assertEqual(next(s.value for s in samples if s.name == "marketmitra_http_requests_in_progress"), 0)
        for sample in samples:
            for value in sample.labels.values():
                self.assertNotIn("private", value)
                self.assertNotIn("?", value)

    def test_exception_resets_inflight_and_apps_have_independent_registries(self):
        monitoring = Monitoring(None, TOKEN)
        with self.assertRaises(ValueError):
            with monitoring.track("GET", "/api/me"):
                raise ValueError()
        result = monitoring.expose(Request.from_values(headers={"Authorization": "Bearer " + TOKEN}))
        self.assertIn('route="/api/me",status="500"} 1.0', result.get_data(as_text=True))
        self.assertIn("marketmitra_http_requests_in_progress 0.0", result.get_data(as_text=True))
        self.client().get("/healthz")
        other = self.metrics(self.client())
        self.assertFalse(any(s.name == "marketmitra_http_requests_total" for s in other.values()))

    def test_database_readiness_and_pool_stats(self):
        pool = MagicMock()
        pool.get_stats.return_value = dict(pool_size=3, pool_available=2, requests_waiting=1, pool_max=5)
        client = self.client(pool=pool)
        self.assertEqual(client.get("/readyz").status_code, 200)
        pool.connection.assert_called_with(timeout=2)
        pool.connection.return_value.__enter__.return_value.execute.assert_called_with("SELECT 1")
        samples = list(self.metrics(client).values())
        self.assertEqual(next(s.value for s in samples if s.name == "marketmitra_db_pool_size"), 3)
        self.assertEqual(next(s.value for s in samples if s.name == "marketmitra_db_pool_waiting"), 1)
        pool.connection.side_effect = RuntimeError("private database connection string")
        response = client.get("/readyz")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.text, "unavailable")
        self.assertEqual(client.get("/healthz").status_code, 200)
