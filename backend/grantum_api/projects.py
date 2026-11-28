import json
from hashlib import sha256
from typing import get_args

from flask import Blueprint, abort, current_app, g, request
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert

from .analytics import discard_pending
from .contracts import (
    AccountSettings,
    GrantVisitPayload,
    MemberPayload,
    OnboardingPayload,
    ProjectCreate,
    ProjectRole,
    ProjectType,
    ProjectUpdate,
    VersionPayload,
)
from .models import (
    Account,
    Membership,
    Opportunity,
    Project,
    ProjectRevision,
    SavedGrant,
    VisitedGrant,
    new_id,
)
from .requests import (
    account,
    identifier,
    optional_account,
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
    }


@routes.post("/auth/session")
def start_session():
    return account_view(account(create=True))


@routes.get("/auth/me")
def me():
    return account_view(account())


@routes.patch("/auth/me")
def save_settings():
    actor = account()
    payload = parse(AccountSettings)
    actor.display_name = payload.displayName
    actor.profile_completed = True
    if payload.analyticsOptIn is not None:
        if payload.analyticsOptIn and not current_app.config["POSTHOG_ENABLED"]:
            abort(409, "Usage analytics is unavailable.")
        actor.analytics_opt_in = payload.analyticsOptIn
        if not payload.analyticsOptIn:
            discard_pending(g.db, actor.id)
    return account_view(actor)


@routes.get("/auth/onboarding/presets")
def onboarding_presets():
    return {"projectTypes": get_args(ProjectType), "projectRoles": get_args(ProjectRole)}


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


def grant_view(grant, *, detail=False, saved=False):
    result = {
        "id": grant.id,
        "title": grant.title,
        "funder": grant.funder,
        "deadline": grant.deadline,
        "amount": grant.amount,
        "region": grant.region,
        "summary": grant.summary,
        "matchPct": 0,
        "category": grant.category,
        "saved": bool(saved),
    }
    if detail:
        result["requirements"] = grant.requirements
    return result


@routes.get("/grants")
def grants():
    query = select(Opportunity)
    term = request.args.get("q", "").strip()[:120]
    if term:
        query = query.where(
            or_(
                Opportunity.title.icontains(term, autoescape=True),
                Opportunity.summary.icontains(term, autoescape=True),
                Opportunity.funder.icontains(term, autoescape=True),
            )
        )
    for field in ("region", "category"):
        values = request.args.getlist(field)[:10]
        if values:
            query = query.where(getattr(Opportunity, field).in_([value[:120] for value in values]))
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
    return [
        grant_view(row, saved=True if saved_filter else row.id in saved_ids)
        for row in g.db.scalars(query.order_by(Opportunity.title).limit(100))
    ]


@routes.get("/grants/<grant_id>")
def grant(grant_id):
    record = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record:
        abort(404, "This opportunity is unavailable.")
    actor = optional_account()
    is_saved = bool(actor and g.db.get(SavedGrant, (actor.id, record.id)) is not None)
    return grant_view(record, detail=True, saved=is_saved)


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


def project_snapshot(project):
    return {
        "name": project.name,
        "description": project.description,
        "region": project.region,
        "legalEntity": project.legal_entity,
        "projectType": project.project_type,
        "archived": project.archived,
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
        "projectRole": project_role,
        "profileComplete": is_project_profile_complete(project),
        "archived": project.archived,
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
    project_id = g.db.scalar(
        insert(Project)
        .values(
            id=new_id(),
            name=payload.name,
            description=payload.description,
            region=payload.region,
            legal_entity=payload.legalEntity,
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
    values = {
        "name": payload.name,
        "description": payload.description,
        "region": payload.region,
        "legal_entity": payload.legalEntity,
        "archived": payload.archived,
    }
    if any(getattr(project, key) != value for key, value in values.items()):
        for key, value in values.items():
            setattr(project, key, value)
        project.version += 1
        write_project_revision(project, actor, payload.changeSummary)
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
            "summary": entry.summary,
            "name": entry.snapshot["name"],
            "region": entry.snapshot["region"],
            "legalEntity": entry.snapshot["legalEntity"],
            "archived": entry.snapshot["archived"],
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
    project.version += 1
    write_project_revision(project, actor, f"Restored revision #{version}")
    membership = g.db.get(Membership, (project.id, actor.id))
    return project_view(project, role, membership.project_role)


@routes.get("/projects/<project_id>/members")
def members(project_id):
    project, _ = project_access(project_id, account())
    query = (
        select(Account.id, Account.display_name, Membership.role)
        .join(Membership)
        .where(Membership.project_id == project.id)
        .order_by(Account.display_name)
        .limit(200)
    )
    return [
        {"id": uid, "displayName": name, "role": role} for uid, name, role in g.db.execute(query)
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
