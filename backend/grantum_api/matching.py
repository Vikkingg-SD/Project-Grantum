import re

STOP_WORDS = frozenset(
    {
        "about",
        "across",
        "after",
        "against",
        "among",
        "based",
        "between",
        "build",
        "deliver",
        "during",
        "grants",
        "grant",
        "project",
        "public",
        "their",
        "there",
        "these",
        "those",
        "through",
        "where",
        "which",
        "while",
    }
)


def _tokens(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", text.lower()) if len(w) >= 4 and w not in STOP_WORDS]


def _lexical_score(grant_text: str, project_text: str, max_points: int) -> int:
    grant_tokens = list(dict.fromkeys(_tokens(grant_text)))
    project_tokens = set(_tokens(project_text))
    if not grant_tokens or not project_tokens:
        return 0
    hits = 0.0
    for token in grant_tokens:
        if token in project_tokens:
            hits += 1.0
        elif any(p.startswith(token[:5]) or token.startswith(p[:5]) for p in project_tokens):
            hits += 0.65
    ratio = min(1.0, hits / max(2, min(len(grant_tokens), 6)))
    return round(ratio * max_points)


def is_project_complete(project) -> bool:
    if project is None or project.archived:
        return False
    dossier = getattr(project, "dossier", None) or {}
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


def evaluate_grant_project_match(grant, project) -> dict:
    complete = is_project_complete(project)
    if project is None:
        return {
            "score": 0,
            "computedScore": None,
            "profileComplete": False,
            "projectName": None,
            "sectionComparisons": [
                {
                    "sectionTitle": "Mission & scope",
                    "grantLabel": f"{grant.funder} ({grant.title})",
                    "grantText": grant.summary,
                    "projectLabel": "Your project",
                    "projectText": "Create or select a Project Profile to compare.",
                    "status": "missing",
                }
            ],
            "eligibilityGates": [
                {
                    "rule": f"Geographic Jurisdiction ({grant.region})",
                    "status": "unknown",
                    "detail": "Create a Project Profile to review jurisdiction alignment.",
                },
                {
                    "rule": f"Award Ceiling ({grant.amount})",
                    "status": "unknown",
                    "detail": f"Grant ceiling is {grant.amount}.",
                },
                *(
                    [{"rule": crit, "status": "unknown", "detail": crit}]
                    for crit in (getattr(grant, "eligibility_criteria", None) or [])
                ),
            ],
        }

    dossier = getattr(project, "dossier", None) or {}
    p_region = str(dossier.get("region") or project.region or "").strip()
    p_entity = str(dossier.get("entityType") or project.legal_entity or "").strip()
    p_mission = str(dossier.get("mission") or project.description or "").strip()
    p_solution = str(dossier.get("solution") or project.description or "").strip()
    p_budget = str(dossier.get("budget") or "").strip()
    p_desc = (
        " ".join(
            part
            for part in (
                p_mission,
                str(dossier.get("problem") or "").strip(),
                p_solution,
                str(dossier.get("beneficiaries") or "").strip(),
                p_budget,
            )
            if part
        )
        or project.description.strip()
    )

    topic_pts = _lexical_score(
        f"{grant.title} {grant.summary} {grant.category}",
        f"{project.name} {p_desc}",
        40,
    )
    delivery_pts = _lexical_score(" ".join(grant.requirements or []), p_desc, 15)

    g_region = grant.region.split("·")[0].strip().lower()
    p_regions = [item.strip().lower() for item in p_region.split(",") if item.strip()]
    hard_gate_failed = False
    if not p_regions:
        region_pts = 0
        region_status = "missing"
        region_detail = "Set region in Project Profile."
    elif g_region == "global" or g_region in p_regions:
        region_pts = 25
        region_status = "aligned"
        region_detail = f'Project region "{p_region}" aligns with "{grant.region}".'
    elif "global" in p_regions:
        region_pts = 15
        region_status = "review"
        region_detail = f'Project lists "Global", while call targets "{grant.region}".'
    else:
        region_pts = 0
        region_status = "mismatch"
        hard_gate_failed = True
        region_detail = f'Project region "{p_region}" does not include "{grant.region}".'

    budget_status = "review"
    budget_detail = f"Grant funding window: {grant.amount}. Review against the project budget."

    entity_pts = 10 if p_entity else 0
    # The connected profile has no structured funding request. Score available criteria.
    raw_score = round((topic_pts + delivery_pts + region_pts + entity_pts) * 100 / 90)
    capped = min(39, raw_score) if hard_gate_failed else raw_score
    computed_score = capped if complete else None

    return {
        "score": computed_score or 0,
        "computedScore": computed_score,
        "profileComplete": complete,
        "projectName": project.name,
        "sectionComparisons": [
            {
                "sectionTitle": "Mission & thematic scope",
                "grantLabel": f"{grant.funder} mission ({grant.title})",
                "grantText": grant.summary,
                "projectLabel": f"Your project ({project.name})",
                "projectText": p_mission or "Not completed in Project Profile.",
                "status": "aligned" if topic_pts >= 16 else ("review" if p_mission else "missing"),
            },
            {
                "sectionTitle": "Required sections & deliverables",
                "grantLabel": "Grant requirements",
                "grantText": ", ".join(grant.requirements or []) or grant.summary,
                "projectLabel": "Your solution & delivery plan",
                "projectText": p_solution or "Not completed in Project Profile.",
                "status": "aligned"
                if delivery_pts >= 8
                else ("review" if p_solution else "missing"),
            },
            {
                "sectionTitle": "Funding & jurisdiction",
                "grantLabel": f"{grant.region} · {grant.amount}",
                "grantText": f"Region: {grant.region} · Funding: {grant.amount}",
                "projectLabel": "Your region, entity & budget",
                "projectText": (
                    f"{p_region or 'Unset'} · {p_entity or 'Unset'}"
                    + (f" · {p_budget}" if p_budget else "")
                ),
                "status": region_status
                if region_status in {"mismatch", "missing"}
                else budget_status,
            },
        ],
        "eligibilityGates": [
            {
                "rule": f"Geographic Jurisdiction ({grant.region})",
                "status": "review" if p_region else "unknown",
                "detail": region_detail,
            },
            {
                "rule": f"Award Ceiling ({grant.amount})",
                "status": "review" if (p_budget or p_desc) else "unknown",
                "detail": budget_detail,
            },
            {
                "rule": f"Submission Window ({grant.deadline})",
                "status": "review",
                "detail": f"Listed deadline: {grant.deadline}.",
            },
            {
                "rule": "Applicant Legal Entity Type",
                "status": "review" if p_entity else "unknown",
                "detail": f"Entity classification: {p_entity}"
                if p_entity
                else "Set legal entity in Project Profile.",
            },
            *(
                [{"rule": crit, "status": "review", "detail": crit}]
                for crit in (getattr(grant, "eligibility_criteria", None) or [])
            ),
        ],
    }
