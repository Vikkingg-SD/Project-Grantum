import ipaddress
import re
import socket
from collections.abc import Callable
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
REDIRECT_PARAM_NAMES = (
    "redirect",
    "url",
    "to",
    "target",
    "next",
    "dest",
    "returnUrl",
    "continue",
)
PARKING_MARKERS = (
    "domain is for sale",
    "buy this domain",
    "domain parked",
    "sedoparking",
    "hugedomains",
    "afternic.com",
)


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
    parsed = urlsplit(trimmed)
    host = (parsed.hostname or "").lower().rstrip(".")
    if (
        parsed.scheme != "https"
        or not host
        or parsed.username
        or parsed.password
        or parsed.port not in (None, 443)
    ):
        return None, "Enter a full HTTPS source URL without sign-in details."
    if not is_valid_public_hostname(host) or is_unconfirmed_domain(host):
        return None, "This domain cannot be confirmed as a reachable public funding source."

    query_params = parse_qs(parsed.query, keep_blank_values=False)
    for key in REDIRECT_PARAM_NAMES:
        for candidate in query_params.get(key, []):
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


def _all_resolved_ips_global(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        raw_ip = info[4][0].split("%", 1)[0]
        try:
            addr = ipaddress.ip_address(raw_ip)
        except ValueError:
            return False
        if not addr.is_global:
            return False
    return True


def verify_public_source_url(
    url: str,
    *,
    fetcher: Callable[..., Any] | None = None,
    ip_checker: Callable[[str], bool] | None = None,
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
    check_ip = ip_checker or _all_resolved_ips_global
    host = (urlsplit(normalized).hostname or "").lower().rstrip(".")
    if not check_ip(host):
        return {
            "status": "unconfirmed",
            "confirmed": False,
            "normalizedUrl": normalized,
            "priority": priority,
            "priorityTag": priority_tag,
            "badgeLabel": f"Correct format, unconfirmed | {priority} priority",
            "message": f"Correct format, unconfirmed | {priority} priority. Could not confirm public IP/index.",
        }

    request_fn = fetcher or requests.get
    current = normalized
    confirmed = False
    for _ in range(4):
        try:
            resp = request_fn(
                current,
                timeout=3.5,
                allow_redirects=False,
                stream=True,
                headers={"User-Agent": "GrantumSourceVerifier/1.0"},
            )
        except (requests.RequestException, OSError, ValueError):
            break
        status_code = getattr(resp, "status_code", 0)
        if status_code in {301, 302, 303, 307, 308}:
            location = (getattr(resp, "headers", {}) or {}).get("Location", "").strip()
            if not location:
                break
            next_url, _err = normalize_and_validate_public_url(location)
            if not next_url:
                break
            next_host = (urlsplit(next_url).hostname or "").lower().rstrip(".")
            if not check_ip(next_host):
                break
            current = next_url
            continue
        if 200 <= status_code < 400:
            sample = ""
            try:
                content = getattr(resp, "content", None)
                if isinstance(content, (bytes, bytearray)):
                    sample = content[:16384].decode("utf-8", errors="ignore").lower()
                elif hasattr(resp, "text"):
                    sample = str(resp.text)[:16384].lower()
            except (TypeError, ValueError, UnicodeDecodeError):
                sample = ""
            if not any(marker in sample for marker in PARKING_MARKERS):
                confirmed = True
        break

    if not confirmed:
        try:
            wb = request_fn(
                f"https://archive.org/wayback/available?url={normalized}",
                timeout=3.0,
                allow_redirects=False,
            )
            if getattr(wb, "status_code", 0) == 200:
                data = wb.json()
                closest = (data.get("archived_snapshots") or {}).get("closest") or {}
                if closest.get("available") is True:
                    confirmed = True
        except (requests.RequestException, OSError, ValueError):
            confirmed = False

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
