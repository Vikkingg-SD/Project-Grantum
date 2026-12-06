from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

from flask import Blueprint, abort, g
from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert

from .analytics import record
from .contracts import AttemptPayload, DraftUpdate, TaskUpdate, VersionPayload, WorkTransition
from .models import (
    Account,
    Attempt,
    AttemptTask,
    Audit,
    Membership,
    Notice,
    Opportunity,
    Project,
    ProjectRevision,
    Revision,
    SavedGrant,
    VisitedGrant,
    new_id,
)
from .requests import (
    account,
    attempt_access,
    encode_cursor,
    paginated_response,
    pagination_args,
    parse,
    project_access,
    require_version,
)

routes = Blueprint("attempts", __name__)
EDIT = {"owner", "editor"}
REVIEW = {"owner", "reviewer"}
WORKING = {"drafting", "review"}
LOCKED_STATUSES = {"submitted", "awarded", "declined"}
WORKPLAN_TASKS = (
    ("sections", "Address required funder sections", "Drafting"),
    ("audit", "Run audit on current revision", "Audit"),
    ("budget", "Review itemized budget lines", "Budget"),
    ("export", "Verify export bundle readiness", "Export"),
    ("submission", "Record official submission receipt", "Progress Tracking"),
)
WORKPLAN_MAP = {key: (title, tab) for key, title, tab in WORKPLAN_TASKS}
STANDALONE_TEMPLATES = {
    "grant": ("Project summary", "Objectives", "Delivery plan", "Budget"),
    "startup": ("Problem", "Solution", "Market", "Business model"),
    "rd": (
        "Hypothesis & novelty",
        "Tech stack",
        "Methodology",
        "Validation & TRL",
        "IP & commercialization",
        "Budget",
        "Risk & safety",
    ),
    "social": ("Community need", "Beneficiaries", "Activities", "Impact"),
    "invention": ("Problem", "Novelty", "Technical approach", "Validation"),
    "other": ("Overview", "Goals", "Plan", "Resources"),
}


def _funder_requirement_status(attempt, grant):
    authored = {
        section["name"].casefold() for section in attempt.sections if section["text"].strip()
    }
    if grant is None:
        required = [section["name"] for section in attempt.sections]
        missing = [name for name in required if name.casefold() not in authored]
        return required, missing
    meta = attempt.workbench_meta or {}
    mappings = (
        meta.get("requirementMappings") if isinstance(meta.get("requirementMappings"), list) else []
    )
    approved_mapped = {
        str(entry.get("requirement") or "").strip().casefold()
        for entry in mappings
        if isinstance(entry, dict) and entry.get("reviewStatus") == "approved"
    }
    required = list(grant.requirements)
    missing = [
        name
        for name in required
        if name.casefold() not in authored and name.casefold() not in approved_mapped
    ]
    return required, missing


def _parse_non_negative_amount(raw):
    text = str(raw or "").strip().replace("$", "").replace(",", "").replace(" ", "")
    if not text:
        return None
    try:
        val = Decimal(text)
    except InvalidOperation:
        return None
    if val < Decimal(0) or not val.is_finite():
        return None
    return val


def _evaluate_budget_health(attempt):
    meta = attempt.workbench_meta or {}
    cfg = meta.get("budgetConfig") if isinstance(meta.get("budgetConfig"), dict) else {}
    items = cfg.get("items") if isinstance(cfg.get("items"), list) else []
    has_cfg = bool(
        items
        or str(cfg.get("fundingCap") or "").strip()
        or str(cfg.get("overheadPctCap") or "").strip()
        or str(cfg.get("overheadAmount") or "").strip()
    )
    has_legacy = bool(attempt.budget)
    if not has_cfg and not has_legacy:
        return {"hasBudget": False, "healthy": True, "issue": None}

    direct_subtotal = Decimal(0)
    if items:
        for item in items:
            desc = str(item.get("description") or "").strip()
            qty_raw = str(item.get("quantity") or "").strip().replace(",", "").replace(" ", "")
            rate = _parse_non_negative_amount(item.get("unitRate"))
            try:
                qty = Decimal(qty_raw) if qty_raw else None
            except InvalidOperation:
                qty = None
            if not desc or qty is None or not qty.is_finite() or qty <= Decimal(0) or rate is None:
                return {
                    "hasBudget": True,
                    "healthy": False,
                    "issue": "Resolve incomplete or invalid budget line items.",
                }
            direct_subtotal += qty * rate
    elif has_legacy:
        for line in attempt.budget:
            minor = line.get("amountMinor", 0)
            if not isinstance(minor, int) or minor < 0:
                return {
                    "hasBudget": True,
                    "healthy": False,
                    "issue": "Invalid budget line amount.",
                }
            direct_subtotal += Decimal(minor) / Decimal(100)

    cap_raw = str(cfg.get("fundingCap") or "").strip()
    funding_cap = _parse_non_negative_amount(cap_raw) if cap_raw else None
    if cap_raw and funding_cap is None:
        return {
            "hasBudget": bool(items or has_legacy),
            "healthy": False,
            "issue": "Funding cap must be a valid non-negative number.",
        }

    pct_raw = str(cfg.get("overheadPctCap") or "").strip()
    overhead_pct_cap = _parse_non_negative_amount(pct_raw) if pct_raw else None
    if pct_raw and overhead_pct_cap is None:
        return {
            "hasBudget": bool(items or has_legacy),
            "healthy": False,
            "issue": "Overhead cap (%) must be a valid non-negative number.",
        }

    oh_raw = str(cfg.get("overheadAmount") or "").strip()
    overhead_amount = _parse_non_negative_amount(oh_raw) if oh_raw else Decimal(0)
    if oh_raw and overhead_amount is None:
        return {
            "hasBudget": bool(items or has_legacy),
            "healthy": False,
            "issue": "Overhead amount must be a valid non-negative number.",
        }

    grand_total = direct_subtotal + (overhead_amount or Decimal(0))
    if funding_cap is not None and grand_total > funding_cap:
        return {
            "hasBudget": bool(items or has_legacy),
            "healthy": False,
            "issue": "Budget total exceeds funding cap.",
        }
    if (
        overhead_pct_cap is not None
        and overhead_amount is not None
        and (
            (
                direct_subtotal > Decimal(0)
                and (overhead_amount / direct_subtotal) * Decimal(100) > overhead_pct_cap
            )
            or (direct_subtotal == Decimal(0) and overhead_amount > Decimal(0))
        )
    ):
        return {
            "hasBudget": bool(items or has_legacy),
            "healthy": False,
            "issue": "Indirect overhead exceeds allowed percentage cap.",
        }
    return {"hasBudget": bool(items or has_legacy), "healthy": True, "issue": None}


def draft_snapshot(attempt):
    return {
        "title": attempt.title,
        "sections": attempt.sections,
        "budget": attempt.budget,
        "outputs": attempt.outputs or ["application"],
        "exportNarrative": attempt.export_narrative or "",
        "profileVersion": attempt.profile_version,
        "templateKind": attempt.template_kind or "grant",
        "templateApplied": bool(attempt.template_applied),
        "removedCatalogSections": attempt.removed_catalog_sections or [],
        "workbenchMeta": attempt.workbench_meta or {},
        "status": attempt.status,
        "receipt": attempt.receipt,
        "decisionReference": attempt.decision_reference,
    }


def attempt_view(attempt, grant, role):
    required, missing = _funder_requirement_status(attempt, grant)
    done = len(required) - len(missing)
    outline_total = len(attempt.sections)
    outline_done = sum(1 for section in attempt.sections if section["text"].strip())
    budget_health = _evaluate_budget_health(attempt)
    current_audit = g.db.scalar(
        select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == attempt.version)
    )
    return {
        "id": attempt.id,
        "projectId": attempt.project_id,
        "grantId": attempt.grant_id,
        "grantTitle": grant.title if grant else "Standalone preparation draft",
        "role": role,
        "version": attempt.version,
        "requirements": required,
        "funderRequirements": list(grant.requirements) if grant else [],
        "missingFunderRequirements": missing,
        "completionPct": round(100 * done / len(required)) if required else 0,
        "workingOutlineCompletionPct": (
            round(100 * outline_done / outline_total) if outline_total else 0
        ),
        "budgetHealthy": bool(budget_health["healthy"]),
        "budgetIssue": budget_health["issue"],
        "auditScore": current_audit.score if current_audit else None,
        "auditPassed": bool(current_audit and current_audit.score >= 85),
        "updatedAt": attempt.updated_at.isoformat(),
        **draft_snapshot(attempt),
    }


def write_revision(attempt, actor, summary=""):
    attempt.updated_at = datetime.now(UTC)
    g.db.add(
        Revision(
            attempt_id=attempt.id,
            version=attempt.version,
            actor_id=actor.id,
            summary=(summary or "").strip()[:240],
            author_name=actor.display_name[:120],
            snapshot=draft_snapshot(attempt),
        )
    )


def invalidate_verified_tasks(attempt_id):
    g.db.execute(
        delete(AttemptTask).where(
            AttemptTask.attempt_id == attempt_id, AttemptTask.status == "verified"
        )
    )


@routes.get("/attempts")
def attempts():
    actor = account()
    limit, cursor = pagination_args(default_limit=100, max_limit=100)
    query = (
        select(Attempt, Opportunity, Membership.role)
        .outerjoin(Opportunity, Opportunity.id == Attempt.grant_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(Membership.account_id == actor.id)
    )
    if cursor is not None:
        if len(cursor) != 2 or not all(isinstance(part, str) for part in cursor):
            abort(422, "Invalid pagination cursor.")
        try:
            cursor_dt = datetime.fromisoformat(cursor[0])
        except ValueError:
            abort(422, "Invalid pagination cursor.")
        query = query.where(tuple_(Attempt.updated_at, Attempt.id) < (cursor_dt, cursor[1]))
    rows = g.db.execute(
        query.order_by(Attempt.updated_at.desc(), Attempt.id.desc()).limit(limit + 1)
    ).all()
    payload = [attempt_view(attempt, grant, role) for attempt, grant, role in rows]
    return paginated_response(
        payload,
        limit,
        lambda item: encode_cursor(item["updatedAt"], item["id"]),
    )


@routes.post("/attempts")
def create_attempt():
    actor = account()
    body = parse(AttemptPayload)
    project, role = project_access(str(body.projectId), actor, roles=EDIT, lock=True)
    grant = None
    if body.grantId is not None:
        grant = g.db.get(Opportunity, body.grantId)
        if not grant:
            abort(404, "This opportunity is unavailable.")
        initial_sections = [{"name": name, "text": ""} for name in grant.requirements]
    elif body.sections:
        initial_sections = [item.model_dump(exclude_none=True) for item in body.sections]
    else:
        preset = STANDALONE_TEMPLATES.get(body.templateKind.lower(), STANDALONE_TEMPLATES["grant"])
        initial_sections = [{"name": name, "text": ""} for name in preset]
    attempt_id = g.db.scalar(
        insert(Attempt)
        .values(
            id=new_id(),
            project_id=project.id,
            grant_id=grant.id if grant else None,
            request_key=str(body.requestKey),
            profile_version=project.version,
            title=body.title,
            template_kind=body.templateKind,
            sections=initial_sections,
            outputs=["application"],
            export_narrative="",
        )
        .on_conflict_do_nothing(constraint="uq_attempt_request")
        .returning(Attempt.id)
    )
    if attempt_id:
        attempt = g.db.get(Attempt, attempt_id)
        write_revision(attempt, actor, "Initial draft")
        record(actor, "attempt_created")
        return attempt_view(attempt, grant, role), 201
    attempt = g.db.scalar(
        select(Attempt).where(
            Attempt.project_id == project.id, Attempt.request_key == str(body.requestKey)
        )
    )
    first = g.db.get(Revision, (attempt.id, 1))
    target_grant_id = grant.id if grant else None
    if attempt.grant_id != target_grant_id or first.snapshot["title"] != body.title:
        abort(409, "This request was already used for a different attempt.")
    return attempt_view(attempt, grant, role)


@routes.get("/attempts/<attempt_id>")
def attempt_detail(attempt_id):
    attempt, role = attempt_access(attempt_id, account())
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    return attempt_view(attempt, grant, role)


@routes.patch("/attempts/<attempt_id>")
def save_attempt(attempt_id):
    actor = account()
    attempt, role = attempt_access(attempt_id, actor, roles=EDIT, lock=True)
    payload = parse(DraftUpdate)
    require_version(attempt, payload.version)
    if attempt.status not in WORKING:
        abort(409, "Reopen the attempt before editing it.")
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    next_template_applied = (
        payload.templateApplied
        if payload.templateApplied is not None
        else bool(attempt.template_applied)
    )
    next_removed = (
        payload.removedCatalogSections
        if payload.removedCatalogSections is not None
        else (attempt.removed_catalog_sections or [])
    )
    if grant is not None and not next_template_applied:
        removed_set = {name.casefold() for name in next_removed}
        active_required = [
            name for name in grant.requirements if name.casefold() not in removed_set
        ]
        if active_required:
            names = {entry.name.casefold() for entry in payload.sections}
            if any(name.casefold() not in names for name in active_required):
                abort(422, "Keep the required opportunity sections in this attempt.")
    if payload.profileVersion is not None and not g.db.get(
        ProjectRevision, (attempt.project_id, payload.profileVersion)
    ):
        abort(422, "Select an existing project profile revision.")
    next_meta = dict(attempt.workbench_meta or {})
    if payload.workbenchMeta is not None:
        updates = payload.workbenchMeta.model_dump(exclude_unset=True)
        for key, value in updates.items():
            if value is None:
                next_meta.pop(key, None)
            else:
                next_meta[key] = value
    changes = {
        "title": payload.title,
        "sections": [item.model_dump(exclude_none=True) for item in payload.sections],
        "budget": [item.model_dump() for item in payload.budget],
        "outputs": list(payload.outputs),
        "export_narrative": payload.exportNarrative,
        "profile_version": (
            payload.profileVersion
            if payload.profileVersion is not None
            else attempt.profile_version
        ),
        "template_kind": payload.templateKind or attempt.template_kind,
        "template_applied": next_template_applied,
        "removed_catalog_sections": next_removed,
        "workbench_meta": next_meta,
    }
    if any(getattr(attempt, key) != value for key, value in changes.items()):
        for key, value in changes.items():
            setattr(attempt, key, value)
        attempt.version += 1
        write_revision(attempt, actor, payload.commitSummary)
        invalidate_verified_tasks(attempt.id)
    return attempt_view(attempt, grant, role)


@routes.get("/attempts/<attempt_id>/revisions")
def revisions(attempt_id):
    attempt, _ = attempt_access(attempt_id, account())
    entries = g.db.scalars(
        select(Revision)
        .where(Revision.attempt_id == attempt.id)
        .order_by(Revision.version.desc())
        .limit(100)
    )
    return [
        {
            "version": entry.version,
            "createdAt": entry.created_at.isoformat(),
            "status": entry.snapshot["status"],
            "summary": entry.summary,
            "authorName": entry.author_name,
            "snapshot": entry.snapshot,
        }
        for entry in entries
    ]


@routes.post("/attempts/<attempt_id>/revisions/<int:version>/restore")
def restore_revision(attempt_id, version):
    actor = account()
    attempt, role = attempt_access(attempt_id, actor, roles=EDIT, lock=True)
    require_version(attempt, parse(VersionPayload).version)
    if attempt.status not in WORKING:
        abort(409, "Reopen the attempt before restoring a revision.")
    if not 1 <= version <= attempt.version:
        abort(404, "This revision is unavailable.")
    entry = g.db.get(Revision, (attempt.id, version))
    if not entry:
        abort(404, "This revision is unavailable.")
    for key in ["title", "sections", "budget"]:
        setattr(attempt, key, entry.snapshot[key])
    attempt.outputs = entry.snapshot.get("outputs") or ["application"]
    attempt.export_narrative = entry.snapshot.get("exportNarrative", "")
    attempt.template_kind = entry.snapshot.get("templateKind", attempt.template_kind)
    attempt.template_applied = bool(entry.snapshot.get("templateApplied", False))
    attempt.removed_catalog_sections = entry.snapshot.get("removedCatalogSections", [])
    attempt.workbench_meta = entry.snapshot.get("workbenchMeta", {})
    if entry.snapshot.get("profileVersion") is not None:
        attempt.profile_version = entry.snapshot["profileVersion"]
    attempt.version += 1
    write_revision(attempt, actor, f"Restored revision v{version}")
    invalidate_verified_tasks(attempt.id)
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    return attempt_view(attempt, grant, role)


def audit_view(audit, version):
    return {
        "id": audit.id,
        "version": audit.version,
        "score": audit.score,
        "missing": audit.missing,
        "current": audit.version == version,
        "createdAt": audit.created_at.isoformat(),
    }


@routes.get("/attempts/<attempt_id>/audits")
def audits(attempt_id):
    attempt, _ = attempt_access(attempt_id, account())
    entries = g.db.scalars(
        select(Audit)
        .where(Audit.attempt_id == attempt.id)
        .order_by(Audit.version.desc())
        .limit(100)
    )
    return [audit_view(entry, attempt.version) for entry in entries]


@routes.post("/attempts/<attempt_id>/audits")
def run_audit(attempt_id):
    actor = account()
    attempt, _ = attempt_access(attempt_id, actor, roles=EDIT | REVIEW, lock=True)
    require_version(attempt, parse(VersionPayload).version)
    entry = g.db.scalar(
        select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == attempt.version)
    )
    if entry:
        return audit_view(entry, attempt.version)
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    required, missing = _funder_requirement_status(attempt, grant)
    score = 0 if not required else round(100 * (len(required) - len(missing)) / len(required))
    entry = Audit(attempt_id=attempt.id, version=attempt.version, score=score, missing=missing)
    g.db.add(entry)
    g.db.flush()
    return audit_view(entry, attempt.version), 201


def task_auto_completion(attempt, grant):
    required, missing = _funder_requirement_status(attempt, grant)
    sections_pct = round(100 * (len(required) - len(missing)) / len(required)) if required else 0
    audit = g.db.scalar(
        select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == attempt.version)
    )
    audit_pct = 100 if audit and audit.score >= 85 else (audit.score if audit else 0)
    budget_health = _evaluate_budget_health(attempt)
    if not budget_health["hasBudget"]:
        budget_pct = 0 if budget_health["healthy"] else 50
    else:
        budget_pct = 100 if budget_health["healthy"] else 50
    return {
        "sections": sections_pct,
        "audit": audit_pct,
        "budget": budget_pct,
        "export": 100 if audit and audit.score >= 85 else 0,
        "submission": 100 if attempt.status in ({"ready"} | LOCKED_STATUSES) else 0,
    }


def build_workplan_tasks(attempt, grant):
    auto_pcts = task_auto_completion(attempt, grant)
    rows = g.db.execute(
        select(AttemptTask, Account.display_name)
        .join(Account, Account.id == AttemptTask.updated_by)
        .where(AttemptTask.attempt_id == attempt.id)
    ).all()
    saved = {task.task_key: (task, actor_name) for task, actor_name in rows}
    items = []
    for key, title, target_tab in WORKPLAN_TASKS:
        entry = saved.get(key)
        task, actor_name = entry if entry else (None, None)
        items.append(
            {
                "key": key,
                "title": title,
                "targetTab": target_tab,
                "autoCompletionPct": auto_pcts[key],
                "status": task.status if task else "open",
                "updatedBy": actor_name,
                "updatedByRole": task.updated_by_role if task else None,
                "updatedAt": task.updated_at.isoformat() if task else None,
            }
        )
    return items


@routes.get("/attempts/<attempt_id>/tasks")
def list_tasks(attempt_id):
    attempt, _ = attempt_access(attempt_id, account())
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    return build_workplan_tasks(attempt, grant)


@routes.post("/attempts/<attempt_id>/tasks/<task_key>")
def update_task(attempt_id, task_key):
    if task_key not in WORKPLAN_MAP:
        abort(404, "This workplan item is unavailable.")
    actor = account()
    attempt, role = attempt_access(attempt_id, actor, lock=True)
    if attempt.status in LOCKED_STATUSES:
        abort(409, "Submitted applications have locked workplan tasks.")
    payload = parse(TaskUpdate)
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    if payload.status == "verified":
        if role not in (EDIT | REVIEW):
            abort(403, "Your project role cannot verify workplan tasks.")
        if task_auto_completion(attempt, grant)[task_key] != 100:
            abort(422, "Complete this item to 100% before verifying it.")
    elif payload.status == "open":
        if role not in (EDIT | REVIEW):
            abort(403, "Your project role cannot reopen workplan tasks.")
    else:
        if role not in REVIEW:
            abort(403, "Only project owners and reviewers can manually mark workplan tasks done.")
    now = datetime.now(UTC)
    g.db.execute(
        insert(AttemptTask)
        .values(
            attempt_id=attempt.id,
            task_key=task_key,
            status=payload.status,
            updated_by=actor.id,
            updated_by_role=role,
            updated_at=now,
        )
        .on_conflict_do_update(
            index_elements=[AttemptTask.attempt_id, AttemptTask.task_key],
            set_={
                "status": payload.status,
                "updated_by": actor.id,
                "updated_by_role": role,
                "updated_at": now,
            },
        )
    )
    g.db.flush()
    return build_workplan_tasks(attempt, grant)


@routes.post("/attempts/<attempt_id>/status")
def update_status(attempt_id):
    actor = account()
    payload = parse(WorkTransition)
    if payload.status in {"awarded", "declined"} and not actor.staff:
        abort(403, "This action requires a staff account.")
    attempt, role = attempt_access(attempt_id, actor, lock=True)
    require_version(attempt, payload.version)
    grant = g.db.get(Opportunity, attempt.grant_id) if attempt.grant_id else None
    old, new = attempt.status, payload.status
    permitted = {
        ("drafting", "review"): EDIT,
        ("drafting", "ready"): REVIEW,
        ("review", "ready"): REVIEW,
        ("review", "drafting"): EDIT | REVIEW,
        ("ready", "drafting"): EDIT | REVIEW,
        ("ready", "submitted"): {"owner"},
        ("submitted", "awarded"): REVIEW,
        ("submitted", "declined"): REVIEW,
    }.get((old, new), set())
    if not permitted:
        abort(409, "This application cannot move to that status.")
    if role not in permitted:
        abort(403, "Your project role cannot change this status.")
    if new == "ready":
        if attempt_view(attempt, grant, role)["completionPct"] != 100:
            abort(422, "Write all required sections before marking this attempt ready.")
        current_audit = g.db.scalar(
            select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == attempt.version)
        )
        if not current_audit or current_audit.score < 85:
            abort(422, "Run an audit on the current revision (score 85%+) before marking ready.")
        budget_health = _evaluate_budget_health(attempt)
        if not budget_health["healthy"]:
            abort(422, budget_health["issue"] or "Resolve budget issues before marking ready.")
    if new in {"submitted", "awarded", "declined"}:
        if not payload.reference:
            abort(422, "Record the official funder reference for this update.")
        if new == "submitted":
            attempt.receipt = payload.reference
        else:
            attempt.decision_reference = payload.reference
        members = g.db.scalars(
            select(Membership.account_id).where(Membership.project_id == attempt.project_id)
        ).all()
        for recipient in members:
            g.db.add(Notice(account_id=recipient, message=f"An application was recorded as {new}."))
    prev_version = attempt.version
    prev_audit = g.db.scalar(
        select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == prev_version)
    )
    attempt.status = new
    attempt.version += 1
    write_revision(attempt, actor, f"Moved status to {new}")
    if prev_audit is not None:
        g.db.add(
            Audit(
                attempt_id=attempt.id,
                version=attempt.version,
                score=prev_audit.score,
                missing=list(prev_audit.missing),
            )
        )
    return attempt_view(attempt, grant, role)


@routes.get("/dashboard/summary")
def dashboard():
    actor = account()
    discovery_count = g.db.scalar(
        select(func.count(VisitedGrant.grant_id)).where(
            VisitedGrant.account_id == actor.id, VisitedGrant.match_pct > 75
        )
    )
    saved_count = g.db.scalar(
        select(func.count(SavedGrant.grant_id)).where(SavedGrant.account_id == actor.id)
    )
    draft_count = g.db.scalar(
        select(func.count(Attempt.id))
        .join(Project, Project.id == Attempt.project_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(Membership.account_id == actor.id, Project.archived.is_(False))
    )
    audit_count = g.db.scalar(
        select(func.count(func.distinct(Attempt.id)))
        .join(Project, Project.id == Attempt.project_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .join(
            Audit,
            (Audit.attempt_id == Attempt.id) & (Audit.version == Attempt.version),
        )
        .where(Membership.account_id == actor.id, Project.archived.is_(False), Audit.score >= 85)
    )
    ready_count = g.db.scalar(
        select(func.count(Attempt.id))
        .join(Project, Project.id == Attempt.project_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(
            Membership.account_id == actor.id,
            Project.archived.is_(False),
            Attempt.status.in_(("ready", "submitted", "awarded", "declined")),
        )
    )
    awarded_count = g.db.scalar(
        select(func.count(Attempt.id))
        .join(Project, Project.id == Attempt.project_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(
            Membership.account_id == actor.id,
            Project.archived.is_(False),
            Attempt.status == "awarded",
        )
    )

    active_row = g.db.execute(
        select(Attempt, Opportunity, Membership.role)
        .outerjoin(Opportunity, Opportunity.id == Attempt.grant_id)
        .join(Project, Project.id == Attempt.project_id)
        .join(Membership, Membership.project_id == Attempt.project_id)
        .where(
            Membership.account_id == actor.id,
            Project.archived.is_(False),
            Attempt.status.in_(WORKING),
        )
        .order_by(Attempt.updated_at.desc(), Attempt.id)
        .limit(1)
    ).one_or_none()
    active = attempt_view(*active_row) if active_row else None

    active_projects = g.db.scalars(
        select(Project)
        .join(Membership, Membership.project_id == Project.id)
        .where(Membership.account_id == actor.id, Project.archived.is_(False))
    ).all()

    def _project_pct(proj):
        dossier = proj.dossier or {}
        if any(
            bool(str(dossier.get(k, "")).strip())
            for k in ("mission", "problem", "solution", "beneficiaries", "budget", "teamLead")
        ):
            eff_region = str(dossier.get("region") or proj.region or "").strip()
            eff_entity = str(dossier.get("entityType") or proj.legal_entity or "").strip()
            checks = [
                bool(proj.name.strip()),
                bool(eff_region),
                bool(eff_entity),
                *(
                    bool(str(dossier.get(k, "")).strip())
                    for k in (
                        "mission",
                        "problem",
                        "solution",
                        "beneficiaries",
                        "budget",
                        "teamLead",
                    )
                ),
            ]
            return round(100 * sum(checks) / len(checks))
        return 25 * sum(
            bool(val.strip())
            for val in (proj.name, proj.description, proj.region, proj.legal_entity)
        )

    profile_completion_pct = max((_project_pct(proj) for proj in active_projects), default=0)

    return {
        "greetingName": actor.display_name,
        "pipeline": [
            {"label": "Discovery", "count": int(discovery_count or 0)},
            {"label": "Saved", "count": int(saved_count or 0)},
            {"label": "Draft", "count": int(draft_count or 0)},
            {"label": "Audit", "count": int(audit_count or 0)},
            {"label": "Ready", "count": int(ready_count or 0)},
            {"label": "Awarded", "count": int(awarded_count or 0)},
        ],
        "profileCompletionPct": profile_completion_pct,
        "activeDraft": (
            {
                "grantId": active["grantId"],
                "attemptId": active["id"],
                "title": active["title"],
                "grantTitle": active["grantTitle"],
                "completionPct": active["completionPct"],
            }
            if active
            else None
        ),
    }
