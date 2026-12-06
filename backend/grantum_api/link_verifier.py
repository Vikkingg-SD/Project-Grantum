import ipaddress
import re
from collections.abc import Callable, Mapping
from typing import Any
from urllib.parse import parse_qs, urlsplit

import requests

RESERVED_TLDS = frozenset(
    {"invalid", "test", "localhost", "local", "internal", "onion", "arpa", "example"}
)
UNCONFIRMED_DOMAINS = frozenset(
    {
        "bullshit.com",
        "whatever.com",
        "fake.com",
        "asdf.com",
        "qwerty.com",
        "test.com",
        "invalid.com",
        "nonexistent.com",
        "placeholder.com",
        "unavailable.org",
        "unreachable.org",
        "deadlink.org",
    }
)
LABEL_RE = re.compile(r"^[a-z0-9-]+$", re.IGNORECASE)
TLD_RE = re.compile(r"^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$", re.IGNORECASE)
REDIRECT_PARAM_NAMES = frozenset(
    {
        "redirect",
        "url",
        "to",
        "target",
        "next",
        "dest",
        "returnurl",
        "continue",
    }
)
PUBLIC_INDEX_URL = "https://archive.org/wayback/available"


def is_valid_public_hostname(host: str) -> bool:
    clean = host.lower().rstrip(".")
    if not clean or len(clean) > 253 or "." not in clean:
        return False
    if ":" in clean or clean.startswith("["):
        return False
    try:
        ipaddress.ip_address(clean)
        return False
    except ValueError:
        pass
    labels = clean.split(".")
    if any(not label or len(label) > 63 or not LABEL_RE.match(label) for label in labels):
        return False
    if any(label.startswith("-") or label.endswith("-") for label in labels):
        return False
    tld = labels[-1]
    return bool(TLD_RE.match(tld) and tld not in RESERVED_TLDS)


def is_unconfirmed_domain(host: str) -> bool:
    clean = host.lower().rstrip(".")
    return any(clean == domain or clean.endswith(f".{domain}") for domain in UNCONFIRMED_DOMAINS)


def classify_url_priority(url: str) -> tuple[str, str]:
    parsed = urlsplit(url)
    segments = [part for part in parsed.path.split("/") if part]
    if len(segments) >= 2:
        return "higher", "#higher-priority"
    return "medium", "#medium-priority"


def normalize_and_validate_public_url(value: str, depth: int = 0) -> tuple[str | None, str | None]:
    trimmed = value.strip() if isinstance(value, str) else ""
    if (
        not trimmed
        or len(trimmed) > 2048
        or any(ch.isspace() or ch == "\\" or ord(ch) < 32 for ch in trimmed)
    ):
        return None, "Enter a full HTTPS source URL without sign-in details."
    try:
        parsed = urlsplit(trimmed)
        host = (parsed.hostname or "").lower().rstrip(".")
        port = parsed.port
    except ValueError:
        return None, "Enter a full HTTPS source URL without sign-in details."
    if (
        parsed.scheme != "https"
        or not host
        or parsed.username
        or parsed.password
        or port not in (None, 443)
    ):
        return None, "Enter a full HTTPS source URL without sign-in details."
    if not is_valid_public_hostname(host) or is_unconfirmed_domain(host):
        return None, "This domain cannot be confirmed as a reachable public funding source."

    query_params = parse_qs(parsed.query, keep_blank_values=False)
    for param_name, values in query_params.items():
        if param_name.lower() not in REDIRECT_PARAM_NAMES:
            continue
        for candidate in values:
            cand = candidate.strip()
            if re.match(r"^(?:[a-z][a-z0-9+.-]*:|//)", cand, re.IGNORECASE):
                if depth >= 2:
                    return (
                        None,
                        "Redirect chain is too deep or points to an unconfirmed destination.",
                    )
                inner, err = normalize_and_validate_public_url(cand, depth + 1)
                if not inner:
                    return None, err
                return inner, None

    normalized = parsed._replace(fragment="").geturl()
    return normalized, None


def verify_public_source_url(
    url: str,
    *,
    fetcher: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    normalized, error = normalize_and_validate_public_url(url)
    if not normalized:
        return {
            "status": "blocked",
            "confirmed": False,
            "normalizedUrl": None,
            "priority": "medium",
            "priorityTag": "#medium-priority",
            "badgeLabel": "Link unconfirmed",
            "message": error or "Enter a public HTTPS source link.",
        }

    priority, priority_tag = classify_url_priority(normalized)
    confirmed = False
    request_index = fetcher or requests.get
    # Treat the submitted URL as lookup data. The API only connects to the index.
    try:
        result = request_index(
            PUBLIC_INDEX_URL,
            params={"url": normalized},
            timeout=3.0,
            allow_redirects=False,
        )
        if result.status_code == 200:
            raw_headers = getattr(result, "headers", None)
            if isinstance(raw_headers, Mapping):
                cl = raw_headers.get("Content-Length") or raw_headers.get("content-length")
                if cl and int(cl) > 262_144:
                    raise ValueError("Index response too large")
            raw_body = getattr(result, "content", None)
            if isinstance(raw_body, (bytes, bytearray)) and len(raw_body) > 262_144:
                raise ValueError("Index response too large")
            closest = (result.json().get("archived_snapshots") or {}).get("closest") or {}
            confirmed = closest.get("available") is True
    except (requests.RequestException, OSError, ValueError, AttributeError):
        pass

    if confirmed:
        return {
            "status": "confirmed",
            "confirmed": True,
            "normalizedUrl": normalized,
            "priority": priority,
            "priorityTag": priority_tag,
            "badgeLabel": f"Link confirmed | {priority} priority",
            "message": f"Link confirmed | {priority} priority ({priority_tag}).",
        }
    return {
        "status": "unconfirmed",
        "confirmed": False,
        "normalizedUrl": normalized,
        "priority": priority,
        "priorityTag": priority_tag,
        "badgeLabel": f"Correct format, unconfirmed | {priority} priority",
        "message": f"Correct format, unconfirmed | {priority} priority.",
    }
