"""Render WSGI entry point with API, health checks and protected metrics."""
import json
import logging
import os
import uuid
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from werkzeug.exceptions import HTTPException
from werkzeug.wrappers import Request, Response

from app import Api, Problem, encode, now
import groq_cloud
from postgres import open_pool
from monitoring import Monitoring


class HostedApi(Api):
    hosted = True

    def __init__(self, server, request):
        self.server = server
        self.command = request.method
        self.headers = request.headers
        self.request = request
        self.cookie = None

    def read_body(self):
        return self.request.get_data()


def create_app():
    secret = Path("/etc/secrets/marketmitra.json")
    if secret.is_file():
        values = json.loads(secret.read_text("utf-8-sig"))
        for key in ("DATABASE_URL", "GROQ_API_KEY", "GROQ_MODEL", "GROQ_VISION_MODEL", "METRICS_TOKEN"):
            if key in values:
                os.environ.setdefault(key, values[key])
    origin = os.environ["FRONTEND_ORIGIN"]
    parsed = urlsplit(origin)
    if not parsed.hostname or origin != "https://" + parsed.netloc:
        raise RuntimeError("Set FRONTEND_ORIGIN to the exact HTTPS frontend origin")
    monitoring = Monitoring(None, os.getenv("METRICS_TOKEN", ""))
    server = SimpleNamespace(pool=open_pool(os.environ["DATABASE_URL"], now()))
    monitoring.register_pool(server.pool)

    def handle(request):
        request.max_content_length = 1_900_000
        api = HostedApi(server, request)
        request_id = str(uuid.uuid4())
        groq_cloud.set_request_id(request_id)
        try:
            if request.path == "/healthz" and request.method in ("GET", "HEAD"):
                return Response("ok", headers={"Cache-Control": "no-store"})
            if request.path == "/readyz" and request.method in ("GET", "HEAD"):
                try:
                    with server.pool.connection(timeout=2) as conn:
                        conn.execute("SELECT 1")
                except Exception:
                    return Response("unavailable", status=503, headers={"Cache-Control": "no-store"})
                return Response("ok", headers={"Cache-Control": "no-store"})
            if not request.path.startswith("/api/") or request.method not in ("GET", "POST"):
                raise Problem(404, "Unknown request.")
            if request.method == "POST" and (request.headers.get("Origin") != origin
                                              or request.mimetype != "application/json"):
                raise Problem(403, "Invalid request origin or content type.")
            result = api.api(request.path[5:])
            status = 200
        except Problem as exc:
            result, status = dict(error=str(exc), retryAfter=exc.retry_after), exc.status
        except HTTPException as exc:
            result, status = dict(error=exc.name), exc.code
        except Exception as exc:
            # Avoid logging user input, row contents or credentials.
            logging.error("API failed request_id=%s endpoint=%s error_type=%s",
                          request_id, request.path, type(exc).__name__)
            result, status = dict(error="Could not complete this request."), 500
        response = Response(encode(result), status=status, mimetype="application/json")
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                                 "X-Frame-Options": "DENY", "Vary": "Cookie, Origin",
                                 "X-Request-ID": request_id})
        if status == 429 and result.get("retryAfter"):
            response.headers["Retry-After"] = str(result["retryAfter"])
        if status == 200 and api.cookie:
            response.headers["Set-Cookie"] = api.cookie
        return response

    @Request.application
    def application(request):
        if request.path == "/metrics":
            return monitoring.expose(request)
        with monitoring.track(request.method, request.path) as observation:
            response = handle(request)
            observation["status"] = response.status_code
            return response

    return application
