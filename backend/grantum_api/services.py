import json
from base64 import b64encode
from datetime import UTC, datetime
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from docx import Document as WordDocument
from flask import Blueprint, abort, g
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert

from .analytics import record
from .attempts import EDIT
from .contracts import (
    BountyPayload,
    BountyResubmission,
    BountyReview,
    ExportPayload,
    LinkVerifyPayload,
    OpportunityPayload,
    OpportunityUpdatePayload,
    TextDocument,
)
from .link_verifier import classify_url_priority, verify_public_source_url
from .models import (
    Attempt,
    Audit,
    Bounty,
    Document,
    Notice,
    Opportunity,
    SavedGrant,
    VisitedGrant,
    new_id,
)
from .requests import (
    account,
    attempt_access,
    encode_cursor,
    identifier,
    paginated_response,
    pagination_args,
    parse,
    project_access,
    require_version,
    staff,
)

routes = Blueprint("services", __name__)


def _iso_utc(value):
    if value is None:
        return None
    aware = value if value.tzinfo else value.replace(tzinfo=UTC)
    return aware.astimezone(UTC).isoformat()


def bounty_view(record):
    return {
        "id": record.id,
        "title": record.title,
        "url": record.url,
        "region": record.region,
        "prizePool": record.prize_pool,
        "mission": record.mission,
        "note": record.note,
        "status": record.status,
        "reviewNote": record.review_note,
        "version": record.version,
        "linkConfirmed": bool(record.link_confirmed),
        "priorityTag": record.priority_tag or "#medium-priority",
        "createdAt": _iso_utc(record.created_at),
        "submittedAt": _iso_utc(record.submitted_at),
    }


def bounty_details_hash(title, url, note, region="", prize_pool="", mission=""):
    return sha256(
        json.dumps([title, url, note, region, prize_pool, mission]).encode("utf-8")
    ).hexdigest()


@routes.post("/bounties/verify-link")
def verify_bounty_link():
    account()
    payload = parse(LinkVerifyPayload)
    return verify_public_source_url(payload.url)


@routes.get("/bounties")
def bounties():
    actor = account()
    limit, cursor = pagination_args(default_limit=100, max_limit=100)
    query = select(Bounty).where(Bounty.account_id == actor.id)
    if cursor is not None:
        if len(cursor) != 1 or not isinstance(cursor[0], str):
            abort(422, "Invalid pagination cursor.")
        query = query.where(Bounty.id > cursor[0])
    rows = g.db.scalars(query.order_by(Bounty.id).limit(limit + 1)).all()
    payload = [bounty_view(record) for record in rows]
    return paginated_response(payload, limit, lambda item: encode_cursor(item["id"]))


@routes.post("/bounties")
def submit_bounty():
    actor = account()
    payload = parse(BountyPayload)
    key = str(payload.requestKey)
    fingerprint = bounty_details_hash(
        payload.title, payload.url, payload.note, payload.region, payload.prizePool, payload.mission
    )
    status = "draft" if payload.mode == "draft" else "pending"
    submitted_at = datetime.now(UTC) if status == "pending" else None
    inserted = g.db.scalar(
        insert(Bounty)
        .values(
            id=new_id(),
            account_id=actor.id,
            request_key=key,
            creation_hash=fingerprint,
            title=payload.title,
            url=payload.url,
            region=payload.region,
            prize_pool=payload.prizePool,
            mission=payload.mission,
            note=payload.note,
            status=status,
            link_confirmed=bool(payload.linkConfirmed),
            priority_tag=classify_url_priority(payload.url)[1],
            submitted_at=submitted_at,
        )
        .on_conflict_do_nothing(constraint="uq_bounty_request")
        .returning(Bounty.id)
    )
    record = g.db.scalar(
        select(Bounty).where(Bounty.account_id == actor.id, Bounty.request_key == key)
    )
    existing = record.creation_hash or bounty_details_hash(
        record.title, record.url, record.note, record.region, record.prize_pool, record.mission
    )
    if existing != fingerprint:
        abort(409, "This request was already used for another bounty.")
    return bounty_view(record), 201 if inserted else 200


@routes.patch("/bounties/<bounty_id>")
def resubmit_bounty(bounty_id):
    actor = account()
    payload = parse(BountyResubmission)
    record = g.db.scalar(
        select(Bounty)
        .where(Bounty.id == identifier(bounty_id), Bounty.account_id == actor.id)
        .with_for_update()
    )
    if not record:
        abort(404, "This bounty is unavailable.")
    details = (
        payload.title,
        payload.url,
        payload.note,
        payload.region,
        payload.prizePool,
        payload.mission,
    )
    replay_statuses = {"pending"} if payload.submit else {"draft", "changes_requested"}
    if (
        record.version == payload.version + 1
        and record.status in replay_statuses
        and (
            record.title,
            record.url,
            record.note,
            record.region,
            record.prize_pool,
            record.mission,
        )
        == details
    ):
        return bounty_view(record)
    require_version(record, payload.version)
    if record.status not in {"draft", "changes_requested"}:
        abort(409, "Only saved drafts or sources with requested changes can be updated.")
    if record.creation_hash is None:
        record.creation_hash = bounty_details_hash(
            record.title, record.url, record.note, record.region, record.prize_pool, record.mission
        )
    (
        record.title,
        record.url,
        record.note,
        record.region,
        record.prize_pool,
        record.mission,
    ) = details
    record.link_confirmed = bool(payload.linkConfirmed)
    record.priority_tag = classify_url_priority(payload.url)[1]
    if payload.submit:
        record.status = "pending"
        record.submitted_at = datetime.now(UTC)
    record.version += 1
    return bounty_view(record)


@routes.delete("/bounties/<bounty_id>")
def delete_bounty_draft(bounty_id):
    actor = account()
    record = g.db.scalar(
        select(Bounty)
        .where(Bounty.id == identifier(bounty_id), Bounty.account_id == actor.id)
        .with_for_update()
    )
    if not record:
        abort(404, "This bounty is unavailable.")
    if record.status != "draft":
        abort(409, "Only unsubmitted source drafts can be deleted.")
    g.db.delete(record)
    return "", 204


@routes.get("/staff/bounties")
def moderation_queue():
    staff()
    limit, cursor = pagination_args(default_limit=100, max_limit=100)
    query = select(Bounty).where(Bounty.status == "pending")
    if cursor is not None:
        if len(cursor) != 1 or not isinstance(cursor[0], str):
            abort(422, "Invalid pagination cursor.")
        query = query.where(Bounty.id > cursor[0])
    rows = g.db.scalars(query.order_by(Bounty.id).limit(limit + 1)).all()
    payload = [bounty_view(record) for record in rows]
    return paginated_response(payload, limit, lambda item: encode_cursor(item["id"]))


@routes.post("/staff/bounties/<bounty_id>/review")
def review_bounty(bounty_id):
    actor = staff()
    payload = parse(BountyReview)
    record = g.db.scalar(select(Bounty).where(Bounty.id == identifier(bounty_id)).with_for_update())
    if not record:
        abort(404, "This bounty is unavailable.")
    if record.account_id == actor.id:
        abort(403, "Staff cannot review their own submission.")
    require_version(record, payload.version)
    if record.status != "pending":
        abort(409, "This bounty has already been reviewed.")
    record.status, record.review_note, record.reviewed_by = payload.status, payload.note, actor.id
    record.version += 1
    g.db.add(Notice(account_id=record.account_id, message="Your source submission was reviewed."))
    return bounty_view(record)


@routes.get("/notifications")
def notices():
    actor = account()
    limit, cursor = pagination_args(default_limit=100, max_limit=100)
    query = select(Notice).where(Notice.account_id == actor.id)
    if cursor is not None:
        if len(cursor) != 2 or not all(isinstance(part, str) for part in cursor):
            abort(422, "Invalid pagination cursor.")
        try:
            cursor_dt = datetime.fromisoformat(cursor[0])
        except ValueError:
            abort(422, "Invalid pagination cursor.")
        query = query.where(tuple_(Notice.created_at, Notice.id) < (cursor_dt, cursor[1]))
    rows = g.db.scalars(
        query.order_by(Notice.created_at.desc(), Notice.id.desc()).limit(limit + 1)
    ).all()
    payload = [
        {
            "id": notice.id,
            "message": notice.message,
            "destination": notice.destination,
            "read": notice.read,
            "createdAt": notice.created_at.isoformat(),
        }
        for notice in rows
    ]
    return paginated_response(
        payload,
        limit,
        lambda item: encode_cursor(item["createdAt"], item["id"]),
    )


def _opportunity_view(grant):
    return {
        "id": grant.id,
        "title": grant.title,
        "funder": grant.funder,
        "deadline": grant.deadline,
        "amount": grant.amount,
        "region": grant.region,
        "summary": grant.summary,
        "category": grant.category,
        "stage": grant.stage or "",
        "participation": grant.participation or "",
        "teamSize": grant.team_size or "",
        "requirements": grant.requirements,
        "eligibilityCriteria": grant.eligibility_criteria or [],
    }


@routes.post("/staff/grants")
def create_staff_grant():
    staff()
    payload = parse(OpportunityPayload)
    if g.db.get(Opportunity, payload.id):
        abort(409, "An opportunity with this identifier already exists.")
    record_obj = Opportunity(
        id=payload.id,
        title=payload.title,
        funder=payload.funder,
        deadline=payload.deadline,
        amount=payload.amount,
        region=payload.region,
        category=payload.category,
        stage=payload.stage,
        participation=payload.participation,
        team_size=payload.teamSize,
        summary=payload.summary,
        requirements=list(payload.requirements),
        eligibility_criteria=list(payload.eligibilityCriteria),
    )
    g.db.add(record_obj)
    g.db.flush()
    return _opportunity_view(record_obj), 201


@routes.patch("/staff/grants/<grant_id>")
def update_staff_grant(grant_id):
    staff()
    record_obj = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record_obj:
        abort(404, "This opportunity is unavailable.")
    payload = parse(OpportunityUpdatePayload)
    if payload.id is not None and payload.id != record_obj.id:
        abort(422, "Opportunity ID cannot be changed.")
    record_obj.title = payload.title
    record_obj.funder = payload.funder
    record_obj.deadline = payload.deadline
    record_obj.amount = payload.amount
    record_obj.region = payload.region
    record_obj.category = payload.category
    record_obj.stage = payload.stage
    record_obj.participation = payload.participation
    record_obj.team_size = payload.teamSize
    record_obj.summary = payload.summary
    record_obj.requirements = list(payload.requirements)
    record_obj.eligibility_criteria = list(payload.eligibilityCriteria)
    return _opportunity_view(record_obj)


@routes.delete("/staff/grants/<grant_id>")
def delete_staff_grant(grant_id):
    staff()
    record_obj = g.db.get(Opportunity, grant_id) if len(grant_id) <= 64 else None
    if not record_obj:
        abort(404, "This opportunity is unavailable.")
    in_use = g.db.scalar(select(Attempt.id).where(Attempt.grant_id == record_obj.id).limit(1))
    if in_use:
        abort(409, "This opportunity is used by existing applications and cannot be deleted.")
    g.db.execute(delete(SavedGrant).where(SavedGrant.grant_id == record_obj.id))
    g.db.execute(delete(VisitedGrant).where(VisitedGrant.grant_id == record_obj.id))
    g.db.delete(record_obj)
    return "", 204


@routes.post("/notifications/<notice_id>/read")
def acknowledge(notice_id):
    actor = account()
    notice = g.db.get(Notice, identifier(notice_id))
    if not notice or notice.account_id != actor.id:
        abort(404, "This notification is unavailable.")
    notice.read = True
    return {"read": True}


def document_view(row):
    return {"id": row.id, "name": row.name, "checksum": row.checksum, "size": len(row.content)}


@routes.get("/projects/<project_id>/documents")
def documents(project_id):
    project, _ = project_access(project_id, account())
    query = (
        select(
            Document.id,
            Document.name,
            Document.checksum,
            func.octet_length(Document.content).label("size"),
        )
        .where(Document.project_id == project.id)
        .order_by(Document.name)
    )
    return [
        {"id": row.id, "name": row.name, "checksum": row.checksum, "size": int(row.size or 0)}
        for row in g.db.execute(query)
    ]


@routes.post("/projects/<project_id>/documents")
def upload(project_id):
    project, _ = project_access(project_id, account(), roles=EDIT, lock=True)
    payload = parse(TextDocument)
    content = payload.text.encode("utf-8")
    if len(content) > 100_000:
        abort(413, "Choose a text document below 100 KB.")
    checksum = sha256(content).hexdigest()
    query = select(Document).where(Document.project_id == project.id, Document.checksum == checksum)
    existing = g.db.scalar(query)
    if existing:
        return document_view(existing)
    count = g.db.scalar(select(func.count(Document.id)).where(Document.project_id == project.id))
    if count >= 30:
        abort(409, "This project has reached its 30-document limit.")
    row = Document(project_id=project.id, name=payload.name, checksum=checksum, content=content)
    g.db.add(row)
    g.db.flush()
    return document_view(row), 201


def document(project_id, document_id, *, editing=False):
    project, _ = project_access(
        project_id, account(), roles=EDIT if editing else None, lock=editing
    )
    row = g.db.get(Document, identifier(document_id))
    if not row or row.project_id != project.id:
        abort(404, "This document is unavailable.")
    return row


@routes.get("/projects/<project_id>/documents/<document_id>")
def get_document(project_id, document_id):
    row = document(project_id, document_id)
    return {**document_view(row), "text": row.content.decode("utf-8")}


@routes.delete("/projects/<project_id>/documents/<document_id>")
def delete_document(project_id, document_id):
    g.db.delete(document(project_id, document_id, editing=True))
    return "", 204


def clean_xml(value):
    return "".join(
        character
        for character in value
        if character in "\t\n\r"
        or 0x20 <= ord(character) <= 0xD7FF
        or 0xE000 <= ord(character) <= 0xFFFD
        or 0x10000 <= ord(character) <= 0x10FFFF
    )


@lru_cache(maxsize=1)
def _pdf_fonts():
    fonts_dir = Path(__file__).resolve().parent / "fonts"
    regular = fonts_dir / "Inter_400Regular.ttf"
    bold = fonts_dir / "Inter_700Bold.ttf"
    if regular.is_file() and bold.is_file():
        pdfmetrics.registerFont(TTFont("GrantumInter", str(regular)))
        pdfmetrics.registerFont(TTFont("GrantumInter-Bold", str(bold)))
        pdfmetrics.registerFontFamily(
            "GrantumInter",
            normal="GrantumInter",
            bold="GrantumInter-Bold",
            italic="GrantumInter",
            boldItalic="GrantumInter-Bold",
        )
        return "GrantumInter", "GrantumInter-Bold"
    return "Helvetica", "Helvetica-Bold"


def _structured_budget_lines(attempt):
    meta = attempt.workbench_meta or {}
    cfg = meta.get("budgetConfig") if isinstance(meta.get("budgetConfig"), dict) else {}
    items = cfg.get("items") if isinstance(cfg.get("items"), list) else []
    lines = []
    seen_names: set[str] = set()
    for item in items:
        desc = str(item.get("description") or "Budget item").strip()
        qty = str(item.get("quantity") or "0").strip()
        rate = str(item.get("unitRate") or "0").strip()
        seen_names.add(desc.casefold())
        lines.append(f"{desc} (qty {qty} x ${rate})")
    for line in attempt.budget or []:
        name = str(line.get("name") or "Budget item").strip()
        if name.casefold() in seen_names:
            continue
        lines.append(f"{name}: {line['currency']} {line['amountMinor'] / 100:.2f}")
    if cfg.get("overheadAmount"):
        lines.append(
            f"Overhead: ${cfg['overheadAmount']} (cap {cfg.get('overheadPctCap') or 'none'}%)"
        )
    if cfg.get("fundingCap"):
        lines.append(f"Funding cap: ${cfg['fundingCap']}")
    return lines


def build_export(attempt, fmt):
    sections = [(section["name"], section["text"]) for section in attempt.sections]
    outputs_line = "Requested outputs: " + ", ".join(attempt.outputs or ["application"])
    custom = (attempt.export_narrative or "").strip()
    meta = attempt.workbench_meta or {}
    pitch_slides = meta.get("pitchSlides") or []
    req_mappings = meta.get("requirementMappings") or []
    budget_entries = _structured_budget_lines(attempt)

    parts = [f"# {attempt.title}", outputs_line]
    if custom:
        parts.append(f"## Custom Export Narrative\n\n{custom}")
    parts.extend(f"## {title}\n\n{body}" for title, body in sections)
    if pitch_slides:
        slide_lines = "\n".join(
            f"### {s.get('title', 'Slide')}\n{s.get('bulletPoints', '')}" for s in pitch_slides
        )
        parts.append(f"## Pitch Deck Outline\n\n{slide_lines}")
    if req_mappings:
        req_lines = "\n".join(
            f"- {m.get('requirement', '')} ({m.get('reviewStatus', 'drafting')}"
            + (f" · owner: {m.get('owner')}" if m.get("owner") else "")
            + ")"
            for m in req_mappings
        )
        parts.append(f"## Requirement Compliance Annex\n\n{req_lines}")
    if budget_entries:
        budget_lines = "\n".join(f"- {entry}" for entry in budget_entries)
        parts.append(f"## Budget\n\n{budget_lines}")
    markdown = "\n\n".join(parts)

    if fmt == "markdown":
        return markdown.encode("utf-8"), "text/markdown", "md"
    if fmt == "notebook":
        result = {
            "nbformat": 4,
            "nbformat_minor": 5,
            "metadata": {},
            "cells": [
                {
                    "cell_type": "markdown",
                    "id": "grantum-proposal",
                    "metadata": {},
                    "source": markdown.splitlines(keepends=True),
                }
            ],
        }
        return (
            json.dumps(result, ensure_ascii=False).encode("utf-8"),
            "application/x-ipynb+json",
            "ipynb",
        )
    buffer = BytesIO()
    if fmt == "word":
        doc = WordDocument()
        doc.add_heading(clean_xml(attempt.title), level=0)
        doc.add_paragraph(clean_xml(outputs_line))
        if custom:
            doc.add_heading("Custom Export Narrative", level=1)
            doc.add_paragraph(clean_xml(custom))
        for title, body in sections:
            doc.add_heading(clean_xml(title), level=1)
            doc.add_paragraph(clean_xml(body))
        if pitch_slides:
            doc.add_heading("Pitch Deck Outline", level=1)
            for slide in pitch_slides:
                doc.add_heading(clean_xml(str(slide.get("title", "Slide"))), level=2)
                doc.add_paragraph(clean_xml(str(slide.get("bulletPoints", ""))))
        if req_mappings:
            doc.add_heading("Requirement Compliance Annex", level=1)
            for mapping in req_mappings:
                status = mapping.get("reviewStatus", "drafting")
                owner = f" · owner: {mapping['owner']}" if mapping.get("owner") else ""
                doc.add_paragraph(
                    clean_xml(f"- {mapping.get('requirement', '')} ({status}{owner})")
                )
        if budget_entries:
            doc.add_heading("Budget", level=1)
            for entry in budget_entries:
                doc.add_paragraph(clean_xml(entry))
        doc.save(buffer)
        return (
            buffer.getvalue(),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "docx",
        )
    regular_font, bold_font = _pdf_fonts()
    styles = getSampleStyleSheet()
    styles["Title"].fontName = bold_font
    styles["Heading2"].fontName = bold_font
    styles["BodyText"].fontName = regular_font
    story = [
        Paragraph(escape(clean_xml(attempt.title)), styles["Title"]),
        Paragraph(escape(clean_xml(outputs_line)), styles["BodyText"]),
        Spacer(1, 8),
    ]
    if custom:
        story.append(Paragraph("Custom Export Narrative", styles["Heading2"]))
        for line in clean_xml(custom).splitlines():
            if line.strip():
                story.append(Paragraph(escape(line), styles["BodyText"]))
        story.append(Spacer(1, 12))
    for title, body in sections:
        story.append(Paragraph(escape(clean_xml(title)), styles["Heading2"]))
        for line in clean_xml(body).splitlines():
            if line.strip():
                story.append(Paragraph(escape(line), styles["BodyText"]))
        story.append(Spacer(1, 12))
    if pitch_slides:
        story.append(Paragraph("Pitch Deck Outline", styles["Heading2"]))
        for slide in pitch_slides:
            story.append(
                Paragraph(
                    f"<b>{escape(clean_xml(str(slide.get('title', 'Slide'))))}</b>",
                    styles["BodyText"],
                )
            )
            for line in clean_xml(str(slide.get("bulletPoints", ""))).splitlines():
                if line.strip():
                    story.append(Paragraph(escape(line), styles["BodyText"]))
        story.append(Spacer(1, 12))
    if req_mappings:
        story.append(Paragraph("Requirement Compliance Annex", styles["Heading2"]))
        for mapping in req_mappings:
            status = mapping.get("reviewStatus", "drafting")
            owner = f" · owner: {mapping['owner']}" if mapping.get("owner") else ""
            story.append(
                Paragraph(
                    escape(clean_xml(f"- {mapping.get('requirement', '')} ({status}{owner})")),
                    styles["BodyText"],
                )
            )
        story.append(Spacer(1, 12))
    if budget_entries:
        story.append(Paragraph("Budget", styles["Heading2"]))
        for entry in budget_entries:
            story.append(Paragraph(escape(clean_xml(entry)), styles["BodyText"]))
    SimpleDocTemplate(buffer, title="Grantum application").build(story)
    return buffer.getvalue(), "application/pdf", "pdf"


@routes.post("/attempts/<attempt_id>/export")
def export_attempt(attempt_id):
    actor = account()
    attempt, _ = attempt_access(attempt_id, actor)
    payload = parse(ExportPayload)
    require_version(attempt, payload.version)
    audit = g.db.scalar(
        select(Audit).where(Audit.attempt_id == attempt.id, Audit.version == attempt.version)
    )
    if not audit or audit.score < 85:
        abort(
            409,
            "Run an audit on the current revision and complete at least 85% of required sections.",
        )
    data, mime, extension = build_export(attempt, payload.format)
    record(actor, "application_exported")
    return {
        "name": f"grantum-{attempt.id}-v{attempt.version}.{extension}",
        "mime": mime,
        "version": attempt.version,
        "checksum": sha256(data).hexdigest(),
        "base64": b64encode(data).decode("ascii"),
    }
