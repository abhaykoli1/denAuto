"""Input normalisation (port of src/lib/validation.ts)."""

from __future__ import annotations

import re
import unicodedata

PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128


def normalize_phone(value) -> str | None:
    if not isinstance(value, str):
        return None
    digits = re.sub(r"[\s\-().]", "", value)
    if digits.startswith("+91"):
        digits = digits[3:]
    elif len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits if re.fullmatch(r"[6-9]\d{9}", digits) else None


def normalize_name(value) -> str | None:
    if not isinstance(value, str):
        return None
    name = unicodedata.normalize("NFKC", re.sub(r"\s+", " ", value)).strip()
    if len(name) < 2 or len(name) > 60:
        return None
    if re.search(r"[<>\x00-\x1f\x7f]", name):
        return None
    return name


def is_valid_password(password: str) -> bool:
    return PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH


def parse_id(value) -> int | None:
    if isinstance(value, bool):
        return None
    text = str(value).strip() if isinstance(value, (int, str)) else ""
    if not re.fullmatch(r"\d{1,9}", text):
        return None
    parsed = int(text)
    return parsed if parsed > 0 else None


def clean_note(value, max_length: int = 120) -> str | None:
    if not isinstance(value, str):
        return None
    note = re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", value)).strip()[:max_length]
    return note or None


def clean_text(value, max_length: int = 200) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"[\x00-\x1f\x7f<>]", " ", value).strip()[:max_length]


def parse_rupees_to_paise(value) -> int | None:
    """'500', '₹1,250.50' -> paise int, never via float. None if invalid."""
    if isinstance(value, (int,)) and not isinstance(value, bool):
        return value * 100 if value >= 0 else None
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if cleaned.startswith("₹"):
        cleaned = cleaned[1:].strip()
    cleaned = cleaned.replace(",", "")
    m = re.fullmatch(r"(\d{1,9})(?:\.(\d{1,2}))?", cleaned)
    if not m:
        return None
    return int(m.group(1)) * 100 + int((m.group(2) or "").ljust(2, "0") or 0)


def valid_idempotency_key(value) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_\-]{8,100}", value) is not None


def client_ip(headers) -> str | None:
    for name in ("x-forwarded-for", "x-real-ip"):
        raw = headers.get(name)
        if raw:
            return raw.split(",")[0].strip()[:64] or None
    return None
