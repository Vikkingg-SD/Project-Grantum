import json
from datetime import UTC, datetime
from hashlib import sha256
from typing import get_args

from firebase_admin import auth as firebase_auth
from firebase_admin import exceptions as firebase_exceptions
from flask import Blueprint, abort, current_app, g, request
from sqlalchemy import delete, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert

from .analytics import discard_pending
from .contracts import (
    AccountSettings,
    GrantVisitPayload,
    MemberPayload,
    OnboardingPayload,
    ProjectAuditPayload,
    ProjectCreate,
    ProjectRole,
    ProjectUpdate,
    StarterProject,
    VersionPayload,
)
from .matching import evaluate_grant_project_match
from .models import (
    Account,
    AnalyticsEvent,
    Attempt,
    AttemptTask,
    Audit,
    Bounty,
    Document,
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
    encode_cursor,
    identifier,
    optional_account,
    paginated_response,
    pagination_args,
    parse,
    project_access,
    require_version,
)

routes = Blueprint("projects", __name__)


def account_view(actor):
    return {
        "id": actor.id,
        "displayName": actor.display_name,
        "staff": actor.staff,
        "isOnboarded": actor.onboarded,
        "profileCompleted": actor.onboarded or actor.profile_completed,
        "status": "active",
        "analyticsOptIn": actor.analytics_opt_in,
        "analyticsAvailable": current_app.config["POSTHOG_ENABLED"],
        "digestEnabled": bool(actor.digest_enabled),
        "preferences": actor.preferences or {},
    }


@routes.post("/auth/session")
def start_session():
    return account_view(account(create=True))


@routes.get("/auth/me")
def me():
    return account_view(account())


@routes.patch("/auth/me")
def save_settings():
    actor = account(lock=True)
    payload = parse(AccountSettings)
    actor.display_name = payload.displayName
    actor.profile_completed = True
    if payload.analyticsOptIn is not None:
        if payload.analyticsOptIn and not current_app.config["POSTHOG_ENABLED"]:
            abort(409, "Usage analytics is unavailable.")
        actor.analytics_opt_in = payload.analyticsOptIn
        if not payload.analyticsOptIn:
            discard_pending(g.db, actor.id)
    if payload.digestEnabled is not None:
        actor.digest_enabled = payload.digestEnabled
    if payload.preferences is not None:
        merged_prefs = dict(actor.preferences or {})
        for key, value in payload.preferences.model_dump(exclude_unset=True).items():
            if value is None:
                merged_prefs.pop(key, None)
            else:
                merged_prefs[key] = value
        actor.preferences = merged_prefs
    return account_view(actor)


@routes.get("/auth/me/export")
def export_account_data():
    actor = account()
    memberships = g.db.execute(
        select(Membership, Project)
        .join(Project, Project.id == Membership.project_id)
        .where(Membership.account_id == actor.id)
        .order_by(Project.name, Project.id)
    ).all()
    project_ids = [proj.id for _, proj in memberships]
    attempts_rows = (
        g.db.scalars(
            select(Attempt)
            .where(Attempt.project_id.in_(project_ids))
            .order_by(Attempt.updated_at.desc(), Attempt.id)
        ).all()
        if project_ids
        else []
    )
    bounties_rows = g.db.scalars(
        select(Bounty).where(Bounty.account_id == actor.id).order_by(Bounty.id)
    ).all()
    saved_ids = g.db.scalars(
        select(SavedGrant.grant_id)
        .where(SavedGrant.account_id == actor.id)
        .order_by(SavedGrant.created_at.desc())
    ).all()
    visited_rows = g.db.scalars(
        select(VisitedGrant)
        .where(VisitedGrant.account_id == actor.id)
        .order_by(VisitedGrant.visited_at.desc())
    ).all()
    notices_rows = g.db.scalars(
        select(Notice)
        .where(Notice.account_id == actor.id)
        .order_by(Notice.created_at.desc(), Notice.id)
    ).all()
    return {
        "exportedAt": datetime.now(UTC).isoformat(),
        "account": account_view(actor),
        "projects": [project_view(proj, mem.role, mem.project_role) for mem, proj in memberships],
        "attempts": [
            {
                "id": item.id,
                "projectId": item.project_id,
                "grantId": item.grant_id,
                "title": item.title,
                "status": item.status,
                "version": item.version,
                "updatedAt": item.updated_at.isoformat(),
            }
            for item in attempts_rows
        ],
        "bounties": [
            {
                "id": row.id,
                "title": row.title,
                "url": row.url,
                "region": row.region,
                "prizePool": row.prize_pool,
                "mission": row.mission,
                "note": row.note,
                "status": row.status,
            }
            for row in bounties_rows
        ],
        "savedGrantIds": saved_ids,
        "visitedGrants": [
            {
                "grantId": row.grant_id,
                "matchPct": row.match_pct,
                "visitedAt": row.visited_at.isoformat(),
            }
            for row in visited_rows
        ],
        "notifications": [
            {
                "id": row.id,
                "message": row.message,
                "read": row.read,
                "createdAt": row.created_at.isoformat(),
            }
            for row in notices_rows
        ],
    }


@routes.delete("/auth/me")
def delete_account():
    actor = account(lock=True)
    auth_age = datetime.now(UTC).timestamp() - g.grantum_identity.authenticated_at
    if not 0 <= auth_age <= 300:
        abort(403, "Sign out and sign in again before deleting your account.")
    actor_subject = actor.subject
    memberships = g.db.execute(
        select(Membership, Project)
        .join(Project, Project.id == Membership.project_id)
        .where(Membership.account_id == actor.id)
        .order_by(Project.id)
        .with_for_update()
    ).all()

    role_rank = {"editor": 0, "reviewer": 1, "viewer": 2, "owner": 3}
    solo_project_ids: list[str] = []
    shared_project_ids: list[str] = []

    for mem, proj in memberships:
        others = g.db.scalars(
            select(Membership)
            .where(Membership.project_id == proj.id, Membership.account_id != actor.id)
            .with_for_update()
        ).all()
        if not others:
            solo_project_ids.append(proj.id)
        else:
            shared_project_ids.append(proj.id)
            if mem.role == "owner" and not any(other.role == "owner" for other in others):
                successor = min(
                    others, key=lambda row: (role_rank.get(row.role, 9), row.account_id)
                )
                successor.role = "owner"
            g.db.delete(mem)

    if shared_project_ids:
        g.db.execute(
            update(Project)
            .where(Project.id.in_(shared_project_ids), Project.creation_account_id == actor.id)
            .values(creation_account_id=None)
        )
        g.db.execute(
            update(ProjectRevision)
            .where(
                ProjectRevision.project_id.in_(shared_project_ids),
                ProjectRevision.actor_id == actor.id,
            )
            .values(actor_id=None)
        )
        for pid in shared_project_ids:
            project_attempts = g.db.scalars(
                select(Attempt.id).where(Attempt.project_id == pid)
            ).all()
            if not project_attempts:
                continue
            g.db.execute(
                delete(AttemptTask).where(
                    AttemptTask.attempt_id.in_(project_attempts),
                    AttemptTask.updated_by == actor.id,
                )
            )
            survivor = g.db.scalar(
                select(Membership.account_id)
                .where(Membership.project_id == pid, Membership.account_id != actor.id)
                .order_by(Membership.account_id)
                .limit(1)
            )
            if survivor:
                g.db.execute(
                    update(Revision)
                    .where(Revision.attempt_id.in_(project_attempts), Revision.actor_id == actor.id)
                    .values(actor_id=survivor)
                )

    if solo_project_ids:
        solo_attempt_ids = g.db.scalars(
            select(Attempt.id).where(Attempt.project_id.in_(solo_project_ids))
        ).all()
        if solo_attempt_ids:
            g.db.execute(delete(AttemptTask).where(AttemptTask.attempt_id.in_(solo_attempt_ids)))
            g.db.execute(delete(Audit).where(Audit.attempt_id.in_(solo_attempt_ids)))
            g.db.execute(delete(Revision).where(Revision.attempt_id.in_(solo_attempt_ids)))
            g.db.execute(delete(Attempt).where(Attempt.id.in_(solo_attempt_ids)))
        g.db.execute(delete(Document).where(Document.project_id.in_(solo_project_ids)))
        g.db.execute(
            delete(ProjectRevision).where(ProjectRevision.project_id.in_(solo_project_ids))
        )
        g.db.execute(delete(Membership).where(Membership.project_id.in_(solo_project_ids)))
        g.db.execute(delete(Project).where(Project.id.in_(solo_project_ids)))

    g.db.execute(
        update(Project)
        .where(Project.creation_account_id == actor.id)
        .values(creation_account_id=None)
    )
    g.db.execute(
        update(ProjectRevision).where(ProjectRevision.actor_id == actor.id).values(actor_id=None)
    )
    g.db.execute(delete(AttemptTask).where(AttemptTask.updated_by == actor.id))
    remaining_revisions = g.db.execute(
        select(Revision.attempt_id, Attempt.project_id)
        .join(Attempt, Attempt.id == Revision.attempt_id)
        .where(Revision.actor_id == actor.id)
        .distinct()
    ).all()
    for att_id, pid in remaining_revisions:
        fallback_owner = g.db.scalar(
            select(Membership.account_id)
            .where(Membership.project_id == pid, Membership.account_id != actor.id)
            .limit(1)
        )
        if fallback_owner:
            g.db.execute(
                update(Revision)
                .where(Revision.attempt_id == att_id, Revision.actor_id == actor.id)
                .values(actor_id=fallback_owner)
            )
        else:
            g.db.execute(
                delete(Revision).where(Revision.attempt_id == att_id, Revision.actor_id == actor.id)
            )
    g.db.execute(update(Bounty).where(Bounty.reviewed_by == actor.id).values(reviewed_by=None))
    g.db.execute(delete(Bounty).where(Bounty.account_id == actor.id))
    g.db.execute(delete(SavedGrant).where(SavedGrant.account_id == actor.id))
    g.db.execute(delete(VisitedGrant).where(VisitedGrant.account_id == actor.id))
    g.db.execute(delete(AnalyticsEvent).where(AnalyticsEvent.account_id == actor.id))
    g.db.execute(delete(Notice).where(Notice.account_id == actor.id))
    g.db.delete(actor)
    g.db.flush()

    firebase_status = "skipped"
    firebase_app = current_app.extensions["grantum_firebase_app"]
    try:
        if firebase_app is not None:
            firebase_auth.delete_user(actor_subject, app=firebase_app)
            firebase_status = "deleted"
    except firebase_auth.UserNotFoundError:
        firebase_status = "not-found"
    except firebase_exceptions.FirebaseError:
        abort(503, "The identity service could not finish deletion. Try again.")

    return {
        "deleted": True,
        "deletedSoloProjects": len(solo_project_ids),
        "reassignedSharedProjects": len(shared_project_ids),
        "firebaseStatus": firebase_status,
    }


@routes.get("/auth/onboarding/presets")
def onboarding_presets():
    return {
        "projectTypes": get_args(StarterProject.model_fields["projectType"].annotation),
        "projectRoles": get_args(ProjectRole),
    }


@routes.post("/auth/onboarding")
def finish_onboarding():
    actor = account(lock=True)
    if actor.onboarded:
        return account_view(actor)
    payload = parse(OnboardingPayload)
    if payload.displayName is not None:
        actor.display_name = payload.displayName
        actor.profile_completed = True
    if not actor.profile_completed:
        abort(422, "Complete your personal profile before creating a project.")
    starter = Project(name=payload.project.name, project_type=payload.project.projectType)
    g.db.add(starter)
    g.db.flush()
    initialize_project(starter, actor, payload.project.projectRole)
    actor.onboarded = True
    return account_view(actor)


def resolve_match_project(actor, project_id_raw):
    if not actor or not project_id_raw:
        return None
    project, _ = project_access(project_id_raw, actor)
    return project


def grant_view(grant, *, detail=False, saved=False, project=None):
    comparison = evaluate_grant_project_match(grant, project)
    result = {
        "id": grant.id,
        "title": grant.title,
        "funder": grant.funder,
        "deadline": grant.deadline,
        "amount": grant.amount,
        "region": grant.region,
        "summary": grant.summary,
        "matchPct": comparison["score"],
        "profileComplete": comparison["profileComplete"],
        "category": grant.category,
        "stage": grant.stage or "",
        "participation": grant.participation or "",
        "teamSize": grant.team_size or "",
        "saved": bool(saved),
    }
    if detail:
        result["requirements"] = grant.requirements
        result["eligibilityCriteria"] = grant.eligibility_criteria or []
        result["comparison"] = comparison
    return result


@routes.get("/grants")
def grants():
    limit, cursor = pagination_args(default_limit=100, max_limit=100)
    query = select(Opportunity)
    term = request.args.get("q", "").strip()[:120]
    if term:
        query = query.where(
            or_(
                Opportunity.title.icontains(term, autoescape=True),
                Opportunity.summary.icontains(term, autoescape=True),
                Opportunity.funder.icontains(term, autoescape=True),
                Opportunity.region.icontains(term, autoescape=True),
                Opportunity.category.icontains(term, autoescape=True),
                Opportunity.stage.icontains(term, autoescape=True),
                Opportunity.participation.icontains(term, autoescape=True),
                Opportunity.team_size.icontains(term, autoescape=True),
            )
        )
    region_values = [v.strip()[:120] for v in request.args.getlist("region")[:10] if v.strip()]
    if region_values:
        query = query.where(
            or_(*(Opportunity.region.icontains(val, autoescape=True) for val in region_values))
        )
    for param, col_name in (
        ("category", "category"),
        ("stage", "stage"),
        ("teamSize", "team_size"),
    ):
        values = [v.strip()[:120] for v in request.args.getlist(param)[:10] if v.strip()]
        if values:
            query = query.where(getattr(Opportunity, col_name).in_(values))
    participation_values = [
        v.strip()[:120] for v in request.args.getlist("participation")[:10] if v.strip()
    ]
    if participation_values:
        expanded_participation = set(participation_values)
        if any(v in {"Solo", "Consortium"} for v in participation_values):
            expanded_participation.add("Either")
        query = query.where(Opportunity.participation.in_(list(expanded_participation)))
    saved_filter = request.args.get("saved", "").strip().lower() in {"1", "true", "yes"}
    if saved_filter:
        actor = account()
        query = query.join(
            SavedGrant,
            (SavedGrant.grant_id == Opportunity.id) & (SavedGrant.account_id == actor.id),
        )
        saved_ids = set()
    else:
        actor = optional_account()
        saved_ids = (
            set(g.db.scalars(select(SavedGrant.grant_id).where(SavedGrant.account_id == actor.id)))
            if actor
            else set()
        )
    match_project = resolve_match_project(actor, request.args.get("projectId", "").strip() or None)
    if cursor is not None:
        if len(cursor) != 2 or not all(isinstance(part, str) for part in cursor):
            abort(422, "Invalid pagination cursor.")
        query = query.where(tuple_(Opportunity.title, Opportunity.id) > (cursor[0], cursor[1]))
    rows = g.db.scalars(query.order_by(Opportunity.title, Opportunity.id).limit(limit + 1)).all()
    payload = [
        grant_view(
            row,
            saved=True if saved_filter else row.id in saved_ids,
            project=match_project,
        )
        for row in rows
    ]
    return paginated_response(
        payload,
        limit,
        lambda item: encode_cursor(item["title"], item["id"]),
    )


@routes.get("/grants/<grant_id>")
def grant(grant_id):
    record = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record:
        abort(404, "This opportunity is unavailable.")
    actor = optional_account()
    is_saved = bool(actor and g.db.get(SavedGrant, (actor.id, record.id)) is not None)
    match_project = resolve_match_project(actor, request.args.get("projectId", "").strip() or None)
    return grant_view(record, detail=True, saved=is_saved, project=match_project)


@routes.post("/grants/<grant_id>/save")
def save_grant(grant_id):
    actor = account()
    record = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record:
        abort(404, "This opportunity is unavailable.")
    g.db.execute(
        insert(SavedGrant)
        .values(account_id=actor.id, grant_id=record.id)
        .on_conflict_do_nothing(index_elements=[SavedGrant.account_id, SavedGrant.grant_id])
    )
    return {"grantId": record.id, "saved": True}


@routes.delete("/grants/<grant_id>/save")
def unsave_grant(grant_id):
    actor = account()
    record = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record:
        abort(404, "This opportunity is unavailable.")
    existing = g.db.get(SavedGrant, (actor.id, record.id))
    if existing:
        g.db.delete(existing)
    return {"grantId": record.id, "saved": False}


@routes.post("/grants/<grant_id>/visit")
def visit_grant(grant_id):
    actor = account()
    record = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record:
        abort(404, "This opportunity is unavailable.")
    raw = request.get_data(as_text=True).strip()
    payload = parse(GrantVisitPayload) if raw else GrantVisitPayload()
    stored_match = g.db.scalar(
        insert(VisitedGrant)
        .values(account_id=actor.id, grant_id=record.id, match_pct=payload.matchPct)
        .on_conflict_do_update(
            index_elements=[VisitedGrant.account_id, VisitedGrant.grant_id],
            set_={
                "visited_at": func.now(),
                "match_pct": func.greatest(VisitedGrant.match_pct, payload.matchPct),
            },
        )
        .returning(VisitedGrant.match_pct)
    )
    return {"grantId": record.id, "visited": True, "matchPct": stored_match}


def _merge_dossier_fields(payload, existing_dossier=None):
    dossier = dict(existing_dossier or {})
    if payload.dossier is not None:
        dossier = payload.dossier.model_dump()
        summary_parts = [
            dossier.get(k, "").strip()
            for k in ("mission", "problem", "solution", "beneficiaries", "budget", "teamLead")
            if dossier.get(k, "").strip()
        ]
        description = payload.description or "\n\n".join(summary_parts)
        region = dossier.get("region", "").strip() or payload.region
        legal_entity = dossier.get("entityType", "").strip() or payload.legalEntity
        return dossier, description[:8000], region[:500], legal_entity[:120]
    return dossier, payload.description, payload.region, payload.legalEntity


def project_snapshot(project):
    return {
        "name": project.name,
        "description": project.description,
        "region": project.region,
        "legalEntity": project.legal_entity,
        "projectType": project.project_type,
        "dossier": project.dossier or {},
        "archived": project.archived,
        "archivedAt": project.archived_at.isoformat() if project.archived_at else None,
        "profileAudit": project.profile_audit,
    }


def write_project_revision(project, actor, summary=""):
    g.db.add(
        ProjectRevision(
            project_id=project.id,
            version=project.version,
            actor_id=actor.id,
            summary=summary.strip()[:240],
            snapshot=project_snapshot(project),
        )
    )


def initialize_project(project, actor, project_role=None):
    g.db.add(
        Membership(
            project_id=project.id, account_id=actor.id, role="owner", project_role=project_role
        )
    )
    write_project_revision(project, actor, "Initial profile")


def is_project_profile_complete(project):
    dossier = project.dossier or {}
    if any(
        bool(str(dossier.get(k, "")).strip())
        for k in ("mission", "problem", "solution", "beneficiaries", "budget", "teamLead")
    ):
        eff_region = str(dossier.get("region") or project.region or "").strip()
        eff_entity = str(dossier.get("entityType") or project.legal_entity or "").strip()
        return bool(
            project.name.strip()
            and eff_region
            and eff_entity
            and all(
                bool(str(dossier.get(k, "")).strip())
                for k in ("mission", "problem", "solution", "beneficiaries", "budget", "teamLead")
            )
        )
    return bool(
        project.name.strip()
        and project.description.strip()
        and project.region.strip()
        and project.legal_entity.strip()
    )


def project_view(project, role, project_role=None):
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "region": project.region,
        "legalEntity": project.legal_entity,
        "projectType": project.project_type,
        "dossier": project.dossier or {},
        "projectRole": project_role,
        "profileComplete": is_project_profile_complete(project),
        "profileAudit": project.profile_audit,
        "archived": project.archived,
        "archivedAt": project.archived_at.isoformat() if project.archived_at else None,
        "version": project.version,
        "role": role,
    }


@routes.get("/projects")
def projects():
    actor = account()
    query = (
        select(Project, Membership.role, Membership.project_role)
        .join(Membership)
        .where(Membership.account_id == actor.id)
        .order_by(Project.name, Project.id)
        .limit(200)
    )
    return [project_view(project, role, title) for project, role, title in g.db.execute(query)]


@routes.post("/projects")
def create_project():
    actor = account()
    payload = parse(ProjectCreate)
    key = str(payload.requestKey)
    values = payload.model_dump(exclude={"requestKey"})
    checksum = sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()
    dossier, description, region, legal_entity = _merge_dossier_fields(payload)
    project_id = g.db.scalar(
        insert(Project)
        .values(
            id=new_id(),
            name=payload.name,
            description=description,
            region=region,
            legal_entity=legal_entity,
            project_type=payload.projectType,
            dossier=dossier,
            creation_account_id=actor.id,
            creation_request_key=key,
            creation_hash=checksum,
        )
        .on_conflict_do_nothing(constraint="uq_project_request")
        .returning(Project.id)
    )
    if project_id:
        created = g.db.get(Project, project_id)
        initialize_project(created, actor)
        return project_view(created, "owner"), 201
    project = g.db.scalar(
        select(Project).where(
            Project.creation_account_id == actor.id, Project.creation_request_key == key
        )
    )
    if project.creation_hash != checksum:
        abort(409, "This request already created a project with different details.")
    return project_view(project, "owner")


@routes.patch("/projects/<project_id>")
def save_project(project_id):
    actor = account()
    payload = parse(ProjectUpdate)
    project, role = project_access(
        project_id, actor, roles={"owner", "editor"}, lock=True, allow_archived=True
    )
    require_version(project, payload.version)
    if (project.archived or payload.archived) and role != "owner":
        abort(403, "Only a project owner can archive or restore it.")
    dossier, description, region, legal_entity = _merge_dossier_fields(payload, project.dossier)
    values = {
        "name": payload.name,
        "description": description,
        "region": region,
        "legal_entity": legal_entity,
        "project_type": (
            payload.projectType if payload.projectType is not None else project.project_type
        ),
        "dossier": dossier,
        "archived": payload.archived,
    }
    if any(getattr(project, key) != value for key, value in values.items()):
        profile_changed = any(
            getattr(project, key) != value
            for key, value in values.items()
            if key in {"name", "description", "region", "legal_entity", "project_type", "dossier"}
        )
        for key, value in values.items():
            setattr(project, key, value)
        project.archived_at = datetime.now(UTC) if payload.archived else None
        if profile_changed:
            project.profile_audit = None
        project.version += 1
        write_project_revision(project, actor, payload.changeSummary)
    membership = g.db.get(Membership, (project.id, actor.id))
    return project_view(project, role, membership.project_role)


@routes.post("/projects/<project_id>/audit")
def save_project_profile_audit(project_id):
    actor = account()
    payload = parse(ProjectAuditPayload)
    project, role = project_access(
        project_id, actor, roles={"owner", "editor", "reviewer"}, lock=True
    )
    require_version(project, payload.version)
    project.profile_audit = payload.model_dump(exclude={"version"})
    membership = g.db.get(Membership, (project.id, actor.id))
    return project_view(project, role, membership.project_role)


@routes.get("/projects/<project_id>/revisions")
def project_revisions(project_id):
    project, _ = project_access(project_id, account())
    entries = g.db.scalars(
        select(ProjectRevision)
        .where(ProjectRevision.project_id == project.id)
        .order_by(ProjectRevision.version.desc())
        .limit(100)
    )
    return [
        {
            "version": entry.version,
            "actorId": entry.actor_id,
            "summary": entry.summary,
            "name": entry.snapshot["name"],
            "region": entry.snapshot["region"],
            "legalEntity": entry.snapshot["legalEntity"],
            "projectType": entry.snapshot.get("projectType"),
            "dossier": entry.snapshot.get("dossier", {}),
            "archived": entry.snapshot["archived"],
            "snapshot": entry.snapshot,
            "createdAt": entry.created_at.isoformat(),
        }
        for entry in entries
    ]


@routes.post("/projects/<project_id>/revisions/<int:version>/restore")
def restore_project_revision(project_id, version):
    actor = account()
    project, role = project_access(project_id, actor, roles={"owner", "editor"}, lock=True)
    require_version(project, parse(VersionPayload).version)
    if not 1 <= version <= project.version:
        abort(404, "This profile revision is unavailable.")
    entry = g.db.get(ProjectRevision, (project.id, version))
    if not entry:
        abort(404, "This profile revision is unavailable.")
    project.name = entry.snapshot["name"]
    project.description = entry.snapshot["description"]
    project.region = entry.snapshot["region"]
    project.legal_entity = entry.snapshot["legalEntity"]
    project.project_type = entry.snapshot.get("projectType", project.project_type)
    project.dossier = entry.snapshot.get("dossier", {})
    project.profile_audit = None
    project.version += 1
    write_project_revision(project, actor, f"Restored revision #{version}")
    membership = g.db.get(Membership, (project.id, actor.id))
    return project_view(project, role, membership.project_role)


@routes.get("/projects/<project_id>/members")
def members(project_id):
    project, _ = project_access(project_id, account())
    query = (
        select(Account.id, Account.display_name, Membership.role, Membership.project_role)
        .join(Membership)
        .where(Membership.project_id == project.id)
        .order_by(Account.display_name)
        .limit(200)
    )
    return [
        {"id": uid, "displayName": name, "role": role, "projectRole": p_role}
        for uid, name, role, p_role in g.db.execute(query)
    ]


@routes.post("/projects/<project_id>/members")
def add_member(project_id):
    actor = account()
    project, _ = project_access(project_id, actor, roles={"owner"}, lock=True)
    payload = parse(MemberPayload)
    member = g.db.get(Account, str(payload.accountId))
    if not member or member.suspended:
        abort(404, "This account is unavailable.")
    existing = g.db.get(Membership, (project.id, member.id))
    if existing and existing.role == "owner":
        abort(409, "Project ownership cannot be changed here.")
    g.db.execute(
        insert(Membership)
        .values(project_id=project.id, account_id=member.id, role=payload.role)
        .on_conflict_do_update(
            index_elements=[Membership.project_id, Membership.account_id],
            set_={"role": payload.role},
        )
    )
    return {"id": member.id, "displayName": member.display_name, "role": payload.role}


@routes.delete("/projects/<project_id>/members/<account_id>")
def remove_member(project_id, account_id):
    project, _ = project_access(project_id, account(), roles={"owner"}, lock=True)
    member = g.db.get(Membership, (project.id, identifier(account_id)))
    if not member:
        abort(404, "This membership is unavailable.")
    if member.role == "owner":
        abort(409, "Project ownership cannot be changed here.")
    g.db.delete(member)
    return "", 204
