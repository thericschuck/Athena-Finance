"""Vercel Python Function: scheduled FinTS bank sync, triggered by Vercel Cron (see
vercel.json). Runs natively on Vercel (no subprocess spawning needed here, unlike the local
Node sidecar under scripts/fints/) because Vercel's Python runtime can install `fints`
directly (see /requirements.txt).

Auth: shared secret via `Authorization: Bearer <CRON_SECRET>`, matching every other cron
route in this app.

Connections (per user, see docs/fints-verbindungen.md): the FinTS credentials live encrypted in
`bank_connections` (AES-256-GCM, format iv:authTag:ciphertext, key derived from ENCRYPTION_KEY exactly
as in src/lib/encryption.ts). This function loads them itself with the service role and decrypts them
in memory; credentials never travel through an HTTP request body. Fallback: the legacy global login
from FINTS_URL/BLZ/USERNAME/PIN is used ONLY for BANK_SYNC_USER_ID and ONLY while that user has no
connection of their own.
  ?user=<uuid>  sync just this user (manual sync; the Node route has authenticated the user).
  (none)        sync every user that has a connection, plus the env user without one (cron).

Query flags (this endpoint serves both the cron and the UI's manual sync):
  ?sca=1   allow waiting for a SecureGo plus approval (manual sync only — the cron has
           nobody to approve, so it aborts with skippedReason "sca_required" instead).
  ?full=1  request the full history instead of the SCA-exempt 90-day window. Implies an
           approval, so only meaningful together with ?sca=1.

SCA: the python-fints client state (Kundensystem-ID) is persisted in `fints_client_state`,
shared with the local sidecar under scripts/fints/ via an identical bank_key(). That is what
makes PSD2's 90-day exemption apply — without it the bank treats every sync as a new access
and demands an app approval each time.

IMPORTANT — external_id parity: transactions are deduplicated in Postgres by
(user_id, external_id), built the same way as scripts/fints/index.ts's buildExternalId() /
the local sidecar path, so the same transaction synced from either place collapses to one
row. That hash embeds the amount using JS's Number-to-string rules (no trailing ".0" for
whole numbers) — see js_number_str() below. If this ever drifts from the TS implementation,
worst case is a harmless duplicate row, not data loss.

IMPORTANT — bank-side risk: this runs from Vercel's IP ranges instead of your home network.
Some banks' fraud heuristics react to a sudsen new source IP for PIN/TAN access. Watch the
first few scheduled runs (Vercel function logs) before trusting this unattended.
"""

import base64
import datetime as _dt
import hashlib
import hmac
import json
import os
import re
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

import requests
from fints.client import FinTS3PinTanClient, NeedTANResponse
from fints.exceptions import FinTSClientPINError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# ── Config ───────────────────────────────────────────────────────────────────────

LOOKBACK_DAYS = 14  # wider than the schedule interval; dedup makes overlap harmless

# PSD2 (Art. 10 RTS) exempts account information for the last 90 days from a fresh strong
# authentication, provided the bank recognises the access — which requires the persisted
# client state below. A manual sync therefore defaults to this window too; only an explicit
# ?full=1 goes further back, and that always costs an app approval.
SCA_FREE_LOOKBACK_DAYS = 90
FULL_HISTORY_START = _dt.date(2000, 1, 1)

# Decoupled SCA polling budget, trimmed to comfortably fit Vercel's function timeout
# (see vercel.json's functions.maxDuration for this file).
WAIT_BEFORE_FIRST_POLL = 2.0
WAIT_BETWEEN_POLLS = 4.0
MAX_POLLS = 60  # ~4 minutes worst case

# ── Category rules — ported 1:1 from src/lib/fints/categorize.ts ─────────────────
_CATEGORY_RULES = [
    ("Lebensmittel", [
        r"\b(rewe|edeka|aldi|lidl|penny|netto|kaufland|norma|tegut|bio\s?company|denn?s|basic|dm\s?markt|rossmann|müller)\b",
        r"\b(supermarkt|lebensmittel|bäckerei|metzger|fleisch|obst|gemüse)\b",
    ]),
    ("Restaurant & Café", [
        r"\b(restaurant|bistro|café|cafe|imbiss|mcdonalds|mc\s?donalds|burger\s?king|subway|kfc|pizza|lieferando|lieferheld|just\s?eat|uber\s?eats|wolt|doordash)\b",
        r"\b(gaststätte|gasthof|wirtshaus|brauerei|kantine)\b",
    ]),
    ("Transport", [
        r"\b(db\s?bahn|deutsche\s?bahn|bvg|mvv|hvv|vvs|rnv|üstra|s-bahn|u-bahn|stadtbahn|nahverkehr|ticket|fahrkarte)\b",
        r"\b(uber|lyft|taxi|mietwagen|sixt|hertz|avis|europcar|flinkster|share\s?now|miles|cambio)\b",
        r"\b(lufthansa|eurowings|ryanair|easyjet|wizz\s?air|condor|tuifly|flug|airline|airport|flughafen)\b",
    ]),
    ("Tanken & Auto", [
        r"\b(shell|aral|bp|esso|total|jet\s?tankstelle|tankstelle|tanken|tank\s?&\s?rast)\b",
        r"\b(adac|tuev|kfz|werkstatt|autohaus|reifendienst|parkhaus|parkschein|parken)\b",
    ]),
    ("Streaming & Medien", [
        r"\b(netflix|amazon\s?prime|disney\+|disney\s?plus|spotify|apple\s?music|deezer|tidal|youtube\s?premium|sky\s?ticket|joyn|zdf|ard\s?mediathek|maxdome)\b",
        r"\b(kindle|audible|ebook|buch|zeitung|magazin|spiegel|zeit\s?abo|faz)\b",
    ]),
    ("Software & Tech", [
        r"\b(adobe|microsoft|google|apple|icloud|dropbox|github|slack|notion|figma|canva|1password|lastpass)\b",
        r"\b(hosting|domain|server|cloud|saas|software|app\s?store|play\s?store|steam)\b",
    ]),
    ("Miete & Wohnen", [
        r"\b(miete|warmmiete|kaltmiete|nebenkosten|hausgeld|mietkaution|wohnungsgeld)\b",
        r"\b(strom|gas|wasser|heizung|enercity|enbw|e\.on|rwe|vattenfall|stadtwerke|netze|fernwärme)\b",
        r"\b(internet|dsl|glasfaser|telekom|vodafone|o2|1&1|unitymedia|kabel\s?deutschland)\b",
    ]),
    ("Versicherung", [
        r"\b(versicherung|assurance|allianz|huk|axa|ergo|generali|zurich|debeka|signal\s?iduna|dak|aok|tkk|barmer|techniker\s?krankenkasse)\b",
        r"\b(krankenversicherung|haftpflicht|hausrat|kfz-versicherung|lebensversicherung|unfallversicherung|rechtsschutz)\b",
    ]),
    ("Gehalt & Einkommen", [
        r"\b(gehalt|lohn|entgelt|vergütung|honorar|rente|pension|arbeitslosengeld|kindergeld|elterngeld|bafög)\b",
        r"\b(gutschrift\s*gehalt|gehaltseingang|lohneingang)\b",
    ]),
    ("Gesundheit", [
        r"\b(apotheke|arzt|zahnarzt|krankenhaus|klinik|physiotherapie|optiker|hörakustik|medikament|rezept)\b",
        r"\b(fitnessstudio|mcfit|fitx|john\s?reed|clever\s?fit|sport\s?studio|gym)\b",
    ]),
    ("Shopping", [
        r"\b(amazon|zalando|about\s?you|otto|zara|h&m|primark|c&a|peek\s?&\s?cloppenburg|esprit|s\.oliver|bonprix|tchibo|ikea|obi|bauhaus|hornbach|mediamarkt|saturn|ebay|paypal)\b",
        r"\b(onlineshop|versandhandel|kleidung|schuhe|mode|haushalt|möbel|elektro)\b",
    ]),
    ("Bildung", [
        r"\b(schulgeld|studienbeitrag|seminargebühr|kurs|weiterbildung|udemy|coursera|duolingo|volkshochschule|vhs)\b",
        r"\b(bücher|bücherei|bibliothek|lehrmittel)\b",
    ]),
    ("Reisen & Urlaub", [
        r"\b(hotel|hostel|airbnb|booking\.com|trivago|expedia|holidaycheck|reisebüro|tui|alltours|neckermann|fti)\b",
        r"\b(urlaub|reise|ferien|sightseeing|museum|zoo|freizeitpark)\b",
    ]),
    ("Sparen & Anlegen", [
        r"\b(sparplan|sparrate|spareinlage|festgeld|tagesgeld|depot|fonds|etf|aktien|wertpapier|dividende|trade\s?republic|comdirect|ing\s?diba|dkb)\b",
    ]),
    ("Überweisung", [
        r"\b(überweisung|überweisu|sepa|gutschrift|lastschrift|dauerauftrag|standing\s?order)\b",
    ]),
]
_CATEGORY_RULES_COMPILED = [
    (name, [re.compile(p, re.IGNORECASE) for p in patterns])
    for name, patterns in _CATEGORY_RULES
]


def categorize(text):
    if not text:
        return None
    for name, patterns in _CATEGORY_RULES_COMPILED:
        for pattern in patterns:
            if pattern.search(text):
                return name
    return None


def js_number_str(n):
    """Match JS's Number.prototype.toString(): no trailing '.0' for whole numbers."""
    f = float(n)
    if f == int(f):
        return str(int(f))
    return repr(f)


def build_external_id(iban, bank_reference, value_date, amount, description):
    # Mirrors src/lib/fints/index.ts's buildExternalId: prefer the bank's own reference
    # (stable across re-fetches) over hashing the free-text purpose (observed to change
    # between syncs of the same posting, which duplicated transactions downstream).
    if bank_reference:
        raw = f"{iban}|ref|{bank_reference}"
    else:
        raw = f"{iban}|{value_date}|{js_number_str(amount)}|{(description or '')[:100]}"
    return base64.b64encode(raw.encode("utf-8")).decode("ascii")


# ── Supabase REST helpers (no supabase-py dependency needed) ─────────────────────

def supabase_headers(prefer=None):
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    return headers


def upsert_transactions(base_url, rows):
    if not rows:
        return 0, 0
    resp = requests.post(
        f"{base_url}/rest/v1/bank_transactions?on_conflict=user_id,external_id",
        headers=supabase_headers("resolution=ignore-duplicates,return=representation"),
        json=rows,
        timeout=60,
    )
    resp.raise_for_status()
    imported = len(resp.json())
    return imported, len(rows) - imported


def upsert_balances(base_url, rows):
    if not rows:
        return
    resp = requests.post(
        f"{base_url}/rest/v1/bank_balance?on_conflict=user_id,account_iban",
        headers=supabase_headers("resolution=merge-duplicates,return=minimal"),
        json=rows,
        timeout=60,
    )
    resp.raise_for_status()


def bank_key(blz, user):
    """Stable per-login key for fints_client_state.

    MUST stay identical to bank_key() in scripts/fints/fints_sync.py — the local sidecar and
    this function share one row per bank login. If the two ever drift apart, each execution
    path keeps its own state and every switch between them costs an extra app approval.
    """
    return hashlib.sha256(f"{blz}:{user}".encode("utf-8")).hexdigest()[:32]


def load_client_state(base_url, user_id, key):
    """Fetch the persisted python-fints state blob, or None. Best-effort: a failure here
    just means this run needs an app approval, which is better than not syncing at all."""
    try:
        resp = requests.get(
            f"{base_url}/rest/v1/fints_client_state",
            headers=supabase_headers(),
            params={"user_id": f"eq.{user_id}", "bank_key": f"eq.{key}", "select": "state_blob"},
            timeout=30,
        )
        resp.raise_for_status()
        rows = resp.json()
        if rows and rows[0].get("state_blob"):
            return base64.b64decode(rows[0]["state_blob"])
    except Exception as exc:  # noqa: BLE001
        print(f"[fints] Client-Zustand nicht ladbar: {exc}")
    return None


def save_client_state(base_url, user_id, key, blob, label, sca_performed):
    """Persist the state for the next run. `last_sca_at` is only stamped when an approval
    actually happened, so the 90-day countdown reflects reality rather than the last sync."""
    if not blob:
        return
    row = {
        "user_id": user_id,
        "bank_key": key,
        "bank_label": label,
        "state_blob": base64.b64encode(blob).decode("ascii"),
        "sca_required_since": None,
        "updated_at": _dt.datetime.now(_dt.timezone.utc).isoformat(),
    }
    if sca_performed:
        row["last_sca_at"] = row["updated_at"]
    try:
        resp = requests.post(
            f"{base_url}/rest/v1/fints_client_state?on_conflict=user_id,bank_key",
            headers=supabase_headers("resolution=merge-duplicates,return=minimal"),
            json=[row],
            timeout=30,
        )
        resp.raise_for_status()
    except Exception as exc:  # noqa: BLE001
        # Non-fatal: transactions are already stored; this only costs the next run an approval.
        print(f"[fints] Client-Zustand nicht speicherbar: {exc}")


def mark_sca_required(base_url, user_id, key):
    """Record that an unattended run stopped because the bank wants an approval, so the
    /bank page can prompt for one manual sync."""
    try:
        requests.patch(
            f"{base_url}/rest/v1/fints_client_state",
            headers=supabase_headers("return=minimal"),
            params={"user_id": f"eq.{user_id}", "bank_key": f"eq.{key}"},
            json={"sca_required_since": _dt.datetime.now(_dt.timezone.utc).isoformat()},
            timeout=30,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[fints] sca_required_since nicht setzbar: {exc}")


# ── Connections (bank_connections + env fallback) ────────────────────────────────

class NoConnection(RuntimeError):
    """The user has neither a connection of their own nor is the env user."""


def decrypt_secret(ciphertext):
    """AES-256-GCM, compatible with src/lib/encryption.ts: key = sha256(ENCRYPTION_KEY),
    ciphertext = base64(iv):base64(authTag):base64(encrypted). Never log the result."""
    raw = os.environ.get("ENCRYPTION_KEY")
    if not raw:
        raise RuntimeError("ENCRYPTION_KEY ist nicht gesetzt")
    parts = ciphertext.split(":")
    if len(parts) != 3:
        raise ValueError("Ungültiges Chiffretext-Format")
    iv, tag, enc = (base64.b64decode(p) for p in parts)
    key = hashlib.sha256(raw.encode("utf-8")).digest()
    # cryptography expects ciphertext || tag
    return AESGCM(key).decrypt(iv, enc + tag, None).decode("utf-8")


def env_profile():
    """The legacy global login, or None if the env is incomplete."""
    url = (os.environ.get("FINTS_URL") or "").strip()
    blz = re.sub(r"\D", "", os.environ.get("FINTS_BLZ") or "")
    user = (os.environ.get("FINTS_USERNAME") or "").strip()
    pin = (os.environ.get("FINTS_PIN") or "").strip()
    if not (url and len(blz) == 8 and user and pin):
        return None
    return {
        "connection_id": None, "source": "env",
        "label": os.environ.get("FINTS_LABEL") or "Raiffeisenbank",
        "url": url, "blz": blz, "user": user, "pin": pin,
        "product_id": os.environ.get("FINTS_PRODUCT_ID") or None,
    }


# Bank messages of the current FinTS run (reset per bank login by watch_bank_messages). A plain module
# global is enough: every caller handles exactly one login at a time.
BANK_MESSAGES = []

# Codes that only say "all fine" or describe the normal SCA flow; they would bury the real reason.
_ROUTINE_CODES = {"3050", "3060", "3076", "3920", "3955", "3956"}


def watch_bank_messages(client):
    """Records every warning/error code (3xxx/9xxx) the bank sends, including the dialog init.
    python-fints logs nothing during the init (internal_send=True) and turns many failures into a bare
    FinTSDialogInitError("Authentication data wrong?") - without this, the bank's own reason is lost."""
    BANK_MESSAGES.clear()
    original = client._process_response

    def recording(dialog, segment, response):
        code = str(getattr(response, "code", "") or "")
        if code[:1] in ("3", "9") and code not in _ROUTINE_CODES:
            entry = f"{code} {str(getattr(response, 'text', '') or '').strip()}".strip()
            if entry not in BANK_MESSAGES:
                BANK_MESSAGES.append(entry)
        return original(dialog, segment, response)

    client._process_response = recording


def pin_rejected_text():
    """The PIN error with the bank's own codes: 9931/9942 (PIN/Kennung falsch, gesperrt) need different action."""
    base = "PIN oder Benutzerkennung wurden von der Bank abgelehnt."
    return f"{base} Bank meldet: {'; '.join(BANK_MESSAGES[-5:])}" if BANK_MESSAGES else base


def describe_fints_error(exc):
    """'<Typ>: <Text> | Ursache: ... | Bank meldet: 9931 ...' - the cause chain plus the bank's codes."""
    parts = [f"{type(exc).__name__}: {exc}"]
    cause, depth = exc.__cause__ or exc.__context__, 0
    while cause is not None and depth < 3:
        parts.append(f"Ursache: {type(cause).__name__}: {cause}")
        cause, depth = cause.__cause__ or cause.__context__, depth + 1
    if BANK_MESSAGES:
        parts.append("Bank meldet: " + "; ".join(BANK_MESSAGES[-5:]))
    return " | ".join(parts)


def choose_tan_medium(media, wanted, current):
    """Pure choice of the TAN medium name from the bank's list (HKTAB).
    media: [(name, status_code)] with status '1' = aktiv. wanted: name from bank_connections.tan_medium,
    current: name restored from the client state. Returns (name or None, error or None).
    Order: an exact (case-insensitive) match of wanted, then of current; then the only active medium;
    then the only medium at all. Several candidates and no match -> error listing the names, so the user
    can enter the exact one (a free text like "pushTAN" is NOT a device name)."""
    names = [n for n, _ in media if n]
    if not names:
        return (wanted or None), None
    for cand in (wanted, current):
        if cand:
            hit = next((n for n in names if n.casefold() == cand.strip().casefold()), None)
            if hit:
                return hit, None
    active = [n for n, s in media if n and s == "1"]
    if len(active) == 1:
        return active[0], None
    if len(names) == 1:
        return names[0], None
    shown = ", ".join(f"\u201e{n}\u201c" for n in (active or names))
    hint = f" (\u201e{wanted}\u201c ist keins davon)" if wanted else ""
    return None, (f"Die Bank verlangt den Namen des TAN-Ger\u00e4ts{hint}. Bitte in den Einstellungen bei der "
                  f"Bankverbindung als TAN-Medium eintragen: {shown}")


def resolve_tan_medium(client, wanted, log):
    """Sets client.selected_tan_medium to the device name the bank expects.
    Banks like the Sparkasse (pushTAN 2.0: description_required=MUST, several media) reject the dialog
    with 9010 if the HKTAN medium name is missing or wrong. Only when the bank requires a medium, the
    list is fetched once with HKTAB (no TAN needed). A failure of the HKTAB lookup falls back to the
    configured name. Raises when the bank refuses the TAN-mechanism dialog, RuntimeError when the choice is ambiguous."""
    wanted = (wanted or "").strip()
    current = client.selected_tan_medium
    # No try around this: if the bank refuses this first dialog, continuing only hides the reason. python-fints
    # then holds a blocked PIN ("Refusing to use PIN after block") or the one-step mechanism 999, which the
    # main dialog cannot leave ("Cannot change TAN mechanism with a standing dialog") - both surface there
    # as a bare FinTSDialogInitError("Authentication data wrong?").
    if not client.get_current_tan_mechanism():
        client.fetch_tan_mechanisms()
    try:
        required = client.is_tan_media_required()
    except Exception as exc:  # noqa: BLE001 - lookup is best effort
        log(f"TAN-Verfahren nicht ermittelbar ({type(exc).__name__}), nutze eingetragenes TAN-Medium.")
        required = None
    if required is False:
        return
    if required is None:
        if wanted:
            client.selected_tan_medium = wanted
        return
    try:
        _usage, media_list = client.get_tan_media()
        media = [(getattr(m, "tan_medium_name", None),
                  str(getattr(getattr(m, "status", None), "value", getattr(m, "status", "")) or ""))
                 for m in media_list]
    except Exception as exc:  # noqa: BLE001
        log(f"TAN-Medien nicht abrufbar ({type(exc).__name__}), nutze eingetragenes TAN-Medium.")
        if wanted:
            client.selected_tan_medium = wanted
        return
    name, error = choose_tan_medium(media, wanted, current)
    if error:
        raise RuntimeError(error)
    if name:
        if name != wanted:
            log(f"TAN-Medium automatisch gew\u00e4hlt: \u201e{name}\u201c.")
        client.selected_tan_medium = name


def load_db_profiles(base_url, user_id=None):
    """Decrypted connections from bank_connections as {user_id: [profile, ...]}.
    A missing table (migration not applied yet) counts as 'no connections'; any other
    error is raised so a DB problem never silently falls back to the env login."""
    params = {"select": "id,user_id,label,blz,fints_url,username_enc,pin_enc,tan_medium"}
    if user_id:
        params["user_id"] = f"eq.{user_id}"
    resp = requests.get(f"{base_url}/rest/v1/bank_connections", headers=supabase_headers(), params=params, timeout=30)
    if resp.status_code == 404:
        return {}
    resp.raise_for_status()
    out = {}
    for row in resp.json():
        try:
            profile = {
                "connection_id": row["id"], "source": "db", "label": row["label"],
                "url": row["fints_url"], "blz": row["blz"],
                "user": decrypt_secret(row["username_enc"]), "pin": decrypt_secret(row["pin_enc"]),
                "product_id": os.environ.get("FINTS_PRODUCT_ID") or None,
                "tan_medium": row.get("tan_medium"),
            }
        except Exception:  # noqa: BLE001 - never include the cause: it could echo ciphertext
            raise RuntimeError(
                f"Bankverbindung \u201e{row.get('label')}\u201c konnte nicht entschlüsselt werden "
                "(ENCRYPTION_KEY geändert?). Bitte neu eintragen."
            ) from None
        out.setdefault(row["user_id"], []).append(profile)
    return out


def plan_targets(base_url, user_id=None):
    """List of (supabase_user_id, profile) to sync."""
    env_user = (os.environ.get("BANK_SYNC_USER_ID") or "").strip()
    if user_id:
        db = load_db_profiles(base_url, user_id).get(user_id, [])
        if db:
            return [(user_id, p) for p in db]
        envp = env_profile()
        if envp and env_user == user_id:
            return [(user_id, envp)]
        raise NoConnection("Für dieses Konto ist keine Bankverbindung hinterlegt.")
    targets = []
    db_all = load_db_profiles(base_url)
    for uid, profiles in db_all.items():
        targets.extend((uid, p) for p in profiles)
    if env_user and env_user not in db_all:
        envp = env_profile()
        if envp:
            targets.append((env_user, envp))
    return targets


def record_connection_result(base_url, user_id, profile, error):
    """Best-effort status for the settings page. `error` is None on success."""
    if not profile.get("connection_id"):
        return
    patch = {"last_error": None, "last_sync_at": _dt.datetime.now(_dt.timezone.utc).isoformat()}
    if error is not None:
        patch = {"last_error": str(error).replace(profile.get("pin") or "\0", "***")[:300]}
    try:
        requests.patch(
            f"{base_url}/rest/v1/bank_connections",
            headers=supabase_headers("return=minimal"),
            params={"id": f"eq.{profile['connection_id']}", "user_id": f"eq.{user_id}"},
            json=patch, timeout=30,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[fints] Verbindungsstatus nicht setzbar: {type(exc).__name__}")


# ── FinTS ──────────────────────────────────────────────────────────────────────

class ScaRequired(RuntimeError):
    """The bank wants a strong authentication, but this run may not wait for one."""


def resolve_decoupled(client, response, allow_sca, state):
    """Poll a decoupled (app-approval) SCA challenge to completion, or raise on timeout.

    `allow_sca` is False for the cron trigger: nobody is looking at their phone, so waiting
    minutes for an approval that will never come is worse than aborting with a clear reason.
    `state` is a dict used to report back that an approval actually happened, so the caller
    can stamp last_sca_at.
    """
    import time

    if not allow_sca:
        raise ScaRequired(
            "Die Bank verlangt eine Freigabe in der SecureGo plus App. Dieser Lauf ist "
            "unbeaufsichtigt und wartet nicht darauf — bitte einmal manuell synchronisieren."
        )

    if not getattr(response, "decoupled", False):
        raise RuntimeError(
            "Bank verlangt eine getippte TAN — dieser Dienst "
            "unterstützt nur App-Direktfreigabe (SecureGo plus decoupled)."
        )

    state["sca_performed"] = True

    time.sleep(WAIT_BEFORE_FIRST_POLL)
    for _ in range(MAX_POLLS):
        result = client.send_tan(response, "")
        if not isinstance(result, NeedTANResponse):
            return result
        response = result
        time.sleep(WAIT_BETWEEN_POLLS)

    raise RuntimeError("Zeitüberschreitung: Freigabe nicht rechtzeitig in der App bestätigt.")


def settle(client, result, allow_sca, state):
    if isinstance(result, NeedTANResponse):
        return resolve_decoupled(client, result, allow_sca, state)
    return result


def settle_transactions(client, result, allow_sca, state):
    """settle() for get_transactions() — mirror of scripts/fints/fints_sync.py settle_transactions().

    For camt banks (Atruvia/Volks- und Raiffeisenbanken: no MT940/HKKAZ) python-fints parses the
    XML inside get_transactions() only when NO approval was needed. If the bank asks for one —
    always the case for anything older than 90 days, i.e. every ?full=1 run — get_transactions()
    returns the NeedTANResponse early, and resuming via send_tan() hands back the RAW
    (booked_streams, pending_streams) tuple of camt byte strings instead of transactions.
    Iterating that tuple yields two lists without `.data`, so the account silently imported
    nothing. MT940 banks (Sparkasse) get parsed data on resume and pass straight through.
    """
    settled = settle(client, result, allow_sca, state)
    if isinstance(settled, tuple) and len(settled) == 2:
        from fints.camt_parser import camt053_to_dict
        from fints.models import Transaction

        booked_streams, _pending_streams = settled
        parsed = []
        for stream in booked_streams or []:
            parsed.extend(Transaction(t) for t in camt053_to_dict(stream))
        print(f"[fints] Umsätze nach App-Freigabe nachträglich geparst: {len(parsed)} Buchung(en) "
              f"aus {len(booked_streams or [])} camt-Auszug/-Auszügen.")
        return parsed
    return settled


def sync_profile(profile, supabase_user_id, allow_sca=False, full_history=False):
    """Run one FinTS sync for one bank login and upsert the result.

    allow_sca:    may this run wait for a SecureGo plus approval? True only for a manual
                  sync triggered from the UI (a person is watching); False for the cron.
    full_history: request everything the bank still has instead of the SCA-exempt window.
                  Always needs an approval, so it implies allow_sca on the caller's side.
    """
    import datetime as dt

    url = profile["url"]
    blz = re.sub(r"\D", "", profile["blz"])
    user = profile["user"]
    pin = profile["pin"]
    product_id = profile.get("product_id") or None
    label = profile.get("label") or "Raiffeisenbank"
    supabase_url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]

    if full_history:
        start_date = FULL_HISTORY_START
    else:
        # Cron uses the tighter window; a manual sync takes the full SCA-exempt 90 days.
        days = SCA_FREE_LOOKBACK_DAYS if allow_sca else LOOKBACK_DAYS
        start_date = dt.date.today() - dt.timedelta(days=days)

    key = bank_key(blz, user)
    # Restoring the state carries the Kundensystem-ID across runs. Without it python-fints
    # re-runs HKSYN3(NEW_SYSTEM_ID) every time, the bank sees an unknown access, and PSD2
    # forces a fresh approval on every single sync.
    from_data = load_client_state(supabase_url, supabase_user_id, key)
    sca_state = {"sca_performed": False}
    sca_aborted = False

    client = FinTS3PinTanClient(blz, user, pin, url, product_id=product_id, from_data=from_data)
    watch_bank_messages(client)
    resolve_tan_medium(client, profile.get("tan_medium"), lambda m: print(f"[bank-sync] [{label}] {m}"))

    txn_rows = []
    bal_rows = []
    warnings = []

    try:
        with client:
            init_resp = getattr(client, "init_tan_response", None)
            while isinstance(init_resp, NeedTANResponse):
                resolved = resolve_decoupled(client, init_resp, allow_sca, sca_state)
                client.init_tan_response = resolved if isinstance(resolved, NeedTANResponse) else None
                init_resp = client.init_tan_response

            accounts = list(settle(client, client.get_sepa_accounts(), allow_sca, sca_state))

            for acc in accounts:
                try:
                    bal = settle(client, client.get_balance(acc), allow_sca, sca_state)
                    amount_obj = getattr(bal, "amount", None)
                    value = float(getattr(amount_obj, "amount", amount_obj)) if amount_obj is not None else 0.0
                    currency = getattr(amount_obj, "currency", None) or "EUR"
                    bal_rows.append({
                        "user_id": supabase_user_id,
                        "account_iban": acc.iban,
                        "account_bic": acc.bic,
                        "account_name": None,
                        "booked_balance": value,
                        "available_balance": value,
                        "currency": currency,
                        "fetched_at": dt.datetime.utcnow().isoformat() + "Z",
                    })
                except Exception:
                    pass  # balance is best-effort; transactions matter more

                try:
                    txns = settle_transactions(client, client.get_transactions(acc, start_date, None), allow_sca, sca_state)
                except ScaRequired:
                    raise
                except Exception as exc:  # noqa: BLE001
                    # Nicht still überspringen: sonst meldet der Lauf "ok, 0 neu" und ein kaputter
                    # Umsatzabruf sieht aus wie ein ruhiges Wochenende.
                    warning = f"Umsatzabruf für {acc.iban} fehlgeschlagen: {type(exc).__name__}: {exc}"
                    print(f"[fints] {warning}")
                    warnings.append(warning)
                    continue

                dropped = 0
                for txn in txns:
                    data = getattr(txn, "data", None) or {}
                    amount_obj = data.get("amount")
                    amount = None
                    currency = "EUR"
                    if amount_obj is not None:
                        raw = getattr(amount_obj, "amount", amount_obj)
                        try:
                            amount = float(raw)
                        except (TypeError, ValueError):
                            amount = None
                        currency = getattr(amount_obj, "currency", None) or "EUR"
                    if amount is None:
                        dropped += 1
                        continue

                    value_date = data.get("date")
                    value_date_str = value_date.isoformat() if value_date else None
                    if not value_date_str or not acc.iban:
                        # bank_transactions.value_date/account_iban are NOT NULL, and a batch
                        # POST here fails (and drops) the *whole* request on one bad row —
                        # skip rather than let one unparseable line take the rest down.
                        dropped += 1
                        continue
                    entry_date = data.get("entry_date") or data.get("guessed_entry_date")
                    entry_date_str = entry_date.isoformat() if entry_date else None
                    description = data.get("purpose") or None
                    # AcctSvcrRef (camt.052) / tag-61 bank reference (MT940) — stable across
                    # re-fetches, unlike `purpose` (the bank has been observed to rewrite it
                    # between syncs of the same posting). See build_external_id.
                    bank_reference = data.get("bank_reference")

                    txn_rows.append({
                        "user_id": supabase_user_id,
                        "account_iban": acc.iban,
                        "account_bic": acc.bic,
                        "amount": amount,
                        "currency": currency,
                        "value_date": value_date_str,
                        "entry_date": entry_date_str,
                        "description": description,
                        "counterpart_name": data.get("applicant_name"),
                        "counterpart_iban": data.get("applicant_iban"),
                        "counterpart_bic": data.get("applicant_bin"),
                        "category": categorize(data.get("applicant_name")) or categorize(description),
                        "raw_description": description,
                        "bank_reference": bank_reference,
                        "external_id": build_external_id(acc.iban, bank_reference, value_date_str, amount, description),
                    })
                if dropped:
                    warning = f"{dropped} Umsatz/Umsätze für {acc.iban} ohne Betrag/Datum verworfen."
                    print(f"[fints] {warning}")
                    warnings.append(warning)

    except ScaRequired:
        sca_aborted = True
        raise
    finally:
        if sca_aborted:
            # Don't touch the stored state: it's stale, not wrong, and the next manual sync
            # refreshes it. Writing it here would also clear sca_required_since again and
            # the /bank page would never show that an approval is due.
            mark_sca_required(supabase_url, supabase_user_id, key)
        else:
            # deconstruct() only after the dialog is closed — python-fints documents the
            # client as unusable afterwards. Runs even on failure: a run that got past the
            # handshake produced a state worth keeping.
            try:
                save_client_state(
                    supabase_url, supabase_user_id, key,
                    client.deconstruct(including_private=True),
                    label, sca_state["sca_performed"],
                )
            except Exception as exc:  # noqa: BLE001
                print(f"[fints] Client-Zustand nicht serialisierbar: {exc}")

    imported, skipped = upsert_transactions(supabase_url, txn_rows)
    upsert_balances(supabase_url, bal_rows)
    return {
        "ok": True, "imported": imported, "skipped": skipped, "balances": len(bal_rows),
        "scaPerformed": sca_state["sca_performed"],
        "warnings": warnings,
    }


def mask_iban(iban):
    """'DE02 …0557' — enough to recognise an account in the test result, without the full IBAN."""
    iban = (iban or "").replace(" ", "")
    return f"{iban[:4]} …{iban[-4:]}" if len(iban) > 8 else (iban or None)


def test_profile(profile, supabase_user_id, allow_sca=True):
    """Connection test (settings page, "Verbindung testen"): login, TAN medium, account list.
    Writes NO transactions and NO balances. The client state IS saved (like a sync), so a
    test that cost an app approval spares the next sync that approval. Raises like sync_profile."""
    url = profile["url"]
    blz = re.sub(r"\D", "", profile["blz"])
    user = profile["user"]
    label = profile.get("label") or "Bank"
    supabase_url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
    key = bank_key(blz, user)
    from_data = load_client_state(supabase_url, supabase_user_id, key)
    sca_state = {"sca_performed": False}
    log_lines = []

    def log(m):
        log_lines.append(m)
        print(f"[bank-test] [{label}] {m}")

    client = FinTS3PinTanClient(blz, user, profile["pin"], url,
                                product_id=profile.get("product_id") or None, from_data=from_data)
    watch_bank_messages(client)
    resolve_tan_medium(client, profile.get("tan_medium"), log)

    accounts = []
    mechanism = None
    try:
        with client:
            init_resp = getattr(client, "init_tan_response", None)
            while isinstance(init_resp, NeedTANResponse):
                resolved = resolve_decoupled(client, init_resp, allow_sca, sca_state)
                client.init_tan_response = resolved if isinstance(resolved, NeedTANResponse) else None
                init_resp = client.init_tan_response
            for acc in settle(client, client.get_sepa_accounts(), allow_sca, sca_state):
                accounts.append({"iban": mask_iban(acc.iban), "bic": acc.bic})
            try:
                sf = client.get_current_tan_mechanism()
                mechanism = getattr(client.get_tan_mechanisms().get(sf), "name", None) or sf
            except Exception:  # noqa: BLE001 - informational only
                mechanism = None
    finally:
        try:
            save_client_state(supabase_url, supabase_user_id, key,
                              client.deconstruct(including_private=True), label, sca_state["sca_performed"])
        except Exception as exc:  # noqa: BLE001
            print(f"[bank-test] Client-Zustand nicht serialisierbar: {exc}")

    return {
        "ok": True,
        "accounts": accounts,
        "tanMechanism": mechanism,
        "tanMedium": client.selected_tan_medium or None,
        "scaPerformed": sca_state["sca_performed"],
        "notes": log_lines,
    }


def run_test(user_id, connection_id):
    """Test exactly one of the user's own connections (by bank_connections.id)."""
    supabase_url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
    profile = next((p for p in load_db_profiles(supabase_url, user_id).get(user_id, [])
                    if p.get("connection_id") == connection_id), None)
    if profile is None:
        raise NoConnection("Bankverbindung nicht gefunden.")
    try:
        result = test_profile(profile, user_id, allow_sca=True)
    except ScaRequired:
        raise
    except FinTSClientPINError:
        record_connection_result_error_only(supabase_url, user_id, profile, pin_rejected_text())
        raise
    except Exception as exc:  # noqa: BLE001
        record_connection_result_error_only(supabase_url, user_id, profile, describe_fints_error(exc))
        raise
    # Success clears a stale error, but does NOT stamp last_sync_at: nothing was imported.
    record_connection_result_error_only(supabase_url, user_id, profile, None)
    return result


def record_connection_result_error_only(base_url, user_id, profile, error):
    """Like record_connection_result, but never touches last_sync_at (connection test)."""
    if not profile.get("connection_id"):
        return
    msg = None if error is None else str(error).replace(profile.get("pin") or "\0", "***")[:300]
    try:
        requests.patch(
            f"{base_url}/rest/v1/bank_connections",
            headers=supabase_headers("return=minimal"),
            params={"id": f"eq.{profile['connection_id']}", "user_id": f"eq.{user_id}"},
            json={"last_error": msg}, timeout=30,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[bank-test] Verbindungsstatus nicht setzbar: {type(exc).__name__}")


def run_sync(allow_sca=False, full_history=False, user_id=None):
    """Sync one user (user_id) or everybody with a connection (cron).

    Exactly one target (the normal single-user case, incl. Eric's env fallback): behaves like
    before, exceptions propagate unchanged. Several targets: failures of one connection do not
    stop the others; they become warnings and the connection's last_error."""
    supabase_url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
    targets = plan_targets(supabase_url, user_id)
    if not targets:
        return {"ok": True, "imported": 0, "skipped": 0, "balances": 0, "scaPerformed": False,
                "warnings": [], "connections": 0}

    single = len(targets) == 1
    total = {"ok": True, "imported": 0, "skipped": 0, "balances": 0, "scaPerformed": False,
             "warnings": [], "connections": len(targets)}
    sca_count = 0
    failed = 0
    last_exc = None
    for uid, profile in targets:
        try:
            r = sync_profile(profile, uid, allow_sca, full_history)
        except ScaRequired as exc:
            record_connection_result(supabase_url, uid, profile, "Freigabe in der App erforderlich")
            if single:
                raise
            sca_count += 1
            last_exc = exc
            continue
        except Exception as exc:  # noqa: BLE001
            record_connection_result(supabase_url, uid, profile, describe_fints_error(exc))
            if single:
                raise
            failed += 1
            last_exc = exc
            total["warnings"].append(f"{profile.get('label')}: {type(exc).__name__}")
            continue
        record_connection_result(supabase_url, uid, profile, None)
        total["imported"] += r["imported"]
        total["skipped"] += r["skipped"]
        total["balances"] += r["balances"]
        total["scaPerformed"] = total["scaPerformed"] or r["scaPerformed"]
        total["warnings"].extend(r["warnings"])

    if sca_count == len(targets):
        raise last_exc  # every connection needs an approval -> skippedReason sca_required
    if failed + sca_count == len(targets):
        raise last_exc
    if sca_count:
        total["warnings"].append(f"{sca_count} Verbindung(en) brauchen eine Freigabe in der App.")
    return total


def check_cron_auth(header_value, secret):
    """Cron-Auth: 'ok' | 'unconfigured' | 'unauthorized'. Spiegel von src/lib/api/cron-auth.ts.

    Fail-closed: ohne gesetztes CRON_SECRET wird jede Anfrage abgelehnt. Der frühere Vergleich
    `auth != f"Bearer {os.environ.get('CRON_SECRET', '')}"` ließ bei fehlender Variable den
    Header "Bearer " durch, und diese Funktion entschlüsselt die Bank-PINs aller Nutzer.
    Der Vergleich läuft in konstanter Zeit (hmac.compare_digest auf Bytes; auf str würde ein
    Header mit Nicht-ASCII-Zeichen einen TypeError werfen).
    """
    if not secret:
        return "unconfigured"
    given = (header_value or "").encode("utf-8")
    expected = f"Bearer {secret}".encode("utf-8")
    return "ok" if hmac.compare_digest(given, expected) else "unauthorized"


# ── Vercel entrypoint ────────────────────────────────────────────────────────────

class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self._handle()

    def do_POST(self):
        self._handle()

    def _handle(self):
        auth = check_cron_auth(self.headers.get("Authorization", ""), os.environ.get("CRON_SECRET"))
        if auth == "unconfigured":
            self._json(500, {"error": "CRON_SECRET nicht konfiguriert"})
            return
        if auth != "ok":
            self._json(401, {"error": "Unauthorized"})
            return

        # Query flags — this function serves BOTH the Vercel cron and the manual sync from
        # the UI (src/lib/fints triggerCloudBankSync). Only the manual one has a person
        # around to approve in the app, so SCA is opt-in rather than the default.
        query = parse_qs(urlparse(self.path).query)
        allow_sca = query.get("sca", ["0"])[0] == "1"
        full_history = query.get("full", ["0"])[0] == "1"
        user_id = query.get("user", [None])[0]
        if user_id is not None and not re.fullmatch(r"[0-9a-fA-F-]{36}", user_id):
            self._json(400, {"ok": False, "error": "Ungültige Nutzer-ID."})
            return
        # ?test=<connection id>: connection test for ONE connection of ONE user (settings page).
        test_id = query.get("test", [None])[0]
        if test_id is not None and (user_id is None or not re.fullmatch(r"[0-9a-fA-F-]{36}", test_id)):
            self._json(400, {"ok": False, "error": "Verbindungstest braucht user und eine gültige Verbindungs-ID."})
            return

        try:
            if test_id is not None:
                self._json(200, run_test(user_id, test_id))
                return
            body = run_sync(allow_sca=allow_sca, full_history=full_history, user_id=user_id)
            self._json(200, body)
        except ScaRequired as exc:
            # Not a malfunction — PSD2's 90-day exemption has run out. Answer 200 so the
            # cron run isn't logged as failed and doesn't trigger retry noise; the fix is
            # one manual sync, not a redeploy.
            self._json(200, {
                "ok": True,
                "skippedReason": "sca_required",
                "imported": 0,
                "skipped": 0,
                "message": str(exc),
            })
        except NoConnection as exc:
            self._json(403, {"ok": False, "error": str(exc)})
        except FinTSClientPINError:
            self._json(500, {"ok": False, "error": pin_rejected_text()})
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"ok": False, "error": describe_fints_error(exc)})

    def _json(self, status, body):
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload)
