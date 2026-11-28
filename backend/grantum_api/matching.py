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


def _parse_dollar_range(text: str) -> tuple[float, float] | None:
    matches = re.findall(r"\$\s*(\d+(?:[.,]\d+)?)\s*([km])?", text, re.IGNORECASE)
    if not matches:
        return None
    values: list[float] = []
    for raw_num, suffix in matches:
        try:
            num = float(raw_num.replace(",", ""))
        except ValueError:
            continue
        low = suffix.lower()
        if low == "k":
            num *= 1_000
        elif low == "m":
            num *= 1_000_000
        if num > 0:
            values.append(num)
    if not values:
        return None
    return min(values), max(values)


def is_project_complete(project) -> bool:
    return bool(
        project is not None
        and not project.archived
        and project.name.strip()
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
            ],
        }

    p_region = project.region.strip()
    p_entity = project.legal_entity.strip()
    p_desc = project.description.strip()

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

    grant_range = _parse_dollar_range(grant.amount)
    budget_range = _parse_dollar_range(p_desc)
    if grant_range and budget_range:
        g_min, g_max = grant_range
        req = budget_range[0]
        if g_min * 0.5 <= req <= g_max * 1.15:
            budget_pts = 10
            budget_status = "aligned"
            budget_detail = f"Budget figure fits within {grant.amount}."
        elif req > g_max * 1.5:
            budget_pts = 0
            budget_status = "mismatch"
            hard_gate_failed = True
            budget_detail = f"Budget figure exceeds {grant.amount} ceiling."
        else:
            budget_pts = 5
            budget_status = "review"
            budget_detail = f"Budget near edge of {grant.amount}."
    else:
        budget_pts = 5 if p_desc else 0
        budget_status = "review" if p_desc else "missing"
        budget_detail = f"Grant funding window: {grant.amount}."

    entity_pts = 10 if p_entity else 0
    raw_score = max(0, min(100, topic_pts + delivery_pts + region_pts + budget_pts + entity_pts))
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
                "projectText": p_desc or "Not completed in Project Profile.",
                "status": "aligned" if topic_pts >= 16 else ("review" if p_desc else "missing"),
            },
            {
                "sectionTitle": "Required sections & deliverables",
                "grantLabel": "Grant requirements",
                "grantText": ", ".join(grant.requirements or []) or grant.summary,
                "projectLabel": "Your project details",
                "projectText": p_desc or "Not completed in Project Profile.",
                "status": "aligned" if delivery_pts >= 8 else ("review" if p_desc else "missing"),
            },
            {
                "sectionTitle": "Funding & jurisdiction",
                "grantLabel": f"{grant.region} · {grant.amount}",
                "grantText": f"Region: {grant.region} · Funding: {grant.amount}",
                "projectLabel": "Your region & legal entity",
                "projectText": f"{p_region or 'Unset'} · {p_entity or 'Unset'}",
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
                "status": "review" if p_desc else "unknown",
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
        ],
    }
