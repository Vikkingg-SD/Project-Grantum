import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from uuid import UUID

from flask import abort, current_app, g, request
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from . import enforce_rate_limit
from .auth import request_identity
from .models import Account, Attempt, Membership, Project, new_id


def _contains_nul(value) -> bool:
    if isinstance(value, str):
        return "\x00" in value
    if isinstance(value, list):
        return any(_contains_nul(item) for item in value)
    if isinstance(value, dict):
        return any(_contains_nul(k) or _contains_nul(v) for k, v in value.items())
    return False


def parse(model):
    if not request.is_json:
        abort(415, "Send a JSON request.")
    raw = request.get_data()
    if b"\x00" in raw:
        abort(422, "Text cannot contain null control characters.")
    try:
        parsed = model.model_validate_json(raw)
    except ValidationError:
        abort(422, "Check the required fields, sizes, and allowed values.")
    if _contains_nul(parsed.model_dump()):
        abort(422, "Text cannot contain null control characters.")
    return parsed


def account(*, create=False, lock=False):
    identity = g.get("grantum_identity")
    if identity is None:
        identity = request_identity(current_app.extensions["grantum_verifier"])
        enforce_rate_limit(f"uid:{identity.subject}")
        g.grantum_identity = identity
    if create:
        g.db.execute(
            insert(Account)
            .values(id=new_id(), subject=identity.subject, display_name=identity.name)
            .on_conflict_do_nothing(index_elements=[Account.subject])
        )
    query = select(Account).where(Account.subject == identity.subject)
    actor = g.db.scalar(query.with_for_update() if lock else query)
    if not actor:
        abort(401, "Start a Grantum session first.")
    if actor.suspended:
        abort(403, "This Grantum account is suspended.")
    return actor


def optional_account():
    if not request.headers.get("Authorization"):
        return None
    return account()


def staff():
    actor = account()
    if not actor.staff:
        abort(403, "This action requires a staff account.")
    return actor


def identifier(raw):
    try:
        return str(UUID(raw))
    except ValueError:
        abort(404, "This resource is unavailable.")


def project_access(raw, actor, *, roles=None, lock=False, allow_archived=False):
    project_id = identifier(raw)
    query = (
        select(Project, Membership.role)
        .join(Membership, Membership.project_id == Project.id)
        .where(Project.id == project_id, Membership.account_id == actor.id)
    )
    if lock:
        query = query.with_for_update(of=Project)
    row = g.db.execute(query).one_or_none()
    if not row:
        abort(404, "This project is unavailable.")
    project, role = row
    if lock:
        role = g.db.scalar(
            select(Membership.role).where(
                Membership.project_id == project.id, Membership.account_id == actor.id
            )
        )
        if role is None:
            abort(404, "This project is unavailable.")
    if roles is not None and role not in roles:
        abort(403, "Your project role cannot make this change.")
    if lock and project.archived and not allow_archived:
        abort(409, "Restore this project before editing it.")
    return project, role


def attempt_access(raw, actor, *, roles=None, lock=False):
    attempt_id = identifier(raw)
    row = g.db.execute(
        select(Attempt, Membership.role)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(Attempt.id == attempt_id, Membership.account_id == actor.id)
    ).one_or_none()
    if not row:
        abort(404, "This application attempt is unavailable.")
    attempt, role = row
    if roles is not None and role not in roles:
        abort(403, "Your project role cannot make this change.")
    if lock:
        _, role = project_access(attempt.project_id, actor, roles=roles, lock=True)
        g.db.refresh(attempt, with_for_update=True)
    return attempt, role


def require_version(row, expected):
    if row.version != expected:
        abort(409, "Someone changed this record. Reload before saving again.")


def pagination_args(default_limit=100, max_limit=100):
    raw_limit = request.args.get("limit")
    if raw_limit is None or raw_limit == "":
        limit = default_limit
    else:
        try:
            limit = int(raw_limit)
        except ValueError:
            abort(422, "Pagination limit must be an integer.")
        if not 1 <= limit <= max_limit:
            abort(422, f"Pagination limit must be between 1 and {max_limit}.")
    raw_cursor = request.args.get("cursor", "").strip()
    if not raw_cursor:
        return limit, None
    try:
        padded = raw_cursor + "=" * (-len(raw_cursor) % 4)
        decoded = json.loads(urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if not isinstance(decoded, list) or not decoded:
            raise ValueError("Invalid cursor")
    except (ValueError, UnicodeDecodeError, TypeError):
        abort(422, "Invalid pagination cursor.")
    return limit, decoded


def encode_cursor(*values):
    raw = json.dumps(list(values), separators=(",", ":")).encode("utf-8")
    return urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def paginated_response(rows, limit, cursor_fn):
    has_more = len(rows) > limit
    items = rows[:limit]
    if has_more and items:
        from flask import make_response

        resp = make_response(items)
        resp.headers["X-Next-Cursor"] = cursor_fn(items[-1])
        return resp
    return items
