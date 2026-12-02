"""PostgreSQL + Firebase Emulator tests for 0009 lossless full-UI backend parity."""

from uuid import uuid4

from tests import test_backend
from tests.test_backend import api, onboarding, project, update_account

app = test_backend.app
identities = test_backend.identities


def test_given_full_8_field_dossier_when_saved_audited_and_restored_then_fields_round_trip(
    app, identities
):
    first, _ = identities
    onboarding(app, first)

    res = api(
        app,
        "PATCH",
        "/auth/me",
        first,
        {
            "displayName": "Founder Parity",
            "digestEnabled": False,
            "preferences": {
                "readNotificationIds": ["n-1"],
                "supportPromptDismissedAt": "2026-12-02T12:00:00Z",
            },
        },
    )
    assert res.status_code == 200
    assert res.json["digestEnabled"] is False
    assert res.json["preferences"]["readNotificationIds"] == ["n-1"]

    dossier = {
        "mission": "Deploy acoustic leak telemetry across municipal water networks.",
        "problem": "Municipal pipes lose 28% of treated water before household delivery.",
        "solution": "Install edge-AI hydrophone sensors and isolate ruptures within minutes.",
        "beneficiaries": "Municipal water utilities and urban residents across target districts.",
        "budget": "$240,000 hardware R&D plus $60,000 utility co-funding.",
        "region": "Global, East Europe, Central Asia",
        "entityType": "University Spinout",
        "teamLead": "Dr. Dana Patel, Principal Lead",
        "vaultDocs": ["budget-plan.md"],
    }
    created = api(
        app,
        "POST",
        "/projects",
        first,
        {
            "name": "AquaGrid Telemetry",
            "description": "",
            "region": "Global",
            "legalEntity": "University Spinout",
            "projectType": "invention",
            "dossier": dossier,
            "requestKey": str(uuid4()),
        },
    )
    assert created.status_code == 201
    proj = created.json
    assert proj["projectType"] == "invention"
    assert proj["profileComplete"] is True
    assert proj["dossier"]["teamLead"] == dossier["teamLead"]

    audited = api(
        app,
        "POST",
        f"/projects/{proj['id']}/audit",
        first,
        {
            "version": proj["version"],
            "score": 100,
            "contentSignature": "sig-aqua-v1-" + ("x" * 1600),
            "auditedAt": "2026-12-02T14:00:00Z",
            "fields": [
                {
                    "key": "mission",
                    "label": "Mission",
                    "score": 100,
                    "status": "audited",
                    "note": "Verified detail",
                }
            ],
            "recommendations": [],
            "fieldFingerprints": {"mission": "fp-" + ("m" * 400)},
        },
    )
    assert audited.status_code == 200
    assert audited.json["profileAudit"]["score"] == 100

    archived = api(
        app,
        "PATCH",
        f"/projects/{proj['id']}",
        first,
        {
            "name": "AquaGrid Telemetry",
            "region": dossier["region"],
            "legalEntity": dossier["entityType"],
            "projectType": "invention",
            "dossier": dossier,
            "version": audited.json["version"],
            "archived": True,
            "changeSummary": "Archive completed slot",
        },
    )
    assert archived.status_code == 200
    assert archived.json["archived"] is True
    assert archived.json["archivedAt"] is not None

    restored_active = api(
        app,
        "PATCH",
        f"/projects/{proj['id']}",
        first,
        {
            "name": "AquaGrid Telemetry",
            "region": dossier["region"],
            "legalEntity": dossier["entityType"],
            "projectType": "invention",
            "dossier": dossier,
            "version": archived.json["version"],
            "archived": False,
            "changeSummary": "Restore slot",
        },
    )
    assert restored_active.status_code == 200
    assert restored_active.json["archived"] is False
    assert restored_active.json["archivedAt"] is None


def test_given_empty_catalog_when_creating_standalone_attempt_then_templates_audit_export_work(
    app, identities
):
    first, _ = identities
    session = onboarding(app, first)
    proj = project(app, first, "Standalone Prep Project")

    attempt = api(
        app,
        "POST",
        "/attempts",
        first,
        {
            "projectId": proj["id"],
            "grantId": None,
            "requestKey": str(uuid4()),
            "title": "Pre-Opportunity R&D Preparation",
            "templateKind": "rd",
        },
    )
    assert attempt.status_code == 201
    data = attempt.json
    assert data["grantId"] is None
    assert data["grantTitle"] == "Standalone preparation draft"
    assert data["completionPct"] == 0
    assert data["templateKind"] == "rd"

    sections = [
        {"name": "Hypothesis & novelty", "text": "Novel acoustic wave correlation algorithm."},
        {"name": "Validation & TRL", "text": "TRL 5 pilot across two municipal districts."},
    ]
    saved = api(
        app,
        "PATCH",
        f"/attempts/{data['id']}",
        first,
        {
            "version": data["version"],
            "title": data["title"],
            "templateKind": "rd",
            "templateApplied": True,
            "removedCatalogSections": ["Budget"],
            "sections": sections,
            "outputs": ["application", "pitch-deck"],
            "budget": [{"name": "Sensors", "amountMinor": 2500000, "currency": "USD"}],
            "workbenchMeta": {
                "budgetConfig": {
                    "fundingCap": "100000",
                    "overheadPctCap": "15",
                    "overheadAmount": "5000",
                    "items": [
                        {
                            "id": "i1",
                            "description": "Sensors",
                            "quantity": "2",
                            "unitRate": "12500",
                        }
                    ],
                },
                "pitchSlides": [
                    {"id": "s1", "title": "1. Mission", "bulletPoints": "Acoustic leak telemetry"}
                ],
                "preflight": {"criteria": [{"id": "c1", "status": "met"}]},
            },
            "commitSummary": "Apply R&D template with custom sections",
        },
    )
    assert saved.status_code == 200
    assert saved.json["completionPct"] == 100
    assert saved.json["templateApplied"] is True
    assert saved.json["workbenchMeta"]["budgetConfig"]["fundingCap"] == "100000"

    revs = api(app, "GET", f"/attempts/{data['id']}/revisions", first)
    assert revs.status_code == 200
    assert revs.json[0]["summary"] == "Apply R&D template with custom sections"
    assert revs.json[0]["authorName"] == session["displayName"][:120]

    audit = api(
        app,
        "POST",
        f"/attempts/{data['id']}/audits",
        first,
        {"version": saved.json["version"]},
    )
    assert audit.status_code == 201
    assert audit.json["score"] == 100

    exported = api(
        app,
        "POST",
        f"/attempts/{data['id']}/export",
        first,
        {"version": saved.json["version"], "format": "markdown"},
    )
    assert exported.status_code == 200
    assert exported.json["mime"] == "text/markdown"


def test_given_staff_catalog_crud_and_bounty_drafts_then_permissions_and_facets_work(
    app, identities
):
    first, reviewer = identities
    onboarding(app, first)
    onboarding(app, reviewer)
    staff_grant_id = f"staff-call-{uuid4().hex[:8]}"

    forbidden = api(
        app,
        "POST",
        "/staff/grants",
        reviewer,
        {
            "id": staff_grant_id,
            "title": "Clean Infrastructure Call",
            "funder": "Nordic Climate Fund",
            "deadline": "45 days",
            "amount": "$100k–$250k",
            "region": "Global",
            "category": "Infrastructure",
            "stage": "Scaling",
            "participation": "Consortium",
            "teamSize": "4-10",
            "summary": "Fund urban water climate adaptation.",
            "requirements": ["Mission", "Solution"],
            "eligibilityCriteria": ["Public utility partner"],
        },
    )
    assert forbidden.status_code == 403

    update_account(reviewer["localId"], staff=True)
    created = api(
        app,
        "POST",
        "/staff/grants",
        reviewer,
        {
            "id": staff_grant_id,
            "title": "Clean Infrastructure Call",
            "funder": "Nordic Climate Fund",
            "deadline": "45 days",
            "amount": "$100k–$250k",
            "region": "Global",
            "category": "Infrastructure",
            "stage": "Scaling",
            "participation": "Consortium",
            "teamSize": "4-10",
            "summary": "Fund urban water climate adaptation.",
            "requirements": ["Mission", "Solution"],
            "eligibilityCriteria": ["Public utility partner"],
        },
    )
    assert created.status_code == 201

    filtered = api(
        app, "GET", "/grants?stage=Scaling&participation=Consortium&teamSize=4-10", first
    )
    assert filtered.status_code == 200
    assert any(item["id"] == staff_grant_id for item in filtered.json)

    deleted = api(app, "DELETE", f"/staff/grants/{staff_grant_id}", reviewer)
    assert deleted.status_code == 204


def test_given_audited_attempt_when_marked_ready_then_export_succeeds(app, identities):
    first, _ = identities
    onboarding(app, first)
    workspace = project(app, first)
    standalone = api(
        app,
        "POST",
        "/attempts",
        first,
        {
            "projectId": workspace["id"],
            "grantId": None,
            "requestKey": str(uuid4()),
            "title": "Ready Export Check",
        },
    ).json
    path = f"/attempts/{standalone['id']}"
    patched = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": standalone["version"],
            "title": standalone["title"],
            "sections": [
                {"name": s["name"], "text": "Detailed content " * 12}
                for s in standalone["sections"]
            ],
            "budget": [],
        },
    )
    assert patched.status_code == 200
    v_patched = patched.json["version"]
    audited = api(app, "POST", f"{path}/audits", first, {"version": v_patched})
    assert audited.status_code == 201
    ready = api(app, "POST", f"{path}/status", first, {"version": v_patched, "status": "ready"})
    assert ready.status_code == 200
    exported = api(
        app,
        "POST",
        f"{path}/export",
        first,
        {"version": ready.json["version"], "format": "markdown"},
    )
    assert exported.status_code == 200
    assert exported.json["checksum"]

    # Bounty draft allows empty note and records linkConfirmed / priorityTag
    draft_bounty = api(
        app,
        "POST",
        "/bounties",
        first,
        {
            "requestKey": str(uuid4()),
            "mode": "draft",
            "title": "Nordic Call",
            "url": "https://techcrunch.com/tag/climate-grants",
            "note": "",
            "region": "Global · All Global",
            "prizePool": "$100k",
            "mission": "Public infrastructure.",
            "linkConfirmed": True,
            "priorityTag": "#higher-priority",
        },
    )
    assert draft_bounty.status_code == 201
    assert draft_bounty.json["status"] == "draft"
    assert draft_bounty.json["linkConfirmed"] is True
    assert draft_bounty.json["priorityTag"] == "#higher-priority"


def test_given_project_members_when_auditing_profile_then_reviewer_allowed_and_viewer_forbidden(
    app, identities
):
    owner, collaborator = identities
    onboarding(app, owner)
    member = onboarding(app, collaborator)
    workspace = project(app, owner)
    team = f"/projects/{workspace['id']}/members"

    viewer_grant = api(app, "POST", team, owner, {"accountId": member["id"], "role": "viewer"})
    assert viewer_grant.status_code == 200
    audit_payload = {
        "version": workspace["version"],
        "score": 82,
        "contentSignature": "sig-viewer-test",
        "auditedAt": "2026-12-02T14:00:00Z",
        "fields": [
            {
                "key": "mission",
                "label": "Mission",
                "score": 82,
                "status": "audited",
                "note": "Checked by reviewer",
            }
        ],
        "recommendations": ["Add budget breakdown"],
        "fieldFingerprints": {"mission": "hash-m"},
    }
    forbidden = api(app, "POST", f"/projects/{workspace['id']}/audit", collaborator, audit_payload)
    assert forbidden.status_code == 403

    reviewer_grant = api(app, "POST", team, owner, {"accountId": member["id"], "role": "reviewer"})
    assert reviewer_grant.status_code == 200
    allowed = api(app, "POST", f"/projects/{workspace['id']}/audit", collaborator, audit_payload)
    assert allowed.status_code == 200
    assert allowed.json["profileAudit"]["score"] == 82
    assert allowed.json["profileAudit"]["contentSignature"] == "sig-viewer-test"
