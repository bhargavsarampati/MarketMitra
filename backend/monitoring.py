"""Prometheus instrumentation for the hosted, single-worker API."""
from contextlib import contextmanager
import hmac
import time

from prometheus_client import (
    CollectorRegistry, Counter, Gauge, Histogram, GCCollector,
    PlatformCollector, ProcessCollector, generate_latest, CONTENT_TYPE_LATEST,
)
from werkzeug.wrappers import Response


# Keep labels finite. Never put IDs, query strings, account data or prompts in metrics.
ROUTES = frozenset((
    "me", "status", "history", "products", "save-product", "remove-product",
    "register", "login", "logout", "brand", "check-groq", "analyze", "generate",
    "delete", "favorite", "edit", "extend", "regenerate", "refine", "restore", "select",
))


def route_label(path):
    if path in ("/healthz", "/readyz"):
        return path
    if path.startswith("/api/"):
        route = path[5:]
        if route in ROUTES:
            return "/api/" + route
        for collection in ("history", "products"):
            if route.startswith(collection + "/"):
                return "/api/" + collection + "/:id"
    return "unmatched"


class Monitoring:
    def __init__(self, pool, token=""):
        self.token = token.strip().encode("utf-8")
        if self.token and len(self.token) < 32:
            raise RuntimeError("METRICS_TOKEN must contain at least 32 bytes")
        # Each app owns its registry; tests and app factories cannot register duplicates.
        self.registry = CollectorRegistry()
        ProcessCollector(registry=self.registry)
        PlatformCollector(registry=self.registry)
        GCCollector(registry=self.registry)
        labels = ("method", "route", "status")
        self.requests = Counter("marketmitra_http_requests_total", "Completed HTTP requests",
                                labels, registry=self.registry)
        self.duration = Histogram("marketmitra_http_request_duration_seconds",
                                  "Server request processing time", labels,
                                  buckets=(.01, .025, .05, .1, .25, .5, 1, 2.5, 5, 10, 30, 60, 120),
                                  registry=self.registry)
        self.inflight = Gauge("marketmitra_http_requests_in_progress", "Requests being processed",
                              registry=self.registry)
        self.register_pool(pool)

    def register_pool(self, pool):
        if pool is not None:
            for name, key, help_text in (
                ("size", "pool_size", "Open PostgreSQL connections"),
                ("available", "pool_available", "Idle PostgreSQL connections"),
                ("waiting", "requests_waiting", "Requests waiting for a PostgreSQL connection"),
                ("max", "pool_max", "Maximum PostgreSQL connections"),
            ):
                metric = Gauge("marketmitra_db_pool_" + name, help_text, registry=self.registry)
                metric.set_function(lambda key=key: pool.get_stats().get(key, 0))

    @contextmanager
    def track(self, method, path):
        method = method if method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS") else "OTHER"
        observation = {"status": 500}
        started = time.perf_counter()
        self.inflight.inc()
        try:
            yield observation
        finally:
            labels = (method, route_label(path), str(observation["status"]))
            self.requests.labels(*labels).inc()
            self.duration.labels(*labels).observe(time.perf_counter() - started)
            self.inflight.dec()

    def expose(self, request):
        headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
        # Fail closed until a deployment supplies a scrape credential.
        if not self.token:
            return Response(status=404, headers=headers)
        supplied = request.headers.get("Authorization", "").encode("utf-8")
        if not hmac.compare_digest(supplied, b"Bearer " + self.token):
            headers["WWW-Authenticate"] = "Bearer"
            return Response(status=401, headers=headers)
        if request.method not in ("GET", "HEAD"):
            headers["Allow"] = "GET, HEAD"
            return Response(status=405, headers=headers)
        return Response(generate_latest(self.registry), content_type=CONTENT_TYPE_LATEST, headers=headers)
