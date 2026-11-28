from datetime import UTC, datetime
from hashlib import sha256
from uuid import uuid4

from flask import Flask, abort, g, jsonify, request
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import sessionmaker
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

from .auth import firebase_verifier
from .config import Settings
from .rate_limit import SlidingWindowLimiter

EXPECTED_SCHEMA_REVISION = "0008"


def create_app(settings=None, *, test_verifier=None):
    settings = settings or Settings.from_env()
    if test_verifier is not None and not settings.local:
        raise RuntimeError("Test identities require the isolated local configuration.")
    app = Flask(__name__)
    if settings.trusted_proxies > 0:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=settings.trusted_proxies,
            x_proto=settings.trusted_proxies,
            x_host=settings.trusted_proxies,
        )
    app.config.update(
        MAX_CONTENT_LENGTH=600_000,
        MAX_FORM_MEMORY_SIZE=100_000,
        POSTHOG_ENABLED=bool(settings.posthog_key),
    )
    engine = create_engine(
        settings.database_url,
        pool_pre_ping=True,
        pool_size=4,
        max_overflow=2,
        pool_timeout=5,
        connect_args={
            "connect_timeout": 5,
            "options": "-c statement_timeout=10000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=15000",
        },
    )
    sessions = sessionmaker(engine, expire_on_commit=False)
    limiter = SlidingWindowLimiter(settings.rate_limit_per_minute, window_seconds=60)
    app.extensions["grantum_engine"] = engine
    app.extensions["grantum_verifier"] = test_verifier or firebase_verifier(settings)
    app.extensions["grantum_limiter"] = limiter

    @app.before_request
    def open_request():
        g.request_id = uuid4().hex
        if request.method != "OPTIONS" and request.path != "/healthz":
            auth_header = request.headers.get("Authorization", "")
            token = (
                auth_header.partition(" ")[2] if auth_header.lower().startswith("bearer ") else ""
            )
            rate_key = (
                f"tok:{sha256(token.encode('utf-8')).hexdigest()[:24]}"
                if token
                else f"ip:{request.remote_addr or 'unknown'}"
            )
            allowed, retry_after = limiter.check(rate_key)
            if not allowed:
                g.rate_limit_retry_after = retry_after
                abort(429, "Too many requests. Wait before trying again.")
        g.db = sessions()

    @app.after_request
    def finish_request(response):
        session = g.get("db")
        if session is not None and response.status_code < 400:
            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                response = error(409, "The resource changed. Reload and try again.")
            except SQLAlchemyError:
                session.rollback()
                app.logger.error("Database commit failed for request %s", g.request_id)
                response = error(503, "The database is temporarily unavailable.")
        origin = request.headers.get("Origin")
        if origin in settings.allowed_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
            response.headers["Access-Control-Expose-Headers"] = (
                "X-Request-Id, X-Next-Cursor, Retry-After"
            )
            response.vary.add("Origin")
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Request-Id"] = g.get("request_id", "")
        if not settings.local or request.is_secure:
            response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        if response.status_code == 429 and getattr(g, "rate_limit_retry_after", None):
            response.headers["Retry-After"] = str(g.rate_limit_retry_after)
        return response

    @app.teardown_request
    def close_request(_exc):
        session = g.pop("db", None)
        if session is not None:
            session.close()

    @app.errorhandler(HTTPException)
    def request_error(exception):
        return error(exception.code, exception.description)

    @app.errorhandler(SQLAlchemyError)
    def database_error(_exc):
        app.logger.error("Database operation failed for request %s", g.get("request_id"))
        return error(503, "The database is temporarily unavailable.")

    @app.get("/healthz")
    def live():
        return {"status": "ok"}

    @app.get("/readyz")
    def ready():
        revision = g.db.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
        if revision != EXPECTED_SCHEMA_REVISION:
            abort(503, "Apply Grantum's pending database migrations.")
        return {"status": "ready"}

    @app.get("/api/v1/capabilities")
    def capabilities():
        return {
            "mode": "local" if settings.local else "connected",
            "documents": ["txt", "md"],
            "exports": ["markdown", "notebook", "word", "pdf"],
            "artifactKinds": ["application", "pitch-deck", "document"],
            "notifications": ["in-app"],
            "manualFunderReceipts": True,
            "profileRevisions": True,
            "workplanTasks": True,
            "bountyDrafts": True,
            "exportNarrative": True,
            "savedGrants": True,
            "visitedGrants": True,
            "bountyLinkVerifier": True,
            "accountExport": True,
            "accountDeletion": True,
            "cursorPagination": True,
        }

    from .attempts import routes as attempt_routes
    from .projects import routes as project_routes
    from .services import routes as service_routes

    for blueprint in [project_routes, attempt_routes, service_routes]:
        app.register_blueprint(blueprint, url_prefix="/api/v1")
    return app


def error(status, message):
    response = jsonify(error={"message": message, "requestId": g.get("request_id")})
    response.status_code = status
    return response


def now():
    return datetime.now(UTC)
