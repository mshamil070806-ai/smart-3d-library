import base64
import csv
import datetime
import hashlib
import io
import json
import os
import re
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BOOKS_FILE = os.path.join(BASE_DIR, "books.json")
LAYOUT_FILE = os.path.join(BASE_DIR, "library_layout.json")
CONFIG_FILE = os.path.join(BASE_DIR, "koha_config.json")
PENDING_FILE = os.path.join(BASE_DIR, "koha_pending.json")
MOCK_DB_FILE = os.path.join(BASE_DIR, "koha_mock_db.json")
STAGED_FILE = os.path.join(BASE_DIR, "staged_dataset.json")

_SYNC_LOCK = threading.RLock()
_PATRON_CACHE = {}
_LAST_SYNC_STATUS = {
    "lastSyncAt": None,
    "ok": True,
    "message": "Not synced yet",
    "checkedOutCount": 0,
    "pendingCount": 0,
}

DEFAULT_CONFIG = {
    "enabled": False,
    "kohaUrl": "http://localhost:8080",
    "authMode": "oauth2",  # 'oauth2' | 'basic' | 'mock'
    "clientId": "",
    "clientSecret": "",
    "username": "",
    "password": "",
    "pollIntervalSec": 30,
    "showCardNumberPublic": True,
    "verifySsl": False,
}


def _read_json(path, default):
    if not os.path.exists(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _write_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def _norm_text(val):
    return re.sub(r"\s+", " ", (val or "").strip().lower())


def _norm_barcode(val):
    return re.sub(r"\s+", "", (val or "").strip())


def get_config():
    with _SYNC_LOCK:
        cfg = dict(DEFAULT_CONFIG)
        saved = _read_json(CONFIG_FILE, {})
        if isinstance(saved, dict):
            cfg.update(saved)
        return cfg


def save_config(new_cfg):
    with _SYNC_LOCK:
        cfg = get_config()
        for k in DEFAULT_CONFIG:
            if k in new_cfg:
                cfg[k] = new_cfg[k]
        cfg["pollIntervalSec"] = max(10, min(3600, int(cfg.get("pollIntervalSec") or 30)))
        cfg["kohaUrl"] = (cfg.get("kohaUrl") or "").strip().rstrip("/")
        _write_json(CONFIG_FILE, cfg)
        return cfg


def _ensure_mock_db():
    if os.path.exists(MOCK_DB_FILE):
        return _read_json(MOCK_DB_FILE, {})
    seed = {
        "patrons": [
            {"patron_id": 101, "firstname": "മുഹമ്മദ്", "surname": "റാഷിദ്", "cardnumber": "LIB-2026-001"},
            {"patron_id": 102, "firstname": "ഫാത്തിമ", "surname": "സഹ്‌റ", "cardnumber": "LIB-2026-002"},
            {"patron_id": 103, "firstname": "അർജുൻ", "surname": "മേനോൻ", "cardnumber": "LIB-2026-003"},
        ],
        "biblios": [
            {"biblio_id": 5001, "title": "ആടുജീവിതം (Goat Days)", "author": "ബെന്യാമിൻ (Benyamin)"},
            {"biblio_id": 5002, "title": "ഖസാക്കിന്റെ ഇതിഹാസം", "author": "ഒ. വി. വിജയൻ (O.V. Vijayan)"},
            {"biblio_id": 5003, "title": "രണ്ടാമൂഴം", "author": "എം. ടി. വാസുദേവൻ നായർ"},
            {"biblio_id": 5004, "title": "Sapiens: A Brief History of Humankind", "author": "Yuval Noah Harari"},
        ],
        "items": [
            {"item_id": 9001, "biblio_id": 5001, "external_id": "978817208101"},
            {"item_id": 9002, "biblio_id": 5002, "external_id": "978817208102"},
            {"item_id": 9003, "biblio_id": 5003, "external_id": "978817208103"},
            {"item_id": 9004, "biblio_id": 5004, "external_id": "9780062316097"},
        ],
        "checkouts": [
            {"checkout_id": 7001, "item_id": 9001, "patron_id": 101, "due_date": "2026-12-05"},
        ],
    }
    _write_json(MOCK_DB_FILE, seed)
    return seed


class KohaClient:
    """Minimal Python stdlib client for Koha REST API v1 (OAuth2 or Basic Auth)."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.base_url = (cfg.get("kohaUrl") or "").rstrip("/")
        self.auth_mode = cfg.get("authMode") or "oauth2"
        self.token = None
        self.ssl_ctx = None
        if not cfg.get("verifySsl", False):
            self.ssl_ctx = ssl.create_default_context()
            self.ssl_ctx.check_hostname = False
            self.ssl_ctx.verify_mode = ssl.CERT_NONE

    def _request(self, path, method="GET", data=None, headers=None):
        url = f"{self.base_url}{path}"
        hdrs = {"Accept": "application/json"}
        if headers:
            hdrs.update(headers)
        body = None
        if data is not None:
            if isinstance(data, str):
                body = data.encode("utf-8")
            else:
                body = json.dumps(data).encode("utf-8")
                hdrs.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(url, data=body, headers=hdrs, method=method)
        with urllib.request.urlopen(req, timeout=12, context=self.ssl_ctx) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None

    def _auth_headers(self):
        if self.auth_mode == "basic":
            user = self.cfg.get("username") or ""
            pwd = self.cfg.get("password") or ""
            tok = base64.b64encode(f"{user}:{pwd}".encode("utf-8")).decode("ascii")
            return {"Authorization": f"Basic {tok}"}
        if not self.token:
            form = urllib.parse.urlencode({
                "grant_type": "client_credentials",
                "client_id": self.cfg.get("clientId") or "",
                "client_secret": self.cfg.get("clientSecret") or "",
            })
            res = self._request(
                "/api/v1/oauth/token",
                method="POST",
                data=form,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
            self.token = (res or {}).get("access_token")
            if not self.token:
                raise RuntimeError("Koha OAuth2 did not return access_token")
        return {"Authorization": f"Bearer {self.token}"}

    def _get_paginated(self, endpoint):
        hdrs = self._auth_headers()
        items = []
        page = 1
        while page <= 100:
            sep = "&" if "?" in endpoint else "?"
            chunk = self._request(f"{endpoint}{sep}_per_page=200&_page={page}", headers=hdrs)
            if not isinstance(chunk, list) or len(chunk) == 0:
                break
            items.extend(chunk)
            if len(chunk) < 200:
                break
            page += 1
        return items

    def fetch_snapshot(self):
        """Returns {biblios, items, checkouts, patrons_by_id} from live Koha or Mock DB."""
        if self.auth_mode == "mock":
            db = _ensure_mock_db()
            patrons = {p["patron_id"]: p for p in db.get("patrons", [])}
            return {
                "biblios": db.get("biblios", []),
                "items": db.get("items", []),
                "checkouts": db.get("checkouts", []),
                "patrons_by_id": patrons,
            }

        biblios = self._get_paginated("/api/v1/biblios")
        items = self._get_paginated("/api/v1/items")
        checkouts = self._get_paginated("/api/v1/checkouts")
        patrons_by_id = dict(_PATRON_CACHE)
        needed_pids = [
            pid for pid in {co.get("patron_id") for co in checkouts if co.get("patron_id") and not co.get("checkin_date")}
            if pid not in patrons_by_id
        ]
        if needed_pids:
            hdrs = self._auth_headers()
            for pid in needed_pids:
                try:
                    p = self._request(f"/api/v1/patrons/{pid}", headers=hdrs)
                    if isinstance(p, dict):
                        patrons_by_id[pid] = p
                        _PATRON_CACHE[pid] = p
                except Exception:
                    patrons_by_id[pid] = {"patron_id": pid, "firstname": f"Patron #{pid}", "surname": "", "cardnumber": ""}
        return {
            "biblios": biblios,
            "items": items,
            "checkouts": checkouts,
            "patrons_by_id": patrons_by_id,
        }


def test_koha_connection(cfg_override=None):
    cfg = get_config()
    if cfg_override:
        cfg.update(cfg_override)
    client = KohaClient(cfg)
    try:
        if client.auth_mode == "mock":
            snap = client.fetch_snapshot()
            return {
                "ok": True,
                "mode": "mock",
                "message": f"Koha Simulator connected ({len(snap['items'])} items, {len(snap['checkouts'])} active checkouts)",
            }
        hdrs = client._auth_headers()
        res = client._request("/api/v1/biblios?_per_page=1", headers=hdrs)
        count = len(res) if isinstance(res, list) else 0
        return {
            "ok": True,
            "mode": client.auth_mode,
            "message": f"Connected to Koha at {client.base_url} (sample biblios: {count})",
        }
    except Exception as e:
        return {"ok": False, "mode": client.auth_mode, "message": str(e)}


def _ensure_layout_category(cat_label, layout=None):
    clean = (cat_label or "").strip()
    if not clean:
        return "uncategorized"
    own_layout = layout is None
    if own_layout:
        layout = _read_json(LAYOUT_FILE, {"categories": [], "shelves": []})
    cats = layout.get("categories", [])
    low = clean.lower()
    low_no_al = re.sub(r"^ال", "", clean).strip().lower()
    # Pass 1: exact match on id, name, or localized names
    for c in cats:
        cid = (c.get("id") or "").lower()
        cname = (c.get("name") or "").lower()
        if cid == low or cname == low:
            return c["id"]
        names = c.get("names") or {}
        for v in names.values():
            vl = (v or "").lower()
            vl_no_al = re.sub(r"^ال", "", v or "").strip().lower()
            if vl == low or (low_no_al and vl_no_al and low_no_al == vl_no_al):
                return c["id"]
    # Pass 2: word/paren match (e.g. "History" in "ഹിസ്റ്ററി (History)")
    for c in cats:
        cname = (c.get("name") or "").lower()
        if f"({low})" in cname or cname == low:
            return c["id"]

    slug = re.sub(r"[^a-z0-9]+", "_", low).strip("_")
    if not slug:
        slug = "cat_" + hashlib.md5(clean.encode("utf-8")).hexdigest()[:6]
    # Ensure slug doesn't collide with a different category name
    existing_ids = {c.get("id") for c in cats}
    if slug in existing_ids:
        slug = f"{slug}_{hashlib.md5(clean.encode('utf-8')).hexdigest()[:4]}"
    palette = ["#38bdf8", "#a855f7", "#10b981", "#f59e0b", "#ec4899", "#6366f1"]
    new_cat = {
        "id": slug,
        "name": clean,
        "color": palette[len(cats) % len(palette)],
        "side": "left",
        "rows": [],
    }
    cats.append(new_cat)
    layout["categories"] = cats
    if own_layout:
        _write_json(LAYOUT_FILE, layout)
    return slug


def _parse_dataset_rows(raw_text):
    txt = (raw_text or "").strip()
    if not txt:
        return []
    if re.search(r"\bINSERT\s+INTO\b", txt, re.IGNORECASE):
        conn = sqlite3.connect(":memory:")
        try:
            conn.executescript(txt)
            tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
            if tables:
                tname = tables[0]
                cols = [d[1].lower() for d in conn.execute(f"PRAGMA table_info({tname})").fetchall()]
                raw_rows = conn.execute(f"SELECT * FROM {tname}").fetchall()
                rows = []
                for tup in raw_rows:
                    rmap = {cols[i]: (str(tup[i]).strip() if tup[i] is not None else "") for i in range(len(cols))}
                    title = rmap.get("title") or rmap.get("book_name") or rmap.get("name") or ""
                    author = rmap.get("author") or rmap.get("author_name") or ""
                    barcode = _norm_barcode(rmap.get("barcode") or rmap.get("external_id") or "")
                    category = rmap.get("category") or rmap.get("catogory") or ""
                    if title or barcode:
                        rows.append({"title": title, "author": author, "barcode": barcode, "category": category})
                return rows
        finally:
            conn.close()

    if txt.startswith("[") or txt.startswith("{"):
        parsed = json.loads(txt)
        if isinstance(parsed, dict):
            parsed = parsed.get("books") or parsed.get("data") or [parsed]
        rows = []
        for r in parsed:
            if not isinstance(r, dict):
                continue
            rows.append({
                "title": (r.get("title") or r.get("book_name") or r.get("name") or "").strip(),
                "author": (r.get("author") or r.get("author_name") or "").strip(),
                "barcode": _norm_barcode(str(r.get("barcode") or r.get("external_id") or "")),
                "category": (r.get("category") or r.get("shelf_category") or "").strip(),
            })
        return [r for r in rows if r["title"] or r["barcode"]]

    reader = csv.DictReader(io.StringIO(txt))
    rows = []
    for r in reader:
        norm_r = {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()}
        title = norm_r.get("title") or norm_r.get("book name") or norm_r.get("book_name") or norm_r.get("name") or ""
        author = norm_r.get("author") or norm_r.get("author name") or norm_r.get("author_name") or ""
        barcode = _norm_barcode(norm_r.get("barcode") or norm_r.get("external_id") or "")
        category = norm_r.get("category") or norm_r.get("catogory") or ""
        if title or barcode:
            rows.append({"title": title, "author": author, "barcode": barcode, "category": category})
    return rows


def get_staged_dataset():
    with _SYNC_LOCK:
        data = _read_json(STAGED_FILE, [])
        return data if isinstance(data, list) else []


def get_staged_summary():
    with _SYNC_LOCK:
        data = get_staged_dataset()
        cats = {}
        for r in data:
            c = (r.get("category") or "").strip()
            if c:
                cats[c] = cats.get(c, 0) + 1
        top = sorted(cats.items(), key=lambda x: -x[1])[:10]
        return {
            "count": len(data),
            "categoriesCount": len(cats),
            "topCategories": [{"name": k, "count": v} for k, v in top],
        }


def stage_dataset(raw_dataset):
    with _SYNC_LOCK:
        rows = _parse_dataset_rows(raw_dataset)
        _write_json(STAGED_FILE, rows)
        return {"ok": True, "stagedCount": len(rows)}


def _build_koha_indexes(snap):
    biblios_by_id = {b.get("biblio_id"): b for b in snap.get("biblios", []) if b.get("biblio_id") is not None}
    checkouts_by_item = {}
    patrons = snap.get("patrons_by_id", {})
    for co in snap.get("checkouts", []):
        if co.get("checkin_date"):
            continue
        item_id = co.get("item_id")
        if item_id is None:
            continue
        pid = co.get("patron_id")
        patron = patrons.get(pid) or {}
        full_name = f"{patron.get('firstname', '')} {patron.get('surname', '')}".strip() or patron.get("name") or f"Patron #{pid}"
        checkouts_by_item[item_id] = {
            "borrowerName": full_name,
            "borrowerCardNumber": str(patron.get("cardnumber") or patron.get("card_number") or "N/A"),
            "dueDate": (co.get("due_date") or "")[:10],
        }

    koha_records = []
    for it in snap.get("items", []):
        bid = it.get("biblio_id")
        bib = biblios_by_id.get(bid, {})
        bc = _norm_barcode(str(it.get("external_id") or it.get("barcode") or ""))
        title = (bib.get("title") or it.get("title") or "").strip()
        author = (bib.get("author") or it.get("author") or "").strip()
        iid = it.get("item_id")
        co = checkouts_by_item.get(iid)
        koha_records.append({
            "koha_item_id": iid,
            "koha_biblio_id": bid,
            "barcode": bc,
            "title": title,
            "author": author,
            "checkedOut": bool(co),
            "borrowerName": co["borrowerName"] if co else "",
            "borrowerCardNumber": co["borrowerCardNumber"] if co else "",
            "dueDate": co["dueDate"] if co else "",
        })
    return koha_records


def match_dataset_with_koha(raw_dataset=None):
    """
    Plan B Core Rule:
    - If raw_dataset is provided, stage it into staged_dataset.json; otherwise use existing staged_dataset.json.
    - Do NOT match category with Koha.
    - Match strictly by Barcode OR Author + Title against Koha.
    - ONLY books verified in Koha are added/updated in books.json (using OUR dataset's category).
    """
    with _SYNC_LOCK:
        if raw_dataset and raw_dataset.strip():
            dataset_rows = _parse_dataset_rows(raw_dataset)
            _write_json(STAGED_FILE, dataset_rows)
        else:
            dataset_rows = get_staged_dataset()
        cfg = get_config()
        snap = KohaClient(cfg).fetch_snapshot()
        koha_records = _build_koha_indexes(snap)

        by_barcode = {r["barcode"]: r for r in koha_records if r["barcode"]}
        by_author_title = {(_norm_text(r["author"]), _norm_text(r["title"])): r for r in koha_records if r["title"]}

        books = _read_json(BOOKS_FILE, [])
        layout_cache = _read_json(LAYOUT_FILE, {"categories": [], "shelves": []})
        books_by_bc = {_norm_barcode(b.get("barcode")): b for b in books if b.get("barcode")}
        books_by_koha_item = {b.get("koha_item_id"): b for b in books if b.get("koha_item_id")}

        matched_count = 0
        added_count = 0
        updated_count = 0
        unmatched_rows = 0
        palette = ["#1e3a8a", "#991b1b", "#065f46", "#854d0e", "#581c87", "#155e75"]

        for idx, ds in enumerate(dataset_rows):
            krec = None
            if ds["barcode"] and ds["barcode"] in by_barcode:
                krec = by_barcode[ds["barcode"]]
            elif ds["title"]:
                krec = by_author_title.get((_norm_text(ds["author"]), _norm_text(ds["title"])))
                if not krec and ds["author"]:
                    # Fallback: author + partial title match
                    na, nt = _norm_text(ds["author"]), _norm_text(ds["title"])
                    for r in koha_records:
                        if _norm_text(r["author"]) == na and (nt in _norm_text(r["title"]) or _norm_text(r["title"]) in nt):
                            krec = r
                            break

            if not krec:
                unmatched_rows += 1
                continue

            matched_count += 1
            target_cat_id = _ensure_layout_category(ds["category"], layout=layout_cache)

            existing = books_by_koha_item.get(krec["koha_item_id"]) or (
                books_by_bc.get(krec["barcode"]) if krec["barcode"] else None
            )
            if existing:
                existing["category"] = target_cat_id
                existing["koha_item_id"] = krec["koha_item_id"]
                existing["koha_biblio_id"] = krec["koha_biblio_id"]
                existing["checkedOut"] = krec["checkedOut"]
                existing["borrowerName"] = krec["borrowerName"]
                existing["borrowerCardNumber"] = krec["borrowerCardNumber"]
                existing["dueDate"] = krec["dueDate"]
                updated_count += 1
            else:
                new_book = {
                    "id": f"KH-{krec['koha_item_id'] or len(books) + 1}",
                    "barcode": krec["barcode"] or ds["barcode"],
                    "title": ds["title"] or krec["title"],
                    "author": ds["author"] or krec["author"],
                    "category": target_cat_id,
                    "description": "Koha ILS-ൽ നിന്നും ഡാറ്റാസെറ്റ് വഴി മാച്ച് ചെയ്ത് ചേർത്ത ബുക്ക്.",
                    "color": palette[idx % len(palette)],
                    "year": "2026",
                    "koha_item_id": krec["koha_item_id"],
                    "koha_biblio_id": krec["koha_biblio_id"],
                    "checkedOut": krec["checkedOut"],
                    "borrowerName": krec["borrowerName"],
                    "borrowerCardNumber": krec["borrowerCardNumber"],
                    "dueDate": krec["dueDate"],
                }
                books.append(new_book)
                if new_book["barcode"]:
                    books_by_bc[new_book["barcode"]] = new_book
                if new_book["koha_item_id"]:
                    books_by_koha_item[new_book["koha_item_id"]] = new_book
                added_count += 1

        _write_json(LAYOUT_FILE, layout_cache)
        _write_json(BOOKS_FILE, books)
        sync_res = _sync_with_snapshot(snap)
        return {
            "ok": True,
            "totalDatasetRows": len(dataset_rows),
            "matchedCount": matched_count,
            "addedCount": added_count,
            "updatedCount": updated_count,
            "unmatchedDatasetCount": unmatched_rows,
            "pendingCount": sync_res.get("pendingCount", 0),
        }


def sync_with_koha():
    """Pulls Koha items & checkouts, updates checkedOut + borrower info in books.json, and queues new Koha books."""
    cfg = get_config()
    try:
        snap = KohaClient(cfg).fetch_snapshot()
    except Exception as e:
        with _SYNC_LOCK:
            _LAST_SYNC_STATUS.update({"ok": False, "message": str(e), "lastSyncAt": time.strftime("%H:%M:%S")})
            return dict(_LAST_SYNC_STATUS)
    return _sync_with_snapshot(snap)


def _has_complete_book_fields(rec):
    bc = _norm_barcode(rec.get("barcode") or "")
    title = (rec.get("title") or "").strip()
    author = (rec.get("author") or "").strip()
    if not bc or not title or not author:
        return False
    if author.lower() in ("unknown", "unknown author", "null", "none", "-"):
        return False
    if title.lower().startswith("koha item #"):
        return False
    return True


def _sync_with_snapshot(snap):
    with _SYNC_LOCK:

        koha_records = _build_koha_indexes(snap)
        by_item = {r["koha_item_id"]: r for r in koha_records if r["koha_item_id"] is not None}
        by_bc = {r["barcode"]: r for r in koha_records if r["barcode"]}
        by_at = {(_norm_text(r["author"]), _norm_text(r["title"])): r for r in koha_records if r["title"]}

        books = _read_json(BOOKS_FILE, [])
        known_item_ids = set()
        known_barcodes = set()
        known_at = set()
        checked_out_count = 0

        for b in books:
            bc = _norm_barcode(b.get("barcode"))
            at = (_norm_text(b.get("author")), _norm_text(b.get("title")))
            krec = by_item.get(b.get("koha_item_id")) or (by_bc.get(bc) if bc else None) or by_at.get(at)
            if krec:
                b["koha_item_id"] = krec["koha_item_id"]
                b["koha_biblio_id"] = krec["koha_biblio_id"]
                b["checkedOut"] = krec["checkedOut"]
                b["borrowerName"] = krec["borrowerName"]
                b["borrowerCardNumber"] = krec["borrowerCardNumber"]
                b["dueDate"] = krec["dueDate"]
                if krec["koha_item_id"] is not None:
                    known_item_ids.add(krec["koha_item_id"])
                if krec["barcode"]:
                    known_barcodes.add(krec["barcode"])
                known_at.add((_norm_text(krec["author"]), _norm_text(krec["title"])))
                if krec["checkedOut"]:
                    checked_out_count += 1
            else:
                if b.get("koha_item_id"):
                    b["checkedOut"] = False
                    b["borrowerName"] = ""
                    b["borrowerCardNumber"] = ""
                    b["dueDate"] = ""
            if bc:
                known_barcodes.add(bc)
            if b.get("title"):
                known_at.add(at)

        _write_json(BOOKS_FILE, books)

        # First auto-verify any Koha books that match our staged_dataset.json!
        staged_rows = get_staged_dataset()
        staged_by_bc = {_norm_barcode(r.get("barcode")): r for r in staged_rows if r.get("barcode")}
        staged_by_at = {(_norm_text(r.get("author")), _norm_text(r.get("title"))): r for r in staged_rows if r.get("title")}

        # Queue new Koha books not yet in books.json or dismissed (after checking staged_dataset)
        pending_list = _read_json(PENDING_FILE, [])
        existing_pending_ids = {p.get("koha_item_id") for p in pending_list if p.get("koha_item_id") is not None}
        existing_pending_bc = {_norm_barcode(p.get("barcode")) for p in pending_list if p.get("barcode")}
        added_from_staged = False

        for krec in koha_records:
            iid = krec["koha_item_id"]
            bc = krec["barcode"]
            at = (_norm_text(krec["author"]), _norm_text(krec["title"]))
            if iid in known_item_ids or (bc and bc in known_barcodes) or at in known_at:
                # Remove from pending if it got added via dataset or manual add
                pending_list = [p for p in pending_list if p.get("koha_item_id") != iid]
                continue

            # Check if Koha item matches staged_dataset.json (Barcode or Author+Title)
            staged_match = (staged_by_bc.get(bc) if bc else None) or staged_by_at.get(at)
            if staged_match:
                target_cat_id = _ensure_layout_category(staged_match.get("category"))
                new_book = {
                    "id": f"KH-{iid or len(books) + 1}",
                    "barcode": bc or _norm_barcode(staged_match.get("barcode")),
                    "title": staged_match.get("title") or krec["title"],
                    "author": staged_match.get("author") or krec["author"],
                    "category": target_cat_id,
                    "description": "Koha ILS-ൽ verify ചെയ്ത് Staged Dataset-ൽ നിന്നും ചേർത്ത ബുക്ക്.",
                    "color": "#1e3a8a",
                    "year": "2026",
                    "koha_item_id": iid,
                    "koha_biblio_id": krec["koha_biblio_id"],
                    "checkedOut": krec["checkedOut"],
                    "borrowerName": krec["borrowerName"],
                    "borrowerCardNumber": krec["borrowerCardNumber"],
                    "dueDate": krec["dueDate"],
                }
                books.append(new_book)
                if iid is not None:
                    known_item_ids.add(iid)
                if new_book["barcode"]:
                    known_barcodes.add(new_book["barcode"])
                known_at.add(at)
                if new_book["checkedOut"]:
                    checked_out_count += 1
                pending_list = [p for p in pending_list if p.get("koha_item_id") != iid]
                added_from_staged = True
                continue

            if iid in existing_pending_ids or (bc and bc in existing_pending_bc):
                continue
            if not _has_complete_book_fields(krec):
                continue
            pending_list.append({
                "pendingId": f"KP-{iid or int(time.time() * 1000)}",
                "koha_item_id": iid,
                "koha_biblio_id": krec["koha_biblio_id"],
                "title": krec["title"],
                "author": krec["author"],
                "barcode": bc,
                "checkedOut": krec["checkedOut"],
                "borrowerName": krec["borrowerName"],
                "borrowerCardNumber": krec["borrowerCardNumber"],
                "dueDate": krec["dueDate"],
                "status": "pending",
            })

        # Remove any incomplete pending entries (missing barcode, author, or title)
        pending_list = [p for p in pending_list if p.get("status") != "pending" or _has_complete_book_fields(p)]

        if added_from_staged:
            _write_json(BOOKS_FILE, books)

        _write_json(PENDING_FILE, pending_list)
        active_pending = [p for p in pending_list if p.get("status") == "pending"]
        overdue_count = len(get_overdue_books())
        _LAST_SYNC_STATUS.update({
            "ok": True,
            "lastSyncAt": time.strftime("%H:%M:%S"),
            "message": f"Synced with Koha ({len(koha_records)} items, {checked_out_count} checked out, {overdue_count} overdue, {len(active_pending)} new alerts)",
            "checkedOutCount": checked_out_count,
            "overdueCount": overdue_count,
            "pendingCount": len(active_pending),
        })
        return dict(_LAST_SYNC_STATUS)


def get_pending_books():
    with _SYNC_LOCK:
        pending_list = _read_json(PENDING_FILE, [])
        return [p for p in pending_list if p.get("status") == "pending" and _has_complete_book_fields(p)]


def get_overdue_books():
    """Returns checked-out books whose Koha due_date has passed (not returned/renewed in time)."""
    with _SYNC_LOCK:
        books = _read_json(BOOKS_FILE, [])
        today = datetime.date.today()
        overdue = []
        for b in books:
            if not b.get("checkedOut"):
                continue
            due_str = (b.get("dueDate") or "").strip()[:10]
            if not due_str:
                continue
            try:
                due_dt = datetime.date.fromisoformat(due_str)
            except ValueError:
                continue
            if due_dt < today:
                overdue.append({
                    "id": b.get("id"),
                    "title": b.get("title") or "",
                    "author": b.get("author") or "",
                    "barcode": b.get("barcode") or "",
                    "borrowerName": b.get("borrowerName") or "Member",
                    "borrowerCardNumber": b.get("borrowerCardNumber") or "N/A",
                    "dueDate": due_str,
                    "daysOverdue": (today - due_dt).days,
                })
        overdue.sort(key=lambda x: -x["daysOverdue"])
        return overdue


def approve_pending_book(pending_id, category_id):
    with _SYNC_LOCK:
        pending_list = _read_json(PENDING_FILE, [])
        target = next((p for p in pending_list if p.get("pendingId") == pending_id), None)
        if not target:
            return None
        target_cat = _ensure_layout_category(category_id)
        books = _read_json(BOOKS_FILE, [])
        new_book = {
            "id": f"KH-{target.get('koha_item_id') or len(books) + 1}",
            "barcode": target.get("barcode") or "",
            "title": target.get("title") or "Koha Book",
            "author": target.get("author") or "Unknown",
            "category": target_cat,
            "description": "Koha നോട്ടിഫിക്കേഷൻ വഴി 3D ലൈബ്രറിയിലേക്ക് ചേർത്ത ബുക്ക്.",
            "color": "#2563eb",
            "year": "2026",
            "koha_item_id": target.get("koha_item_id"),
            "koha_biblio_id": target.get("koha_biblio_id"),
            "checkedOut": bool(target.get("checkedOut")),
            "borrowerName": target.get("borrowerName") or "",
            "borrowerCardNumber": target.get("borrowerCardNumber") or "",
            "dueDate": target.get("dueDate") or "",
        }
        books.append(new_book)
        _write_json(BOOKS_FILE, books)
        pending_list = [p for p in pending_list if p.get("pendingId") != pending_id]
        _write_json(PENDING_FILE, pending_list)
        return new_book


def dismiss_pending_book(pending_id):
    with _SYNC_LOCK:
        pending_list = _read_json(PENDING_FILE, [])
        for p in pending_list:
            if p.get("pendingId") == pending_id:
                p["status"] = "dismissed"
        _write_json(PENDING_FILE, pending_list)
        return True


def get_sync_status():
    with _SYNC_LOCK:
        status = dict(_LAST_SYNC_STATUS)
        status["pendingCount"] = len(get_pending_books())
        return status


def get_mock_state():
    with _SYNC_LOCK:
        return _ensure_mock_db()


def mock_add_book(title, author, barcode):
    with _SYNC_LOCK:
        db = _ensure_mock_db()
        next_bib = max([b["biblio_id"] for b in db.get("biblios", [])] + [5000]) + 1
        next_item = max([i["item_id"] for i in db.get("items", [])] + [9000]) + 1
        db["biblios"].append({"biblio_id": next_bib, "title": title, "author": author})
        db["items"].append({"item_id": next_item, "biblio_id": next_bib, "external_id": _norm_barcode(barcode)})
        _write_json(MOCK_DB_FILE, db)
        sync_with_koha()
        return db


def mock_checkout_book(barcode, patron_id=None, patron_name=None, cardnumber=None):
    with _SYNC_LOCK:
        db = _ensure_mock_db()
        bc = _norm_barcode(barcode)
        item = next((i for i in db.get("items", []) if _norm_barcode(i.get("external_id")) == bc), None)
        if not item:
            raise ValueError("Item barcode not found in Koha")
        if patron_name or cardnumber:
            next_pid = max([p["patron_id"] for p in db.get("patrons", [])] + [100]) + 1
            parts = (patron_name or "Library Member").strip().split(" ", 1)
            patron = {
                "patron_id": next_pid,
                "firstname": parts[0],
                "surname": parts[1] if len(parts) > 1 else "",
                "cardnumber": (cardnumber or f"LIB-{next_pid}").strip(),
            }
            db["patrons"].append(patron)
            pid = next_pid
        else:
            pid = int(patron_id or db["patrons"][0]["patron_id"])
        # Avoid duplicate active checkout for same item
        db["checkouts"] = [c for c in db.get("checkouts", []) if c.get("item_id") != item["item_id"]]
        next_co = max([c["checkout_id"] for c in db.get("checkouts", [])] + [7000]) + 1
        db["checkouts"].append({
            "checkout_id": next_co,
            "item_id": item["item_id"],
            "patron_id": pid,
            "due_date": "2026-12-12",
        })
        _write_json(MOCK_DB_FILE, db)
        sync_with_koha()
        return db


def mock_checkin_book(barcode):
    with _SYNC_LOCK:
        db = _ensure_mock_db()
        bc = _norm_barcode(barcode)
        item = next((i for i in db.get("items", []) if _norm_barcode(i.get("external_id")) == bc), None)
        if item:
            db["checkouts"] = [c for c in db.get("checkouts", []) if c.get("item_id") != item["item_id"]]
            _write_json(MOCK_DB_FILE, db)
            sync_with_koha()
        return db


def start_background_poller():
    def _loop():
        while True:
            cfg = get_config()
            if cfg.get("enabled"):
                sync_with_koha()
            time.sleep(max(10, int(cfg.get("pollIntervalSec") or 30)))

    t = threading.Thread(target=_loop, daemon=True, name="KohaBackgroundPoller")
    t.start()
