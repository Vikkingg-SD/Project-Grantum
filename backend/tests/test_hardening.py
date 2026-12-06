from base64 import b64decode
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

from tests import test_backend
from tests.test_backend import api, attempt, authored, onboarding, project, update_account

app = test_backend.app
identities = test_backend.identities


def test_given_template_applied_or_empty_removed_when_saving_grant_attempt_then_requirements_enforced(
    app, identities
):
    first, _ = identities
    onboarding(app, first)
    workspace = project(app, first)
    record = attempt(app, first, workspace["id"])
    path = "/attempts/" + record["id"]

    # G1: templateApplied=True allows custom outline yet retains full funder requirements; removedCatalogSections=[] rejects silent omission.
    partial_sections = [{"name": record["sections"][0]["name"], "text": "Partial answer."}]
    bypass_template = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": record["version"],
            "title": record["title"],
            "templateApplied": True,
            "sections": partial_sections,
        },
    )
    assert bypass_template.status_code == 200
    assert bypass_template.json["requirements"] == [s["name"] for s in record["sections"]]
    assert bypass_template.json["completionPct"] < 100
    assert (
        api(
            app,
            "POST",
            path + "/status",
            first,
            {"version": bypass_template.json["version"], "status": "ready"},
        ).status_code
        == 422
    )

    bypass_empty_removed = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": bypass_template.json["version"],
            "title": record["title"],
            "templateApplied": False,
            "removedCatalogSections": [],
            "sections": partial_sections,
        },
    )
    assert bypass_empty_removed.status_code == 422

    # Explicitly removing catalog sections narrows the working outline while keeping funder requirements enforced until authored or approved-mapped.
    removed_names = [s["name"] for s in record["sections"][1:]]
    partial_saved = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": bypass_template.json["version"],
            "title": record["title"],
            "templateApplied": False,
            "removedCatalogSections": removed_names,
            "sections": partial_sections,
        },
    )
    assert partial_saved.status_code == 200
    assert partial_saved.json["requirements"] == [s["name"] for s in record["sections"]]
    assert partial_saved.json["completionPct"] < 100
    assert partial_saved.json["missingFunderRequirements"] == removed_names

    partial_audit = api(
        app, "POST", path + "/audits", first, {"version": partial_saved.json["version"]}
    )
    assert partial_audit.status_code == 201
    assert partial_audit.json["score"] < 100
    assert partial_audit.json["missing"] == removed_names
    assert (
        api(
            app,
            "POST",
            path + "/status",
            first,
            {"version": partial_saved.json["version"], "status": "ready"},
        ).status_code
        == 422
    )

    mapped = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": partial_saved.json["version"],
            "title": record["title"],
            "removedCatalogSections": removed_names,
            "sections": partial_sections,
            "workbenchMeta": {
                "requirementMappings": [
                    {
                        "id": f"m-{idx}",
                        "requirement": name,
                        "reviewStatus": "approved",
                    }
                    for idx, name in enumerate(removed_names)
                ]
            },
        },
    )
    assert mapped.status_code == 200
    assert mapped.json["completionPct"] == 100
    assert mapped.json["missingFunderRequirements"] == []
    full_audit = api(app, "POST", path + "/audits", first, {"version": mapped.json["version"]})
    assert full_audit.status_code == 201 and full_audit.json["score"] == 100
    assert (
        api(
            app,
            "POST",
            path + "/status",
            first,
            {"version": mapped.json["version"], "status": "ready"},
        ).status_code
        == 200
    )


def test_given_missing_audit_or_over_cap_budget_when_marking_ready_then_blocked_until_healthy(
    app, identities
):
    first, _ = identities
    onboarding(app, first)
    workspace = project(app, first)
    record = attempt(app, first, workspace["id"])
    path = "/attempts/" + record["id"]

    over_cap = api(
        app,
        "PATCH",
        path,
        first,
        {
            **authored(record),
            "workbenchMeta": {
                "budgetConfig": {
                    "fundingCap": "100000",
                    "overheadPctCap": "15",
                    "overheadAmount": "20000",
                    "items": [
                        {
                            "id": "i1",
                            "description": "Hydrophone Array",
                            "quantity": "1",
                            "unitRate": "90000",
                        }
                    ],
                }
            },
        },
    )
    assert over_cap.status_code == 200
    v_over = over_cap.json["version"]

    # G2: Missing audit blocks ready.
    no_audit_ready = api(
        app, "POST", path + "/status", first, {"version": v_over, "status": "ready"}
    )
    assert no_audit_ready.status_code == 422

    # Audit passes sections, yet over-cap budget keeps task at 50% and blocks ready.
    assert api(app, "POST", path + "/audits", first, {"version": v_over}).status_code == 201
    tasks_over = api(app, "GET", path + "/tasks", first).json
    assert next(t for t in tasks_over if t["key"] == "budget")["autoCompletionPct"] == 50
    over_cap_ready = api(
        app, "POST", path + "/status", first, {"version": v_over, "status": "ready"}
    )
    assert over_cap_ready.status_code == 422

    # Exact Decimal boundary: 1500.01 on 10000 direct with 15% cap fails; 1500 on 10000 passes.
    frac_over = api(
        app,
        "PATCH",
        path,
        first,
        {
            **authored(record),
            "version": v_over,
            "workbenchMeta": {
                "budgetConfig": {
                    "fundingCap": "20000",
                    "overheadPctCap": "15",
                    "overheadAmount": "1500.01",
                    "items": [
                        {
                            "id": "i1",
                            "description": "Hydrophone Array",
                            "quantity": "1",
                            "unitRate": "10000",
                        }
                    ],
                }
            },
        },
    )
    assert frac_over.status_code == 200 and frac_over.json["budgetHealthy"] is False
    v_frac = frac_over.json["version"]
    assert api(app, "POST", path + "/audits", first, {"version": v_frac}).status_code == 201
    assert (
        api(
            app, "POST", path + "/status", first, {"version": v_frac, "status": "ready"}
        ).status_code
        == 422
    )

    # Legacy budget lines also respect fundingCap / overheadPctCap.
    legacy_over = api(
        app,
        "PATCH",
        path,
        first,
        {
            **authored(record),
            "version": v_frac,
            "budget": [{"name": "Hardware", "amountMinor": 2500000, "currency": "USD"}],
            "workbenchMeta": {
                "budgetConfig": {
                    "fundingCap": "20000",
                    "overheadPctCap": "15",
                    "overheadAmount": "0",
                    "items": [],
                }
            },
        },
    )
    assert legacy_over.status_code == 200 and legacy_over.json["budgetHealthy"] is False

    # Fix overhead within 15% exact boundary (1500 on 10000) and within cap, re-audit, verify ready & submission task.
    healthy = api(
        app,
        "PATCH",
        path,
        first,
        {
            **authored(record),
            "version": legacy_over.json["version"],
            "budget": [],
            "workbenchMeta": {
                "budgetConfig": {
                    "fundingCap": "20000",
                    "overheadPctCap": "15",
                    "overheadAmount": "1500",
                    "items": [
                        {
                            "id": "i1",
                            "description": "Hydrophone Array",
                            "quantity": "1",
                            "unitRate": "10000",
                        }
                    ],
                }
            },
        },
    )
    assert healthy.status_code == 200 and healthy.json["budgetHealthy"] is True
    v_ok = healthy.json["version"]
    assert api(app, "POST", path + "/audits", first, {"version": v_ok}).status_code == 201
    tasks_ok = api(app, "GET", path + "/tasks", first).json
    assert next(t for t in tasks_ok if t["key"] == "budget")["autoCompletionPct"] == 100
    ready = api(app, "POST", path + "/status", first, {"version": v_ok, "status": "ready"})
    assert ready.status_code == 200

    # N5: submission workplan task reaches 100% when ready and can be verified before locking.
    verified_sub = api(app, "POST", path + "/tasks/submission", first, {"status": "verified"})
    assert verified_sub.status_code == 200
    assert next(t for t in verified_sub.json if t["key"] == "submission")["status"] == "verified"


def test_given_rich_workbench_and_custom_narrative_when_exporting_word_and_pdf_then_complete(
    app, identities
):
    first, _ = identities
    onboarding(app, first)
    workspace = project(app, first)
    record = attempt(app, first, workspace["id"])
    path = "/attempts/" + record["id"]

    saved = api(
        app,
        "PATCH",
        path,
        first,
        {
            **authored(record),
            "exportNarrative": "Executive Cover Summary Highlight.",
            "workbenchMeta": {
                "pitchSlides": [
                    {"id": "s1", "title": "Slide One Impact", "bulletPoints": "50% leak cut"}
                ],
                "requirementMappings": [
                    {
                        "id": "m1",
                        "requirement": "Telemetry SLA Check",
                        "owner": "Maya",
                        "reviewStatus": "approved",
                    }
                ],
                "budgetConfig": {
                    "fundingCap": "50000",
                    "overheadPctCap": "10",
                    "overheadAmount": "2000",
                    "items": [
                        {
                            "id": "b1",
                            "description": "Acoustic Node Kit",
                            "quantity": "4",
                            "unitRate": "5000",
                        }
                    ],
                },
            },
        },
    )
    assert saved.status_code == 200
    v = saved.json["version"]
    assert api(app, "POST", path + "/audits", first, {"version": v}).status_code == 201

    docx_resp = api(app, "POST", path + "/export", first, {"version": v, "format": "word"})
    assert docx_resp.status_code == 200
    with ZipFile(BytesIO(b64decode(docx_resp.json["base64"]))) as zf:
        xml = zf.read("word/document.xml").decode("utf-8")
        assert "Executive Cover Summary Highlight." in xml
        assert "Slide One Impact" in xml
        assert "Telemetry SLA Check" in xml
        assert "Acoustic Node Kit" in xml

    pdf_resp = api(app, "POST", path + "/export", first, {"version": v, "format": "pdf"})
    assert pdf_resp.status_code == 200
    assert b64decode(pdf_resp.json["base64"]).startswith(b"%PDF-")


def test_given_staff_catalog_when_filtering_updating_or_deleting_referenced_then_safe(
    app, identities
):
    first, reviewer = identities
    onboarding(app, first)
    onboarding(app, reviewer)
    update_account(reviewer["localId"], staff=True)

    grant_id = f"clean-ocean-{uuid4().hex[:8]}"
    created_resp = api(
        app,
        "POST",
        "/staff/grants",
        reviewer,
        {
            "id": grant_id,
            "title": "Clean Ocean Pilot",
            "funder": "Nordic Blue",
            "deadline": "2026-12-30",
            "amount": "$100,000",
            "region": "Global · Europe",
            "category": "CleanTech",
            "stage": "Seed",
            "participation": "Either",
            "teamSize": "2-10",
            "summary": "Initial ocean pilot grant.",
            "requirements": ["Problem", "Solution"],
        },
    )
    assert created_resp.status_code == 201
    created = created_resp.json
    assert created["id"] == grant_id

    # G8: Substring region, Solo/Consortium matching Either, and broader q fields.
    assert any(
        r["id"] == grant_id
        for r in api(app, "GET", "/grants?region=Global&participation=Solo", first).json
    )
    assert any(r["id"] == grant_id for r in api(app, "GET", "/grants?q=CleanTech", first).json)

    # N6: PATCH /staff/grants/<id> works without redundant id in body.
    patched = api(
        app,
        "PATCH",
        f"/staff/grants/{grant_id}",
        reviewer,
        {
            "title": "Clean Ocean Pilot Updated",
            "funder": "Nordic Blue",
            "deadline": "2026-12-30",
            "amount": "$100,000",
            "region": "Global · Europe",
            "category": "CleanTech",
            "stage": "Seed",
            "participation": "Either",
            "teamSize": "2-10",
            "summary": "Updated summary.",
            "requirements": ["Problem", "Solution"],
        },
    )
    assert patched.status_code == 200 and patched.json["title"] == "Clean Ocean Pilot Updated"

    # N4: Deleting a grant referenced by an attempt returns 409 instead of 503.
    ws = project(app, first)
    ref_attempt = api(
        app,
        "POST",
        "/attempts",
        first,
        {
            "projectId": ws["id"],
            "grantId": grant_id,
            "requestKey": str(uuid4()),
            "title": "Referenced Attempt",
        },
    )
    assert ref_attempt.status_code == 201
    del_resp = api(app, "DELETE", f"/staff/grants/{grant_id}", reviewer)
    assert del_resp.status_code == 409


def test_given_multi_project_revisions_and_removed_membership_when_deleting_account_then_clean(
    app, identities
):
    first, second = identities
    acc1 = onboarding(app, first)
    acc2 = onboarding(app, second)

    # Create a shared project where first authors an attempt revision, then is removed.
    p_shared = project(app, second, "Owner Second Project")
    api(
        app,
        "POST",
        f"/projects/{p_shared['id']}/members",
        second,
        {"accountId": acc1["id"], "role": "editor"},
    )
    att = attempt(app, first, p_shared["id"], "Shared Authored Attempt")
    assert api(app, "PATCH", f"/attempts/{att['id']}", first, authored(att)).status_code == 200
    assert (
        api(app, "DELETE", f"/projects/{p_shared['id']}/members/{acc1['id']}", second).status_code
        == 204
    )

    # Also first owns another project with second as member.
    p_first = project(app, first, "Owner First Project")
    api(
        app,
        "POST",
        f"/projects/{p_first['id']}/members",
        first,
        {"accountId": acc2["id"], "role": "editor"},
    )
    attempt(app, first, p_first["id"], "Handed Off Attempt")

    deleted = api(app, "DELETE", "/auth/me", first)
    assert deleted.status_code == 200 and deleted.json["deleted"] is True


def test_given_edge_inputs_when_calling_endpoints_then_validated_and_consistent(app, identities):
    first, _ = identities
    onboarding(app, first)
    ws = project(app, first, "Edge Validation Org")
    record = attempt(app, first, ws["id"])
    path = f"/attempts/{record['id']}"

    # Unauthenticated status call returns 401 before payload parsing 415/422.
    unauth = app.test_client().post(f"/api/v1{path}/status", data="bad", content_type="text/plain")
    assert unauth.status_code == 401

    # Real NUL control byte returns 422 instead of 503; literal escaped "\\u0000" prose stays valid.
    nul_patch = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": record["version"],
            "title": "Clean\u0000Title",
            "sections": record["sections"],
        },
    )
    assert nul_patch.status_code == 422

    literal_escape_patch = api(
        app,
        "PATCH",
        path,
        first,
        {
            "version": record["version"],
            "title": "Sanitize \\u0000 sequences",
            "sections": record["sections"],
        },
    )
    assert literal_escape_patch.status_code == 200

    # Server derives priorityTag from URL structure regardless of forged priorityTag.
    bounty_resp = api(
        app,
        "POST",
        "/bounties",
        first,
        {
            "requestKey": str(uuid4()),
            "mode": "draft",
            "title": "Single Segment URL",
            "url": "https://example.org/grants",
            "note": "",
            "priorityTag": "#higher-priority",
        },
    )
    assert bounty_resp.status_code == 201 and bounty_resp.json["priorityTag"] == "#medium-priority"

    # Preferences null clears specific key while preserving sibling keys.
    p1 = api(
        app,
        "PATCH",
        "/auth/me",
        first,
        {
            "displayName": "Maya",
            "preferences": {"activeProjectId": ws["id"], "supportPromptDismissedAt": "2026-12-07"},
        },
    )
    assert p1.status_code == 200
    p2 = api(
        app,
        "PATCH",
        "/auth/me",
        first,
        {"displayName": "Maya", "preferences": {"activeProjectId": None}},
    )
    assert p2.status_code == 200
    assert "activeProjectId" not in p2.json["preferences"]
    assert p2.json["preferences"]["supportPromptDismissedAt"] == "2026-12-07"

    # Editing project clears stale profileAudit.
    audited_ws = api(
        app,
        "POST",
        f"/projects/{ws['id']}/audit",
        first,
        {
            "version": ws["version"],
            "score": 90,
            "contentSignature": "sig-v1",
            "auditedAt": "2026-12-07T00:00:00Z",
        },
    )
    assert audited_ws.status_code == 200 and audited_ws.json["profileAudit"]["score"] == 90
    edited_ws = api(
        app,
        "PATCH",
        f"/projects/{ws['id']}",
        first,
        {
            "version": ws["version"],
            "name": ws["name"],
            "description": "Updated description clears audit.",
            "region": "Global",
            "legalEntity": "Nonprofit",
            "archived": False,
        },
    )
    assert edited_ws.status_code == 200 and edited_ws.json["profileAudit"] is None

    # Restoring a prior project revision also clears any stale profileAudit.
    reaudited_ws = api(
        app,
        "POST",
        f"/projects/{ws['id']}/audit",
        first,
        {
            "version": edited_ws.json["version"],
            "score": 95,
            "contentSignature": "sig-v2",
            "auditedAt": "2026-12-07T00:05:00Z",
        },
    )
    assert reaudited_ws.status_code == 200 and reaudited_ws.json["profileAudit"]["score"] == 95
    restored_ws = api(
        app,
        "POST",
        f"/projects/{ws['id']}/revisions/1/restore",
        first,
        {"version": edited_ws.json["version"]},
    )
    assert restored_ws.status_code == 200 and restored_ws.json["profileAudit"] is None
