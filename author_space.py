"""Espace auteur NGU : mot de passe, tableau de bord, stock, commandes et fiche admin étendue.

Chargé par authors.py (register_author_routes). Aucune modification de app.py.
"""
import hashlib
import hmac
import os
import secrets
import sys
import threading
import time
from datetime import datetime, timezone

from flask import g, jsonify, request

MAX_FAILS = 8
FAIL_WINDOW = 15 * 60
MIN_PASSWORD = 8
LOW_STOCK_DEFAULT = 3
ORDER_STATUSES = ("a_preparer", "envoyee")


def _authors():
    return sys.modules["authors"]


# ─────────────────────────────────────────────────────────
#  Mots de passe
# ─────────────────────────────────────────────────────────

def hash_password(password):
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${dk.hex()}"


def check_password(password, stored):
    try:
        scheme, salt_hex, dk_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=2 ** 14, r=8, p=1, dklen=32)
        return hmac.compare_digest(dk.hex(), dk_hex)
    except Exception:
        return False


def _valid_new_password(value):
    return isinstance(value, str) and MIN_PASSWORD <= len(value) <= 200


# ─────────────────────────────────────────────────────────
#  Livres, prix, stock
# ─────────────────────────────────────────────────────────

def _cols(conn, table):
    return [r["name"] for r in conn.execute(f"PRAGMA table_info({table})")]


def _has_table(conn, name):
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone() is not None


def _book_prices(conn, book_id):
    """(prix ebook, prix papier, titre) depuis la table books, 0 si absent."""
    cols = _cols(conn, "books")
    ebook = next((c for c in cols if "ebook" in c.lower() and "price" in c.lower()), None)
    paper = next((c for c in cols if ("phys" in c.lower() or "papier" in c.lower()) and "price" in c.lower()), None)
    title = "title" if "title" in cols else None
    sel = ", ".join([
        f"{ebook} AS e" if ebook else "0 AS e",
        f"{paper} AS p" if paper else "0 AS p",
        f"{title} AS t" if title else "id AS t",
    ])
    row = conn.execute(f"SELECT {sel} FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        return 0, 0, book_id

    def num(v):
        try:
            return int(round(float(v)))
        except (TypeError, ValueError):
            return 0
    return num(row["e"]), num(row["p"]), row["t"] or book_id


def _stock_table(conn):
    """Table de stock de l'admin (celle de l'écran Stock), repérée par ses colonnes."""
    for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
        cols = _cols(conn, r["name"])
        if {"format_id", "quantity", "low_stock_threshold"} <= set(cols):
            return r["name"], cols
    return None, []


def _physical_format_id(conn, book_id):
    name, _ = _stock_table(conn)
    if name:
        row = conn.execute(
            f'SELECT format_id FROM "{name}" WHERE book_id = ? AND format_id LIKE ?',
            (book_id, "%physique%"),
        ).fetchone() if "book_id" in _cols(conn, name) else None
        if row:
            return row["format_id"]
    return f"{book_id}-physique"


def _sold_since(conn, format_id, since):
    row = conn.execute(
        """SELECT COUNT(*) AS n FROM orders o
           WHERE o.status = 'paid' AND o.format_id = ?
             AND CAST(o.updated_at AS REAL) >= ?
             AND NOT EXISTS (SELECT 1 FROM order_admin oa WHERE oa.reference = o.reference AND oa.refunded = 1)""",
        (format_id, since),
    ).fetchone()
    return row["n"] if row else 0


def stock_info(conn, format_id):
    """{quantity, left, threshold} ou None si le stock n'est pas renseigné."""
    name, _ = _stock_table(conn)
    if not name:
        return None
    row = conn.execute(f'SELECT * FROM "{name}" WHERE format_id = ?', (format_id,)).fetchone()
    if not row:
        return None
    base = conn.execute("SELECT since FROM stock_baseline WHERE format_id = ?", (format_id,)).fetchone()
    sold = _sold_since(conn, format_id, base["since"]) if base else 0
    qty = int(row["quantity"] or 0)
    return {
        "format_id": format_id,
        "quantity": qty,
        "left": max(qty - sold, 0),
        "threshold": int(row["low_stock_threshold"] or 0) or LOW_STOCK_DEFAULT,
    }


def set_stock(conn, book_id, quantity):
    name, cols = _stock_table(conn)
    if not name:
        raise RuntimeError("table de stock introuvable")
    fid = _physical_format_id(conn, book_id)
    _, _, title = _book_prices(conn, book_id)
    exists = conn.execute(f'SELECT 1 FROM "{name}" WHERE format_id = ?', (fid,)).fetchone()
    if exists:
        conn.execute(f'UPDATE "{name}" SET quantity = ? WHERE format_id = ?', (quantity, fid))
    else:
        values = {"book_id": book_id, "format_id": fid, "book_title": title, "format_label": "Livre papier",
                  "quantity": quantity, "low_stock_threshold": LOW_STOCK_DEFAULT}
        use = {k: v for k, v in values.items() if k in cols}
        marks = ", ".join("?" for _ in use)
        conn.execute(f'INSERT INTO "{name}" ({", ".join(use)}) VALUES ({marks})', tuple(use.values()))
    conn.execute("INSERT OR REPLACE INTO stock_baseline (format_id, since) VALUES (?, ?)", (fid, time.time()))
    conn.commit()
    return fid


def _author_books(conn, author_id):
    rows = conn.execute(
        "SELECT book_id, assigned_at FROM author_books WHERE author_id = ? ORDER BY book_id", (author_id,)
    ).fetchall()
    out = []
    for r in rows:
        e, p, title = _book_prices(conn, r["book_id"])
        fid = _physical_format_id(conn, r["book_id"])
        out.append({
            "book_id": r["book_id"],
            "title": title,
            "ebook_price": e,
            "physical_price": p,
            "stock": stock_info(conn, fid) if p > 0 else None,
        })
    return out


# ─────────────────────────────────────────────────────────
#  Commandes de livres physiques
# ─────────────────────────────────────────────────────────

def physical_orders(conn, author_id, limit=100):
    delivery = _has_table(conn, "order_delivery")
    d_sel = ("d.first_name AS d_first, d.last_name AS d_last, d.phone AS d_phone, d.address AS d_address, "
             "d.district AS d_district, d.city AS d_city, d.country AS d_country") if delivery else \
            "'' AS d_first, '' AS d_last, '' AS d_phone, '' AS d_address, '' AS d_district, '' AS d_city, '' AS d_country"
    d_join = "LEFT JOIN order_delivery d ON d.reference = o.reference" if delivery else ""
    rows = conn.execute(
        f"""SELECT o.reference, o.book_id, o.format_id, o.amount, CAST(o.updated_at AS REAL) AS t,
                   oa.fulfillment AS fulfillment, aos.status AS author_status, {d_sel}
            FROM orders o
            JOIN author_books ab ON ab.book_id = o.book_id AND ab.author_id = ?
            LEFT JOIN order_admin oa ON oa.reference = o.reference
            LEFT JOIN author_order_status aos ON aos.reference = o.reference
            {d_join}
            WHERE o.status = 'paid'
              AND o.format_id LIKE '%physique%' AND o.format_id NOT LIKE '%,%'
              AND CAST(o.updated_at AS REAL) >= ab.assigned_at
              AND COALESCE(oa.refunded, 0) = 0
            ORDER BY t DESC LIMIT ?""",
        (author_id, limit),
    ).fetchall()
    out = []
    for r in rows:
        if r["fulfillment"] == "livree":
            status = "livree"
        elif r["author_status"] == "envoyee":
            status = "envoyee"
        else:
            status = "a_preparer"
        name = " ".join(x for x in (r["d_first"], r["d_last"]) if x).strip()
        _, _, title = _book_prices(conn, r["book_id"])
        out.append({
            "reference": r["reference"],
            "short": "NGU-" + str(r["reference"]).split("-", 1)[-1].replace("-", "")[:8].upper(),
            "date": datetime.fromtimestamp(r["t"], tz=timezone.utc).strftime("%Y-%m-%d"),
            "title": title,
            "amount": int(round(float(r["amount"] or 0))),
            "status": status,
            "customer": {
                "name": name, "phone": r["d_phone"] or "", "address": r["d_address"] or "",
                "district": r["d_district"] or "", "city": r["d_city"] or "", "country": r["d_country"] or "",
            },
        })
    return out


# ─────────────────────────────────────────────────────────
#  Versements
# ─────────────────────────────────────────────────────────

def next_payout_date(today=None):
    today = today or datetime.now(timezone.utc)
    year, month = today.year, today.month
    if today.day > 25:
        month += 1
        if month == 13:
            month, year = 1, year + 1
    return f"{year:04d}-{month:02d}-25"


def earned_by_kind(conn, author_id):
    rows = conn.execute(
        """SELECT COALESCE(o.format_id, '') AS f, COALESCE(SUM(s.author_share), 0) AS earned, COUNT(*) AS n
           FROM author_sales s LEFT JOIN orders o ON o.reference = s.reference
           WHERE s.author_id = ? AND s.voided = 0 GROUP BY f""",
        (author_id,),
    ).fetchall()
    out = {"ebook": {"earned": 0, "sold": 0}, "physique": {"earned": 0, "sold": 0}}
    for r in rows:
        kind = "physique" if "physique" in r["f"] else "ebook"
        out[kind]["earned"] += r["earned"]
        out[kind]["sold"] += r["n"]
    return out


# ─────────────────────────────────────────────────────────
#  Routes
# ─────────────────────────────────────────────────────────

def register(app, get_db, require_admin, require_author, sync_sales):
    A = _authors()

    def _issue_link(conn, author, purpose):
        token = secrets.token_urlsafe(32)
        conn.execute(
            """INSERT INTO author_login_tokens (token_hash, author_id, expires_at, created_at, purpose)
               VALUES (?, ?, ?, ?, ?)""",
            (hashlib.sha256(token.encode()).hexdigest(), author["id"],
             time.time() + A.LOGIN_TOKEN_TTL, time.time(), purpose),
        )
        conn.commit()
        threading.Thread(
            target=A.send_login_email,
            args=(author["email"], author["name"], A.LOGIN_LINK_BASE + token, purpose),
            daemon=True,
        ).start()

    # ── Connexion par mot de passe ────────────────────────────────

    @app.route("/api/author/login", methods=["POST"])
    def ngu_author_password_login():
        data = request.json or {}
        email = (data.get("email") or "").strip().lower()
        password = data.get("password") or ""
        if not email or not password:
            return jsonify({"error": "invalid"}), 401
        conn = get_db()
        now = time.time()
        conn.execute("DELETE FROM author_login_fails WHERE t < ?", (now - FAIL_WINDOW,))
        fails = conn.execute(
            "SELECT COUNT(*) AS n FROM author_login_fails WHERE email = ?", (email,)
        ).fetchone()["n"]
        if fails >= MAX_FAILS:
            conn.commit()
            conn.close()
            return jsonify({"error": "too_many"}), 429
        row = conn.execute("SELECT * FROM authors WHERE email = ? AND active = 1", (email,)).fetchone()
        ok = bool(row and row["password_hash"] and check_password(password, row["password_hash"]))
        if not ok:
            conn.execute("INSERT INTO author_login_fails (email, t) VALUES (?, ?)", (email, now))
            conn.commit()
            conn.close()
            return jsonify({"error": "invalid"}), 401
        conn.execute("DELETE FROM author_login_fails WHERE email = ?", (email,))
        conn.execute("UPDATE authors SET last_login_at = ? WHERE id = ?", (now, row["id"]))
        conn.commit()
        conn.close()
        return jsonify({"token": A.make_author_session(row["id"]), "name": row["name"]})

    @app.route("/api/author/set-password", methods=["POST"])
    def ngu_author_set_password():
        data = request.json or {}
        author_id = A.read_set_token(data.get("set_token") or "")
        if not author_id:
            return jsonify({"error": "expired"}), 400
        if not _valid_new_password(data.get("password")):
            return jsonify({"error": "weak"}), 400
        conn = get_db()
        row = conn.execute("SELECT * FROM authors WHERE id = ? AND active = 1", (author_id,)).fetchone()
        if not row:
            conn.close()
            return jsonify({"error": "expired"}), 400
        conn.execute("UPDATE authors SET password_hash = ? WHERE id = ?", (hash_password(data["password"]), author_id))
        conn.commit()
        conn.close()
        return jsonify({"token": A.make_author_session(author_id), "name": row["name"]})

    @app.route("/api/author/change-password", methods=["POST"])
    @require_author
    def ngu_author_change_password():
        data = request.json or {}
        if not _valid_new_password(data.get("new_password")):
            return jsonify({"error": "weak"}), 400
        if not g.author["password_hash"] or not check_password(data.get("current_password") or "", g.author["password_hash"]):
            return jsonify({"error": "wrong_password"}), 400
        conn = get_db()
        conn.execute("UPDATE authors SET password_hash = ? WHERE id = ?",
                     (hash_password(data["new_password"]), g.author["id"]))
        conn.commit()
        conn.close()
        return jsonify({"status": "ok"})

    # ── Compte ────────────────────────────────────────────────────

    @app.route("/api/author/me", methods=["GET"])
    @require_author
    def ngu_author_me():
        a = g.author
        return jsonify({
            "name": a["name"], "email": a["email"], "payout_phone": a["payout_phone"],
            "commission_percent": round(a["commission_rate"] * 100, 2),
            "contract_status": a["contract_status"], "contract_signed_at": a["contract_signed_at"],
            "contract_url": a["contract_url"],
            "has_password": bool(a["password_hash"]),
        })

    @app.route("/api/author/me", methods=["PUT"])
    @require_author
    def ngu_author_update_me():
        phone = str((request.json or {}).get("payout_phone") or "").strip()[:40]
        conn = get_db()
        conn.execute("UPDATE authors SET payout_phone = ? WHERE id = ?", (phone, g.author["id"]))
        conn.commit()
        conn.close()
        return jsonify({"status": "ok"})

    # ── Tableau de bord ───────────────────────────────────────────

    @app.route("/api/author/space", methods=["GET"])
    @require_author
    def ngu_author_space():
        aid = g.author["id"]
        conn = get_db()
        sync_sales(conn)
        totals = A.author_totals(conn, aid)
        books = _author_books(conn, aid)
        orders = physical_orders(conn, aid, limit=200)
        month = datetime.now(timezone.utc).strftime("%Y-%m")
        m = conn.execute(
            """SELECT COUNT(*) AS sold, COALESCE(SUM(author_share), 0) AS earned FROM author_sales
               WHERE author_id = ? AND voided = 0 AND strftime('%Y-%m', sold_at, 'unixepoch') = ?""",
            (aid, month),
        ).fetchone()
        sales = conn.execute(
            """SELECT s.sold_at, s.gross, s.author_share, COALESCE(o.format_id, '') AS f,
                      s.book_id
               FROM author_sales s LEFT JOIN orders o ON o.reference = s.reference
               WHERE s.author_id = ? AND s.voided = 0 ORDER BY s.sold_at DESC LIMIT 30""",
            (aid,),
        ).fetchall()
        payouts = conn.execute(
            "SELECT paid_at, amount, note FROM author_payouts WHERE author_id = ? ORDER BY paid_at DESC", (aid,)
        ).fetchall()
        kinds = earned_by_kind(conn, aid)
        titles = {b["book_id"]: b["title"] for b in books}
        low = [{"title": b["title"], "left": b["stock"]["left"]} for b in books
               if b["stock"] and b["stock"]["left"] <= b["stock"]["threshold"]]
        conn.close()
        return jsonify({
            "author": {"name": g.author["name"], "commission_percent": round(g.author["commission_rate"] * 100, 2)},
            "totals": totals,
            "month": {"sold": m["sold"], "earned": m["earned"]},
            "next_payout": {"date": next_payout_date(), "amount": totals["balance"]},
            "kinds": kinds,
            "to_prepare": sum(1 for o in orders if o["status"] == "a_preparer"),
            "low_stock": low,
            "books": books,
            "recent_sales": [
                {"date": A._date(s["sold_at"]), "title": titles.get(s["book_id"], s["book_id"]),
                 "kind": "physique" if "physique" in s["f"] else "ebook",
                 "gross": s["gross"], "earned": s["author_share"]}
                for s in sales
            ],
            "payouts": [
                {"date": A._date(p["paid_at"]), "amount": p["amount"], "note": p["note"]} for p in payouts
            ],
        })

    # ── Stock ─────────────────────────────────────────────────────

    @app.route("/api/author/stock", methods=["POST"])
    @require_author
    def ngu_author_set_stock():
        data = request.json or {}
        book_id = str(data.get("book_id") or "")
        try:
            quantity = int(data.get("quantity"))
        except (TypeError, ValueError):
            return jsonify({"error": "quantité invalide"}), 400
        if quantity < 0 or quantity > 100000:
            return jsonify({"error": "quantité invalide"}), 400
        conn = get_db()
        owned = conn.execute(
            "SELECT 1 FROM author_books WHERE author_id = ? AND book_id = ?", (g.author["id"], book_id)
        ).fetchone()
        if not owned:
            conn.close()
            return jsonify({"error": "livre introuvable"}), 404
        _, physical, _ = _book_prices(conn, book_id)
        if physical <= 0:
            conn.close()
            return jsonify({"error": "Ce livre n'a pas de version papier."}), 400
        try:
            fid = set_stock(conn, book_id, quantity)
        except RuntimeError as e:
            conn.close()
            return jsonify({"error": str(e)}), 500
        info = stock_info(conn, fid)
        conn.close()
        return jsonify({"status": "ok", "stock": info})

    # ── Commandes de livres physiques ─────────────────────────────

    @app.route("/api/author/orders", methods=["GET"])
    @require_author
    def ngu_author_orders():
        conn = get_db()
        out = physical_orders(conn, g.author["id"])
        conn.close()
        return jsonify(out)

    @app.route("/api/author/orders/<path:reference>/status", methods=["POST"])
    @require_author
    def ngu_author_order_status(reference):
        status = (request.json or {}).get("status")
        if status not in ORDER_STATUSES:
            return jsonify({"error": "statut invalide"}), 400
        conn = get_db()
        mine = [o for o in physical_orders(conn, g.author["id"], limit=1000) if o["reference"] == reference]
        if not mine:
            conn.close()
            return jsonify({"error": "commande introuvable"}), 404
        if mine[0]["status"] == "livree":
            conn.close()
            return jsonify({"error": "Cette commande est déjà livrée."}), 400
        conn.execute(
            "INSERT OR REPLACE INTO author_order_status (reference, status, updated_at) VALUES (?, ?, ?)",
            (reference, status, time.time()),
        )
        conn.commit()
        conn.close()
        return jsonify({"status": "ok"})

    # ── Admin : vue étendue d'un auteur ───────────────────────────

    @app.route("/api/admin/authors/<int:author_id>/space", methods=["GET"])
    @require_admin
    def ngu_admin_author_space(author_id):
        conn = get_db()
        sync_sales(conn)
        a = conn.execute("SELECT * FROM authors WHERE id = ?", (author_id,)).fetchone()
        if not a:
            conn.close()
            return jsonify({"error": "not found"}), 404
        totals = A.author_totals(conn, author_id)
        books = _author_books(conn, author_id)
        orders = physical_orders(conn, author_id, limit=50)
        kinds = earned_by_kind(conn, author_id)
        conn.close()
        if not a["active"]:
            account = "desactive"
        elif a["password_hash"]:
            account = "actif"
        elif a["last_login_at"]:
            account = "sans_mot_de_passe"
        else:
            account = "invite"
        return jsonify({
            "account": {
                "status": account,
                "has_password": bool(a["password_hash"]),
                "last_login": A._date(a["last_login_at"]) if a["last_login_at"] else "",
            },
            "contract": {"status": a["contract_status"], "signed_at": a["contract_signed_at"], "url": a["contract_url"]},
            "fee": {"paid": bool(a["fee_paid"]), "paid_at": a["fee_paid_at"], "amount": 10000},
            "books": books,
            "orders": orders,
            "kinds": kinds,
            "next_payout": {"date": next_payout_date(), "amount": totals["balance"]},
        })

    @app.route("/api/admin/authors/<int:author_id>/send-link", methods=["POST"])
    @require_admin
    def ngu_admin_author_send_link(author_id):
        conn = get_db()
        a = conn.execute("SELECT * FROM authors WHERE id = ? AND active = 1", (author_id,)).fetchone()
        if not a:
            conn.close()
            return jsonify({"error": "auteur introuvable ou désactivé"}), 404
        _issue_link(conn, a, "first")
        conn.close()
        return jsonify({"status": "ok"})

    @app.route("/api/admin/authors/<int:author_id>/reset-password", methods=["POST"])
    @require_admin
    def ngu_admin_author_reset_password(author_id):
        conn = get_db()
        a = conn.execute("SELECT * FROM authors WHERE id = ? AND active = 1", (author_id,)).fetchone()
        if not a:
            conn.close()
            return jsonify({"error": "auteur introuvable ou désactivé"}), 404
        conn.execute("UPDATE authors SET password_hash = '' WHERE id = ?", (author_id,))
        conn.commit()
        _issue_link(conn, a, "reset")
        conn.close()
        return jsonify({"status": "ok"})
