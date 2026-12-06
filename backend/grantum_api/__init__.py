from datetime import UTC, datetime
from uuid import uuid4

from flask import Flask, abort, current_app, g, jsonify, request
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DataError, IntegrityError, SQLAlchemyError
from sqlalchemy.orm import sessionmaker
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

from .auth import firebase_app_for, firebase_verifier
from .config import Settings
from .rate_limit import SlidingWindowLimiter

EXPECTED_SCHEMA_REVISION = "0009"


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
    app.extensions["grantum_engine"] = engine
    firebase_app = None if test_verifier else firebase_app_for(settings)
    app.extensions["grantum_firebase_app"] = firebase_app
    app.extensions["grantum_verifier"] = test_verifier or firebase_verifier(firebase_app)
    app.extensions["grantum_limiter"] = SlidingWindowLimiter(settings.rate_limit_per_minute)

    @app.before_request
    def open_request():
        g.request_id = uuid4().hex
        if request.method != "OPTIONS" and request.endpoint != "live":
            enforce_rate_limit(f"ip:{request.remote_addr or 'unknown'}")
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

    @app.errorhandler(IntegrityError)
    def integrity_error(_exc):
        session = g.get("db")
        if session is not None:
            session.rollback()
        return error(
            409, "The resource changed or is still referenced elsewhere. Reload and try again."
        )

    @app.errorhandler(DataError)
    def data_error(_exc):
        session = g.get("db")
        if session is not None:
            session.rollback()
        return error(422, "Check the text and field values before saving.")

    @app.errorhandler(SQLAlchemyError)
    def database_error(_exc):
        session = g.get("db")
        if session is not None:
            session.rollback()
        app.logger.error("Database operation failed for request %s", g.get("request_id"))
        return error(503, "The database is temporarily unavailable.")

    @app.get("/health")
    @app.get("/healthz")
    def live():
        return {"status": "ok"}

    @app.get("/ready")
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
            "standaloneAttempts": True,
            "fullProjectDossier": True,
            "profileAudit": True,
            "staffCatalogManagement": True,
            "extendedOpportunityFacets": True,
        }

    from .attempts import routes as attempt_routes
    from .projects import routes as project_routes
    from .services import routes as service_routes

    for blueprint in [project_routes, attempt_routes, service_routes]:
        app.register_blueprint(blueprint, url_prefix="/api/v1")
    return app


def enforce_rate_limit(key):
    allowed, retry_after = current_app.extensions["grantum_limiter"].check(key)
    if not allowed:
        g.rate_limit_retry_after = retry_after
        abort(429, "Too many requests. Wait before trying again.")


def error(status, message):
    response = jsonify(error={"message": message, "requestId": g.get("request_id")})
    response.status_code = status
    return response


def now():
    return datetime.now(UTC)
