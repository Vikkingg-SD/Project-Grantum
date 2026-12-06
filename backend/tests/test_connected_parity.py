import json
from base64 import b64decode
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

from tests import test_backend
from tests.test_backend import api, attempt, authored, onboarding, project, update_account

app = test_backend.app
identities = test_backend.identities


def test_given_project_updates_when_listing_and_restoring_revisions_then_history_and_attempt_pin_persist(
    app, identities
):
    first, stranger = identities
    onboarding(app, first)
    onboarding(app, stranger)
    created = project(app, first, "Initial Org")
    pid = created["id"]
    updated = api(
        app,
        "PATCH",
        f"/projects/{pid}",
        first,
        {
            "version": 1,
            "name": "Updated Org",
            "description": "Expanded description",
            "region": "Central Asia",
            "legalEntity": "Nonprofit",
            "archived": False,
            "changeSummary": "Added region and legal entity",
        },
    )
    assert updated.status_code == 200 and updated.json["version"] == 2
    history = api(app, "GET", f"/projects/{pid}/revisions", first)
    assert history.status_code == 200
    assert [row["version"] for row in history.json] == [2, 1]
    assert history.json[0]["summary"] == "Added region and legal entity"
    assert history.json[1]["name"] == "Initial Org"
    assert api(app, "GET", f"/projects/{pid}/revisions", stranger).status_code == 404

    restored = api(app, "POST", f"/projects/{pid}/revisions/1/restore", first, {"version": 2})
    assert restored.status_code == 200 and restored.json["version"] == 3
    assert restored.json["name"] == "Initial Org"

    draft = attempt(app, first, pid, "Pinned attempt")
    assert draft["profileVersion"] == 3
    re_pinned = api(
        app,
        "PATCH",
        f"/attempts/{draft['id']}",
        first,
        {**authored(draft), "profileVersion": 2},
    )
    assert re_pinned.status_code == 200 and re_pinned.json["profileVersion"] == 2
    bad_pin = api(
        app,
        "PATCH",
        f"/attempts/{draft['id']}",
        first,
        {**authored(draft), "version": re_pinned.json["version"], "profileVersion": 99},
    )
    assert bad_pin.status_code == 422


def test_given_attempt_outputs_and_export_narrative_when_saved_and_exported_then_audit_invalidates_and_narrative_exports(
    app, identities
):
    first, _ = identities
    onboarding(app, first)
    workspace = project(app, first)
    record = attempt(app, first, workspace["id"], "Export Parity Proposal")
    path = "/attempts/" + record["id"]

    payload = {
        **authored(record),
        "outputs": ["application", "pitch-deck"],
        "exportNarrative": "Custom executive export body for review.",
    }
    saved = api(app, "PATCH", path, first, payload)
    assert saved.status_code == 200
    assert saved.json["outputs"] == ["application", "pitch-deck"]
    assert saved.json["exportNarrative"] == "Custom executive export body for review."

    audit1 = api(app, "POST", path + "/audits", first, {"version": saved.json["version"]})
    assert audit1.status_code == 201 and audit1.json["score"] == 100

    # Editing export narrative bumps revision and invalidates prior audit
    edited = {
        **payload,
        "version": saved.json["version"],
        "exportNarrative": "Refined narrative v2.",
    }
    resaved = api(app, "PATCH", path, first, edited)
    assert resaved.status_code == 200 and resaved.json["version"] == saved.json["version"] + 1
    assert api(app, "GET", path + "/audits", first).json[0]["current"] is False
    assert (
        api(
            app,
            "POST",
            path + "/export",
            first,
            {"version": resaved.json["version"], "format": "markdown"},
        ).status_code
        == 409
    )

    assert (
        api(app, "POST", path + "/audits", first, {"version": resaved.json["version"]}).status_code
        == 201
    )
    for fmt in ("markdown", "notebook", "word", "pdf"):
        resp = api(
            app,
            "POST",
            path + "/export",
            first,
            {"version": resaved.json["version"], "format": fmt},
        )
        assert resp.status_code == 200
        raw = b64decode(resp.json["base64"], validate=True)
        if fmt == "word":
            with ZipFile(BytesIO(raw)) as bundle:
                xml = bundle.read("word/document.xml")
                assert b"Refined narrative v2." in xml
                assert b"pitch-deck" in xml
        elif fmt == "pdf":
            assert raw.startswith(b"%PDF-")
        elif fmt == "notebook":
            nb_source = "".join(json.loads(raw)["cells"][0]["source"])
            assert "Refined narrative v2." in nb_source and "pitch-deck" in nb_source
        else:
            assert b"Refined narrative v2." in raw and b"pitch-deck" in raw


def test_given_workplan_tasks_when_roles_update_status_then_rbac_and_submission_lock_enforced(
    app, identities
):
    owner, peer = identities
    onboarding(app, owner)
    collaborator = onboarding(app, peer)
    workspace = project(app, owner)
    pid = workspace["id"]
    record = attempt(app, owner, pid, "Task RBAC Proposal")
    path = "/attempts/" + record["id"]

    api(
        app,
        "POST",
        f"/projects/{pid}/members",
        owner,
        {"accountId": collaborator["id"], "role": "viewer"},
    )
    assert api(app, "GET", path + "/tasks", peer).status_code == 200
    assert (
        api(app, "POST", path + "/tasks/budget", peer, {"status": "marked_done"}).status_code == 403
    )

    api(
        app,
        "POST",
        f"/projects/{pid}/members",
        owner,
        {"accountId": collaborator["id"], "role": "editor"},
    )
    assert (
        api(app, "POST", path + "/tasks/sections", peer, {"status": "verified"}).status_code == 422
    )
    assert (
        api(app, "POST", path + "/tasks/budget", peer, {"status": "marked_done"}).status_code == 403
    )

    saved = api(app, "PATCH", path, peer, authored(record)).json
    verified = api(app, "POST", path + "/tasks/sections", peer, {"status": "verified"})
    assert verified.status_code == 200
    assert next(t for t in verified.json if t["key"] == "sections")["status"] == "verified"

    api(
        app,
        "POST",
        f"/projects/{pid}/members",
        owner,
        {"accountId": collaborator["id"], "role": "reviewer"},
    )
    marked = api(app, "POST", path + "/tasks/export", peer, {"status": "marked_done"})
    assert marked.status_code == 200
    assert next(t for t in marked.json if t["key"] == "export")["status"] == "marked_done"
    reopened = api(app, "POST", path + "/tasks/export", peer, {"status": "open"})
    assert reopened.status_code == 200
    assert next(t for t in reopened.json if t["key"] == "export")["status"] == "open"

    assert (
        api(app, "POST", path + "/audits", owner, {"version": saved["version"]}).status_code == 201
    )
    ready = api(
        app, "POST", path + "/status", owner, {"version": saved["version"], "status": "ready"}
    ).json
    api(
        app,
        "POST",
        path + "/status",
        owner,
        {"version": ready["version"], "status": "submitted", "reference": "REC-123"},
    )
    assert (
        api(app, "POST", path + "/tasks/budget", owner, {"status": "marked_done"}).status_code
        == 409
    )


def test_given_bounty_draft_lifecycle_when_saved_edited_deleted_or_submitted_then_queue_stays_clean(
    app, identities
):
    author, reviewer = identities
    onboarding(app, author)
    onboarding(app, reviewer)
    update_account(reviewer["localId"], staff=True)

    for bad_url in (
        "https://127.0.0.1/grants",
        "https://localhost/grants",
        "https://intranet/grants",
        "https://funder.local/grants",
    ):
        resp = api(
            app,
            "POST",
            "/bounties",
            author,
            {
                "requestKey": str(uuid4()),
                "title": "Bad source",
                "url": bad_url,
                "note": "Should fail host validation.",
                "mode": "draft",
            },
        )
        assert resp.status_code == 422

    draft_req = {
        "requestKey": str(uuid4()),
        "title": "Draft Funder",
        "url": "https://example.org/draft-funder",
        "region": "Central Asia",
        "prizePool": "Not published",
        "mission": "Water infrastructure grants",
        "note": "Initial draft note.",
        "mode": "draft",
    }
    created = api(app, "POST", "/bounties", author, draft_req)
    assert created.status_code == 201 and created.json["status"] == "draft"
    assert not any(
        row["id"] == created.json["id"] for row in api(app, "GET", "/staff/bounties", reviewer).json
    )

    edited_draft = api(
        app,
        "PATCH",
        f"/bounties/{created.json['id']}",
        author,
        {
            "version": 1,
            "title": "Edited Draft Funder",
            "url": "https://example.org/draft-funder-v2",
            "region": "Global",
            "prizePool": "$100k",
            "mission": "Updated mission",
            "note": "Ready later.",
            "submit": False,
        },
    )
    assert edited_draft.status_code == 200 and edited_draft.json["status"] == "draft"

    throwaway = api(
        app,
        "POST",
        "/bounties",
        author,
        {**draft_req, "requestKey": str(uuid4()), "title": "Delete Me"},
    )
    assert throwaway.status_code == 201
    assert api(app, "DELETE", f"/bounties/{throwaway.json['id']}", author).status_code == 204

    submitted = api(
        app,
        "PATCH",
        f"/bounties/{created.json['id']}",
        author,
        {
            "version": 2,
            "title": "Submitted From Draft",
            "url": "https://example.org/draft-funder-v2",
            "region": "Global",
            "prizePool": "$100k",
            "mission": "Updated mission",
            "note": "Submitting now.",
            "submit": True,
        },
    )
    assert submitted.status_code == 200 and submitted.json["status"] == "pending"
    assert api(app, "DELETE", f"/bounties/{created.json['id']}", author).status_code == 409
    assert any(
        row["id"] == created.json["id"] for row in api(app, "GET", "/staff/bounties", reviewer).json
    )
    approved = api(
        app,
        "POST",
        f"/staff/bounties/{created.json['id']}/review",
        reviewer,
        {"version": 3, "status": "approved", "note": "Verified public source."},
    )
    assert approved.status_code == 200 and approved.json["version"] == 4
    stale_draft_patch = api(
        app,
        "PATCH",
        f"/bounties/{created.json['id']}",
        author,
        {
            "version": 3,
            "title": "Submitted From Draft",
            "url": "https://example.org/draft-funder-v2",
            "region": "Global",
            "prizePool": "$100k",
            "mission": "Updated mission",
            "note": "Submitting now.",
            "submit": False,
        },
    )
    assert stale_draft_patch.status_code == 409


def test_given_grants_catalog_when_filtering_by_region_and_category_then_exact_matches_return(app):
    filtered = api(app, "GET", "/grants?region=Central%20Asia&category=Community")
    assert filtered.status_code == 200
    assert [row["id"] for row in filtered.json] == ["2"]
    with app.test_client() as client:
        health = client.get("/healthz")
        assert health.headers["X-Frame-Options"] == "DENY"
        assert "frame-ancestors 'none'" in health.headers["Content-Security-Policy"]
        caps = client.get("/api/v1/capabilities").json
        assert caps["profileRevisions"] is True
        assert caps["workplanTasks"] is True
        assert caps["bountyDrafts"] is True
        assert caps["savedGrants"] is True
        assert caps["visitedGrants"] is True


def test_given_fresh_account_when_saving_visiting_and_progressing_then_dashboard_summary_tracks_real_state(
    app, identities
):
    first, reviewer = identities
    initial_account = onboarding(app, first)
    onboarding(app, reviewer)

    empty_summary = api(app, "GET", "/dashboard/summary", first)
    assert empty_summary.status_code == 200
    assert empty_summary.json["activeDraft"] is None
    assert empty_summary.json["greetingName"] == initial_account["displayName"]
    assert empty_summary.json["profileCompletionPct"] == 0
    assert empty_summary.json["pipeline"] == [
        {"label": "Discovery", "count": 0},
        {"label": "Saved", "count": 0},
        {"label": "Draft", "count": 0},
        {"label": "Audit", "count": 0},
        {"label": "Ready", "count": 0},
        {"label": "Awarded", "count": 0},
    ]

    renamed = api(app, "PATCH", "/auth/me", first, {"displayName": "Maya Lin"})
    assert renamed.status_code == 200
    assert api(app, "GET", "/dashboard/summary", first).json["greetingName"] == "Maya Lin"

    assert api(app, "GET", "/grants?saved=true").status_code == 401
    assert api(app, "POST", "/grants/1/visit", first, {"matchPct": 60}).status_code == 200
    counts = {
        row["label"]: row["count"]
        for row in api(app, "GET", "/dashboard/summary", first).json["pipeline"]
    }
    assert counts["Discovery"] == 0

    assert api(app, "POST", "/grants/1/visit", first, {"matchPct": 85}).status_code == 200
    assert api(app, "POST", "/grants/1/visit", first, {"matchPct": 90}).status_code == 200
    counts = {
        row["label"]: row["count"]
        for row in api(app, "GET", "/dashboard/summary", first).json["pipeline"]
    }
    assert counts["Discovery"] == 1

    assert api(app, "POST", "/grants/1/save", first).json == {"grantId": "1", "saved": True}
    assert any(
        row["id"] == "1" and row["saved"] is True for row in api(app, "GET", "/grants", first).json
    )
    assert api(app, "GET", "/grants/1", first).json["saved"] is True
    assert [row["id"] for row in api(app, "GET", "/grants?saved=true", first).json] == ["1"]
    assert api(app, "GET", "/grants?saved=true", reviewer).json == []
    counts = {
        row["label"]: row["count"]
        for row in api(app, "GET", "/dashboard/summary", first).json["pipeline"]
    }
    assert counts["Saved"] == 1

    assert api(app, "DELETE", "/grants/1/save", first).json == {"grantId": "1", "saved": False}
    assert api(app, "GET", "/grants?saved=true", first).json == []
    assert api(app, "GET", "/grants/1", first).json["saved"] is False

    starter = project(app, first, "Starter Water Project")
    assert starter["profileComplete"] is False
    assert api(app, "GET", "/dashboard/summary", first).json["profileCompletionPct"] == 25

    completed_project = api(
        app,
        "PATCH",
        f"/projects/{starter['id']}",
        first,
        {
            "version": 1,
            "name": "Starter Water Project",
            "description": "Acoustic leak telemetry across urban water mains.",
            "region": "Global",
            "legalEntity": "C-Corp",
            "archived": False,
            "changeSummary": "Completed project fields",
        },
    )
    assert completed_project.status_code == 200
    assert completed_project.json["profileComplete"] is True
    assert api(app, "GET", "/dashboard/summary", first).json["profileCompletionPct"] == 100

    record = attempt(app, first, starter["id"], "Climate Proposal")
    path = "/attempts/" + record["id"]
    summary = api(app, "GET", "/dashboard/summary", first).json
    assert summary["activeDraft"] == {
        "grantId": "1",
        "attemptId": record["id"],
        "title": "Climate Proposal",
        "grantTitle": "Climate Resilience Infrastructure",
        "completionPct": 0,
    }
    counts = {row["label"]: row["count"] for row in summary["pipeline"]}
    assert counts["Draft"] == 1 and counts["Audit"] == 0 and counts["Ready"] == 0

    saved_attempt = api(app, "PATCH", path, first, authored(record)).json
    assert (
        api(app, "POST", path + "/tasks/sections", first, {"status": "verified"}).status_code == 200
    )
    assert (
        api(app, "POST", path + "/audits", first, {"version": saved_attempt["version"]}).status_code
        == 201
    )
    summary_after_audit = api(app, "GET", "/dashboard/summary", first).json
    assert summary_after_audit["activeDraft"]["completionPct"] == 100
    counts = {row["label"]: row["count"] for row in summary_after_audit["pipeline"]}
    assert counts["Audit"] == 1

    # Editing an attempt invalidates verified tasks
    resaved = api(
        app,
        "PATCH",
        path,
        first,
        {**authored(saved_attempt), "title": "Climate Proposal v2"},
    ).json
    tasks_after_edit = api(app, "GET", path + "/tasks", first).json
    assert next(t for t in tasks_after_edit if t["key"] == "sections")["status"] == "open"
    assert (
        api(app, "POST", path + "/audits", first, {"version": resaved["version"]}).status_code
        == 201
    )
    assert (
        api(
            app, "POST", path + "/status", first, {"version": resaved["version"], "status": "ready"}
        ).status_code
        == 200
    )
    ready_summary = api(app, "GET", "/dashboard/summary", first).json
    assert ready_summary["activeDraft"] is None
    counts = {row["label"]: row["count"] for row in ready_summary["pipeline"]}
    assert counts["Ready"] == 1 and counts["Awarded"] == 0

    ready_version = api(app, "GET", path, first).json["version"]
    submitted = api(
        app,
        "POST",
        path + "/status",
        first,
        {"version": ready_version, "status": "submitted", "reference": "SUB-001"},
    ).json
    update_account(reviewer["localId"], staff=True)
    reviewer_id = api(app, "GET", "/auth/me", reviewer).json["id"]
    api(
        app,
        "POST",
        f"/projects/{starter['id']}/members",
        first,
        {"accountId": reviewer_id, "role": "reviewer"},
    )
    awarded = api(
        app,
        "POST",
        path + "/status",
        reviewer,
        {"version": submitted["version"], "status": "awarded", "reference": "AWD-001"},
    )
    assert awarded.status_code == 200
    final_counts = {
        row["label"]: row["count"]
        for row in api(app, "GET", "/dashboard/summary", first).json["pipeline"]
    }
    assert final_counts["Ready"] == 1 and final_counts["Awarded"] == 1


def test_given_bounty_link_verifier_when_checking_public_vs_private_urls_then_ssrf_blocked_and_priority_tagged(
    app, identities
):
    from grantum_api.link_verifier import verify_public_source_url

    author, _ = identities
    onboarding(app, author)

    blocked = api(app, "POST", "/bounties/verify-link", author, {"url": "https://127.0.0.1/admin"})
    assert blocked.status_code == 200
    assert blocked.json["status"] == "blocked" and blocked.json["confirmed"] is False

    class IndexResponse:
        status_code = 200

        def __init__(self, available):
            self.available = available

        def json(self):
            return {"archived_snapshots": {"closest": {"available": self.available}}}

    def lookup_index(url, *, params, allow_redirects, timeout):
        assert url == "https://archive.org/wayback/available"
        assert not allow_redirects and timeout > 0
        return IndexResponse(params["url"] == "https://techcrunch.com/2026/grants-call")

    deep_confirmed = verify_public_source_url(
        "https://techcrunch.com/2026/grants-call",
        fetcher=lookup_index,
    )
    assert deep_confirmed["confirmed"] is True
    assert deep_confirmed["priorityTag"] == "#higher-priority"

    unconfirmed = verify_public_source_url(
        "https://anything-bs.org",
        fetcher=lookup_index,
    )
    assert unconfirmed["confirmed"] is False
    assert unconfirmed["badgeLabel"] == "Correct format, unconfirmed | medium priority"
    assert verify_public_source_url("https://example.org:bad")["status"] == "blocked"


def test_given_project_match_cursor_pagination_and_cyrillic_pdf_when_requested_then_headers_and_unicode_work(
    app, identities
):
    owner, _ = identities
    onboarding(app, owner)
    proj = project(app, owner, "Water Telemetry")
    incomplete_detail = api(app, "GET", f"/grants/1?projectId={proj['id']}", owner)
    assert incomplete_detail.status_code == 200
    assert incomplete_detail.json["profileComplete"] is False
    assert incomplete_detail.json["matchPct"] == 0
    assert incomplete_detail.json["comparison"]["computedScore"] is None

    api(
        app,
        "PATCH",
        f"/projects/{proj['id']}",
        owner,
        {
            "version": 1,
            "name": "Climate Resilience Telemetry",
            "description": "Deploy flood-resilient infrastructure across 12 municipalities with sensor networks.",
            "region": "Global",
            "legalEntity": "C-Corp",
            "archived": False,
        },
    )
    complete_detail = api(app, "GET", f"/grants/1?projectId={proj['id']}", owner)
    assert complete_detail.status_code == 200
    assert complete_detail.json["profileComplete"] is True
    assert complete_detail.json["matchPct"] > 0
    unselected_detail = api(app, "GET", "/grants/1", owner)
    assert unselected_detail.json["comparison"]["computedScore"] is None

    page1 = api(app, "GET", "/grants?limit=1", owner)
    assert page1.status_code == 200 and len(page1.json) == 1
    next_cursor = page1.headers.get("X-Next-Cursor")
    assert next_cursor
    page2 = api(app, "GET", f"/grants?limit=1&cursor={next_cursor}", owner)
    assert page2.status_code == 200 and len(page2.json) == 1
    assert page2.json[0]["id"] != page1.json[0]["id"]

    rec = attempt(app, owner, proj["id"], "Заявка по водной инфраструктуре")
    saved = api(
        app,
        "PATCH",
        f"/attempts/{rec['id']}",
        owner,
        {
            "version": rec["version"],
            "title": "Заявка по водной инфраструктуре",
            "sections": [
                {**sec, "text": "Мониторинг и телеметрия водных ресурсов в Казахстане."}
                for sec in rec["sections"]
            ],
            "budget": [{"name": "Оборудование", "amountMinor": 250000, "currency": "KZT"}],
        },
    ).json
    api(app, "POST", f"/attempts/{rec['id']}/audits", owner, {"version": saved["version"]})
    pdf_resp = api(
        app,
        "POST",
        f"/attempts/{rec['id']}/export",
        owner,
        {"version": saved["version"], "format": "pdf"},
    )
    assert pdf_resp.status_code == 200
    assert b64decode(pdf_resp.json["base64"]).startswith(b"%PDF-")


def test_given_account_export_deletion_and_rate_limit_when_executed_then_gdpr_and_429_enforced(
    app, identities
):
    from grantum_api.rate_limit import SlidingWindowLimiter

    owner, peer = identities
    onboarding(app, owner)
    peer_account = onboarding(app, peer)
    solo_proj = project(app, owner, "Solo Project")
    shared_proj = project(app, owner, "Shared Project")
    api(
        app,
        "POST",
        f"/projects/{shared_proj['id']}/members",
        owner,
        {"accountId": peer_account["id"], "role": "editor"},
    )
    attempt(app, owner, solo_proj["id"], "Solo Attempt")
    attempt(app, owner, shared_proj["id"], "Shared Attempt")

    exported = api(app, "GET", "/auth/me/export", owner)
    assert exported.status_code == 200
    assert len(exported.json["projects"]) == 2
    assert len(exported.json["attempts"]) == 2

    deleted = api(app, "DELETE", "/auth/me", owner)
    assert deleted.status_code == 200
    assert deleted.json["deleted"] is True
    assert deleted.json["deletedSoloProjects"] == 1
    assert deleted.json["reassignedSharedProjects"] == 1
    assert api(app, "GET", "/auth/me", owner).status_code == 401
    peer_projects = api(app, "GET", "/projects", peer).json
    assert len(peer_projects) == 1 and peer_projects[0]["role"] == "owner"

    limiter = app.extensions["grantum_limiter"]
    strict = SlidingWindowLimiter(2, window_seconds=60)
    app.extensions["grantum_limiter"] = strict
    try:
        assert api(app, "GET", "/auth/me", peer).status_code == 200
        assert api(app, "GET", "/auth/me", peer).status_code == 200
        limited = api(app, "GET", "/auth/me", peer)
        assert limited.status_code == 429
        assert int(limited.headers["Retry-After"]) >= 1
    finally:
        app.extensions["grantum_limiter"] = limiter
