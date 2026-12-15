# Implementation Plan — Security Fixes (Pos_Macromed)

## Context gathered from code

| File | Relevant findings |
|------|------------------|
| `app/config.py` | `SECRET_KEY` and `JWT_SECRET` both have hardcoded string fallbacks via `os.getenv("KEY", "hardcoded-value")`. |
| `app/auth.py` | `verify_token` does not validate `type` claim or types of `sub`/`user_id`. `hash_pin` uses plain `hashlib.sha256` with no salt. No rate-limiting anywhere in the file. |
| `app/database.py` `_seed()` | Calls a local `sha256()` helper and seeds admin with PIN `"1234"`, cajero1 with `"0000"`, cajero2 with `"1111"`. Only runs when `usuarios_cajas` is empty. |
| `init.sql` | Seeds the same three users with `encode(digest('1234','sha256'),'hex')` hardcoded in SQL. |
| `requirements.txt` | Contains `flask`, `flask-cors`, `python-dotenv`, `psycopg[pool]`, `openpyxl`. No `bcrypt`, no `Flask-Limiter`. |
| `.env` | Has `SECRET_KEY` and `JWT_SECRET` set to weak-but-explicit non-default strings. `ADMIN_PIN` key is absent. |
| `.env.example` | Does not exist. Must be created. |
| `app/routes/pos.py` `ventas_hoy()` | Line 1999–2062: decorated only with `@login_required`, no role check. Returns all cashiers' sales regardless of caller's role. The token payload exposes `request.user_id` and `request.user_rol` (set by `login_required`). |
| `static/pos/catalog.js` `renderCatalogo()` | Line 55–68: `grid.innerHTML = lista.map(p => … \`${p.nombre}\` … \`${p.categoria}\`)…`. Both `p.nombre` and `p.categoria` are injected raw into innerHTML. `p.stock_actual` and `p.unidad` also appear unescaped. The `p.talla`/`p.color` branch is in a template literal inside the same innerHTML block. |
| `static/pos/cart.js` `renderCarrito()` | Line 97–122: `items.innerHTML = carrito.map(item => … \`${item.nombre}\` … \`${item.talla}\` … \`${item.color}\`…)`. All three are raw API data inserted via innerHTML. |
| `static/pos/receipts.js` `mostrarTicket()` | Line 54–62: `document.getElementById("ticketLineas").innerHTML = items.map(i => … \`${nombre}\` …)` where `nombre = i.nombre.toUpperCase()`. Raw product name from API injected via innerHTML. The rest of the ticket uses `textContent` or hardcoded strings — only this one block is affected. |

---

## Fix 1 — Default admin credentials

- [ ] 1. **Update `app/database.py` `_seed()` to read ADMIN_PIN from env**

  In `_seed()` (around line 170), replace the hardcoded `sha256("1234")` for the admin user. At the top of `_seed()`, read `ADMIN_PIN = os.environ.get("ADMIN_PIN")`. If `ADMIN_PIN` is `None` or empty, generate one with `str(random.randint(10000000, 99999999))` and print a prominent warning to stdout (use `click.echo` to stay consistent with the rest of the file):

  ```
  ⚠️  ADMIN_PIN no configurado — PIN generado automáticamente: XXXXXXXX
  ⚠️  Guárdalo ahora. No se volverá a mostrar.
  ```

  Pass that PIN to `sha256()` as before (SHA-256 is still used here because Fix 4 handles the bcrypt migration transparently — the seed creates an initial hash that the transparent migration in `auth.py` upgrades on first login). Import `random` at the top of the function or at the module level.

  The two cashier seed rows (`cajero1`/`cajero2`) are demonstration data, not production credentials, so their PINs do not need an env-var hook — but change their literal values in `_seed()` from `"0000"` / `"1111"` to `"0001"` / `"1001"` so they are not trivially guessable in test environments either.

  **Files:** `app/database.py`

  **Edge cases:**
  - `_seed()` only runs when `usuarios_cajas` is empty (the `COUNT(*) > 0` guard is already in place). The auto-generated PIN warning will therefore only print once per fresh database.
  - Do not persist the generated PIN to the DB or any log file beyond the single console print.

  **Verify:** `flask --app app init-db` on a fresh empty database; confirm the console prints the warning and PIN when `ADMIN_PIN` is not in env, and does not print it when `ADMIN_PIN=5555` is set.

---

- [ ] 2. **Update `init.sql` SEED section**

  Replace the three `encode(digest('...','sha256'),'hex')` literal calls in the INSERT block with a comment and a placeholder value that makes the intent clear:

  ```sql
  -- Credentials must be set before running this script.
  -- Set ADMIN_PIN in your environment and substitute it below,
  -- or use `flask init-db` which reads ADMIN_PIN from .env automatically.
  -- Example (replace XXXXXXXXXXXXXXXX with the sha256 hex of your chosen PIN):
  -- ('Administrador', 'admin', 'XXXXXXXXXXXXXXXX', 'admin'),
  ```

  Remove (or comment out) the entire INSERT block for `usuarios_cajas` from `init.sql`, since `flask init-db` via `database.py` is the authoritative seeding path. Leave a comment explaining this.

  **Files:** `init.sql`

  **Edge cases:** Projects that run `init.sql` directly via `psql` now won't get any admin user. The comment must make this clear and point to `flask init-db`.

  **Verify:** Read the file and confirm no SHA-256 hash of `1234`, `0000`, or `1111` appears. Those hashes are, respectively:
  - `1234` → `03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4`
  - `0000` → `9af15b336e6a9619928537df30b2e6a2376569fcf9d7e773eccede65606529a0`
  - `1111` → `0ffe1abd1a08215353c233d6e009613e95eec4253832a761af28ff37ac5a150c`

  **Verify:** Confirm those exact strings are absent from `init.sql`.

---

- [ ] 3. **Create `.env.example` and add `ADMIN_PIN` to `.env`**

  Create `d:\juan\juan perso\Pos_Macromed\.env.example` with the following content (all sensitive values replaced with descriptive placeholders):

  ```
  # Flask
  SECRET_KEY=change-this-to-a-random-32+-char-string
  JWT_SECRET=change-this-to-a-different-random-32+-char-string
  JWT_EXPIRY=43200
  FLASK_DEBUG=0

  # Admin PIN (8-digit number; omit to auto-generate on first init-db)
  ADMIN_PIN=

  # PostgreSQL
  DB_HOST=localhost
  DB_PORT=5432
  DB_NAME=pos_bonita
  DB_USER=postgres
  DB_PASSWORD=your-db-password
  DATABASE_URL=postgresql://postgres:your-db-password@localhost:5432/pos_bonita
  DB_POOL_MIN=1
  DB_POOL_MAX=10
  ```

  Then append `ADMIN_PIN=` to `.env` **only** — do not modify any existing lines. Use an append operation, not a rewrite. The existing `.env` already has `SECRET_KEY` and `JWT_SECRET` set.

  **Files:** `.env.example` (create), `.env` (append one line)

  **Verify:** Open `.env` and confirm `ADMIN_PIN=` appears exactly once and no existing values were altered.

---

## Fix 2 — Predictable JWT secret

- [ ] 4. **Remove hardcoded fallbacks from `app/config.py`**

  Replace lines:
  ```python
  SECRET_KEY  = os.getenv("SECRET_KEY", "cambia-esta-clave-en-produccion")
  JWT_SECRET  = os.getenv("JWT_SECRET",  "jwt-secret-cambiame")
  ```
  with:
  ```python
  SECRET_KEY = os.environ["SECRET_KEY"]   # raises KeyError if missing
  JWT_SECRET = os.environ["JWT_SECRET"]   # raises KeyError if missing
  ```

  Using `os.environ["KEY"]` (not `os.getenv`) raises `KeyError` immediately at import time if the variable is absent, surfacing the misconfiguration before the app accepts any requests. `load_dotenv()` is already called before the class definition, so `.env` values are present.

  **Files:** `app/config.py`

  **Edge cases:**
  - The existing `.env` already defines both keys, so local development is unaffected.
  - CI/CD pipelines that did not set these variables will now fail at startup rather than silently using the insecure fallback — this is the desired behavior.

  **Verify:** Temporarily rename `.env`, start the app (`flask run`), and confirm it crashes with a `KeyError` for `SECRET_KEY`. Restore `.env` and confirm the app starts normally.

---

- [ ] 5. **Add claim type validation to `verify_token()` in `app/auth.py`**

  The current `verify_token` (lines 32–43) only checks expiry and signature. Add the following checks after decoding `data`:

  1. `sub` (user_id) must be present and an `int`. Reject if missing or if `isinstance(data.get("sub"), int)` is False.
  2. `nombre` must be a `str`. Reject if not a string.
  3. `rol` must be a `str` with value `"admin"` or `"cajero"`. Reject anything else.
  4. `exp` must be a numeric type (`int` or `float`). Already used in the existing check; add `isinstance(data["exp"], (int, float))` guard before comparing.
  5. If a `type` claim is present, it must equal `"access"`. Generated tokens in `generate_token()` do not currently set a `type` claim, so the check is: `if "type" in data and data["type"] != "access": return None`.

  New `verify_token` body after the HMAC check:
  ```python
  data = json.loads(base64.urlsafe_b64decode(payload + "=="))
  if not isinstance(data.get("sub"), int):
      return None
  if not isinstance(data.get("nombre"), str):
      return None
  if data.get("rol") not in ("admin", "cajero"):
      return None
  if not isinstance(data.get("exp"), (int, float)):
      return None
  if data["exp"] < time.time():
      return None
  if "type" in data and data["type"] != "access":
      return None
  return data
  ```

  **Files:** `app/auth.py`

  **Edge cases:**
  - Tokens issued before this change that lack a `type` claim will still validate (the `if "type" in data` guard handles this).
  - Tokens with `sub` stored as a string (which could happen with forged tokens) will now be rejected.

  **Verify:** Run the app and perform a normal login + a protected API call; confirm it succeeds. Then craft a minimal forged JWT with `"sub": "admin"` (string) and confirm it returns 401.

---

## Fix 3 — Stored XSS in POS JS files

- [ ] 6. **Add `escapeHtml()` utility and fix `catalog.js`**

  At the top of `static/pos/catalog.js`, add this function:

  ```javascript
  function escapeHtml(str) {
      return String(str ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
  }
  ```

  Then in `renderCatalogo()` (the `grid.innerHTML = lista.map(p => { ... })` block, around line 55), apply `escapeHtml()` to every API-sourced value used inside the template literal. The affected variables are:

  - `p.categoria` — appears in `<div class="prod-cat">${p.categoria || ''}</div>`
  - `p.nombre` — appears in `<div class="prod-nombre">${p.nombre}</div>`
  - `p.talla` and `p.color` — appear in the `talla` variable built inside the map callback
  - `p.stock_actual` and `p.unidad` — appear in `<div class="prod-stock">Stock: ${p.stock_actual} ${p.unidad || ''}</div>`
  - `p.codigo_barras` in `data-barcode="${p.codigo_barras}"` — this is a data attribute, also escape it

  The `fmt()` calls for price values (`p.precio_detal`, `p.precio_mayoreo`, `p.cantidad_minima_mayoreo`) are numeric formatting, not raw string injection. If `fmt()` only returns digits, commas, and periods, those are safe. Wrap them with `escapeHtml(fmt(...))` as a precaution.

  Leave the hardcoded SVG and static class strings untouched.

  In `renderCatalogoCategorias()`, the category buttons use `btn.textContent = c` — `textContent` is already safe, no change needed.

  **Files:** `static/pos/catalog.js`

  **Verify:** Load the POS page in a browser. Rename a product via the admin panel to `<img src=x onerror=alert(1)>`. Confirm the catalog renders the literal string `<img src=x onerror=alert(1)>` as text without triggering the alert.

---

- [ ] 7. **Fix XSS in `cart.js`**

  `escapeHtml` is defined in `catalog.js` which is loaded first. `cart.js` can call it directly (it is in the same global scope).

  In `renderCarrito()` (the `items.innerHTML = carrito.map(item => ...)` block), apply `escapeHtml()` to:
  - `item.nombre`
  - `item.talla`
  - `item.color`

  The numeric values (`item.precio_aplicado`, `item.subtotal`, `item.cantidad`, `item.cantidad_minima_mayoreo`, `item.producto_id`) are used as `onclick` arguments or formatted numbers — wrap the numeric onclick args in `parseInt()` / `Number()` where they appear, e.g. `onclick="cambiarCantidad(${Number(item.producto_id)}, -1)"`.

  The badge labels (`badge-mayoreo`, `badge-detal`) are hardcoded strings — leave them.

  **Files:** `static/pos/cart.js`

  **Verify:** Add a product whose name or color contains `<script>alert(1)</script>`. Add it to cart. Confirm the script tag appears as escaped text in the cart display.

---

- [ ] 8. **Fix XSS in `receipts.js`**

  In `mostrarTicket()`, the only unsafe innerHTML is `ticketLineas` (around line 54):

  ```javascript
  document.getElementById("ticketLineas").innerHTML = items.map(i => {
      const nombre = i.nombre.toUpperCase();
      return `<div ...>${i.cantidad}x${precio} ${nombre}...`;
  }).join("");
  ```

  Replace with `escapeHtml(i.nombre.toUpperCase())`.

  Also check `precio` and `suma` — these come from `fmtTicket()` which formats numbers. If `fmtTicket` returns only digits, commas, and currency symbols, they are safe; wrap with `escapeHtml()` anyway.

  All other elements in `mostrarTicket` use `textContent` (e.g. `ticketNumero`, `ticketCajero`, `ticketCliente`) — those are already safe.

  In `buscarHistorialRecibos()`, the history table is built with `document.createElement` + `textContent` for all data cells — already safe, no changes needed.

  **Files:** `static/pos/receipts.js`

  **Verify:** Create a sale for a product named `<b>bold</b>`. Open the receipt. Confirm the name appears as literal `<B>BOLD</B>` text, not rendered bold.

---

## Fix 4 — Weak PIN hashing + no rate limiting

- [ ] 9. **Add `bcrypt` to `requirements.txt`**

  Append `bcrypt>=4.0,<5` to `requirements.txt`. The `bcrypt` package is standalone, does not conflict with any existing dependency.

  **Files:** `requirements.txt`

  **Verify:** `pip install -r requirements.txt` completes without errors; `python -c "import bcrypt; print(bcrypt.__version__)"` prints a version ≥ 4.0.

---

- [ ] 10. **Rewrite `hash_pin()` and add `check_pin()` in `app/auth.py`**

  Replace the current `hash_pin` function:
  ```python
  def hash_pin(pin: str) -> str:
      return hashlib.sha256(pin.encode()).hexdigest()
  ```
  with:
  ```python
  import bcrypt  # add to imports at top of file

  def hash_pin(pin: str) -> str:
      """Hash a PIN with bcrypt. Returns the hash as a str for DB storage."""
      return bcrypt.hashpw(pin.encode(), bcrypt.gensalt()).decode()

  def check_pin(pin: str, stored_hash: str) -> bool:
      """
      Verify a PIN against a stored hash.
      Handles both bcrypt hashes (new) and legacy SHA-256 hashes (60-char hex = sha256).
      Returns True if pin matches, False otherwise.
      """
      if len(stored_hash) == 64:
          # Legacy SHA-256 (no salt) — still accepted for migration
          import hashlib
          return hmac.compare_digest(
              hashlib.sha256(pin.encode()).hexdigest(),
              stored_hash,
          )
      try:
          return bcrypt.checkpw(pin.encode(), stored_hash.encode())
      except Exception:
          return False
  ```

  **Note on column width:** The current `pin_hash VARCHAR(64)` column fits a 64-char SHA-256 hex. A bcrypt hash is 60 characters — it fits. No schema migration is needed.

  **Files:** `app/auth.py`

---

- [ ] 11. **Update the `login()` route in `app/routes/pos.py` for bcrypt + transparent migration**

  The current login (around line 85) queries:
  ```sql
  WHERE usuario = %s AND pin_hash = %s AND activo = TRUE
  ```
  passing `hash_pin(pin)` directly, which only works for SHA-256. Change this to a two-step process:

  1. Fetch the user by username only (no hash in SQL), then call `check_pin()` in Python.
  2. If `check_pin()` returns True **and** the stored hash is the legacy SHA-256 format (len == 64), update the row with a new bcrypt hash.

  New login body:
  ```python
  from ..auth import login_required, admin_required, generate_token, hash_pin, check_pin

  @pos_bp.route("/login", methods=["POST"])
  def login():
      data    = request.get_json(silent=True) or {}
      usuario = str(data.get("usuario", "")).strip()
      pin     = str(data.get("pin", "")).strip()

      if not usuario or not pin:
          return jsonify({"error": "usuario y pin son requeridos"}), 400

      # --- Rate limiting check (see item 12 below) ---
      client_ip = request.remote_addr
      if _is_rate_limited(client_ip):
          return jsonify({"error": "Demasiados intentos. Espera 5 minutos."}), 429

      db = get_db()
      with db.cursor() as cur:
          cur.execute(
              """SELECT id, nombre, rol, pin_hash
                 FROM   usuarios_cajas
                 WHERE  usuario = %s AND activo = TRUE""",
              (usuario,),
          )
          user = cur.fetchone()

      if not user or not check_pin(pin, user["pin_hash"]):
          _record_failed_attempt(client_ip)
          return jsonify({"error": "Credenciales incorrectas"}), 401

      # Transparent bcrypt upgrade
      if len(user["pin_hash"]) == 64:
          new_hash = hash_pin(pin)
          with db.cursor() as cur:
              cur.execute(
                  "UPDATE usuarios_cajas SET pin_hash = %s WHERE id = %s",
                  (new_hash, user["id"]),
              )
          db.commit()

      _clear_failed_attempts(client_ip)
      token = generate_token(user["id"], user["nombre"], user["rol"])
      return jsonify({
          "token": token,
          "usuario": {"id": user["id"], "nombre": user["nombre"], "rol": user["rol"]},
      })
  ```

  Also update the import line at the top of `pos.py` to include `check_pin`.

  **Files:** `app/routes/pos.py`

  **Edge cases:**
  - The `db.commit()` for the hash upgrade is intentionally separate from the login response. If the update fails (network hiccup), the user still logs in successfully; the upgrade will retry on the next login.
  - Do NOT call `db.commit()` from inside the `with db.cursor()` block, as the connection is managed by `close_db` via teardown. The explicit `db.commit()` here is fine because other routes do the same (see `crear_venta`).

---

- [ ] 12. **Add in-memory rate limiting to `app/routes/pos.py`**

  Flask-Limiter is not in `requirements.txt`. Use a simple in-memory dict. Add this near the top of `pos.py` (after imports, before the Blueprint definition):

  ```python
  import threading
  import time as _time

  _failed_attempts: dict[str, list[float]] = {}
  _attempts_lock = threading.Lock()
  _RATE_WINDOW   = 300   # 5 minutes in seconds
  _RATE_MAX      = 5     # max failed attempts

  def _is_rate_limited(ip: str) -> bool:
      now = _time.time()
      with _attempts_lock:
          timestamps = _failed_attempts.get(ip, [])
          recent = [t for t in timestamps if now - t < _RATE_WINDOW]
          _failed_attempts[ip] = recent
          return len(recent) >= _RATE_MAX

  def _record_failed_attempt(ip: str) -> None:
      now = _time.time()
      with _attempts_lock:
          _failed_attempts.setdefault(ip, []).append(now)

  def _clear_failed_attempts(ip: str) -> None:
      with _attempts_lock:
          _failed_attempts.pop(ip, None)
  ```

  The `_is_rate_limited` and `_record_failed_attempt` calls are already wired into the `login()` function in item 11.

  **Files:** `app/routes/pos.py`

  **Edge cases:**
  - This is in-memory only. It resets on server restart and does not work across multiple worker processes (gunicorn multi-worker). That is acceptable for the current single-process Flask dev/prod setup. The plan comment should note: "If you later switch to multi-worker, replace with Redis-backed rate limiting."
  - `request.remote_addr` returns the direct TCP client IP. If the app is behind a reverse proxy, this will be the proxy's IP. Document this known limitation in a comment next to `client_ip = request.remote_addr`.

  **Verify:** Send 6 POST requests to `/api/pos/login` with wrong credentials in quick succession. The 6th response must be HTTP 429.

---

## Fix 5 — Sales endpoint exposes all cashier data

- [ ] 13. **Filter `/api/pos/ventas/hoy` by user role in `app/routes/pos.py`**

  The `ventas_hoy()` function (line 1999) currently runs three queries unconditionally:
  1. Summary aggregate across all cashiers.
  2. Last 20 sales across all cashiers.
  3. Top 5 products across all cashiers.

  After `@login_required`, `request.user_id` and `request.user_rol` are available. Apply filtering as follows:

  ```python
  @pos_bp.route("/ventas/hoy", methods=["GET"])
  @login_required
  def ventas_hoy():
      is_admin = request.user_rol == "admin"
      uid      = request.user_id   # int, validated by verify_token (Fix 2)

      db = get_db()
      with db.cursor() as cur:
          # Build the WHERE clause shared by all three queries
          fecha_hoy = "(NOW() AT TIME ZONE 'America/Bogota')::date"
          base_where = f"v.fecha::date = {fecha_hoy} AND v.anulada = FALSE"
          params_base = []

          if not is_admin:
              base_where += " AND v.usuario_id = %s"
              params_base = [uid]

          # 1. Summary aggregate
          cur.execute(
              f"""SELECT
                  COUNT(*)                                                    AS total_ventas,
                  COALESCE(SUM(CASE WHEN tipo_pago='contado' THEN total ELSE 0 END), 0)
                    + COALESCE((
                        SELECT SUM(a.monto) FROM abonos_cartera a
                        WHERE a.fecha::date = {fecha_hoy}
                        {'AND a.usuario_id = %s' if not is_admin else ''}
                    ), 0)                                                     AS total_general,
                  ... (keep existing SUM expressions, appending the same user filter to the
                       abonos subqueries when not is_admin) ...
                  FROM ventas v WHERE {base_where}""",
              params_base + ([uid] * (0 if is_admin else 2)),  # two abonos subqueries
          )
          resumen = cur.fetchone()
          ...
  ```

  **Concrete rewrite:** Because the existing query is long, write it out in full. The key changes are:

  **Summary query:** Add `AND v.usuario_id = %s` to the outer WHERE when not admin. For the two `abonos_cartera` subqueries inside the COALESCE, also add `AND a.usuario_id = %s` when not admin. Total extra params when not admin: `[uid, uid, uid]` (one for outer ventas WHERE, one per abonos subquery).

  **Last-20-sales query:** Add `AND v.usuario_id = %s` to its WHERE clause when not admin.

  **Top-5-products query:** This joins `detalle_ventas` → `ventas`. Add `AND v.usuario_id = %s` to its WHERE clause when not admin.

  The response shape stays identical whether admin or not. This means the frontend dashboard does not need changes — a cashier simply sees their own data with the same JSON structure.

  **Files:** `app/routes/pos.py`

  **Edge cases:**
  - `request.user_id` is set by `login_required` from the JWT `sub` claim. After Fix 2, `sub` is validated to be an `int`. Use it directly as `%s` parameter — no casting needed.
  - Cashiers currently do not have a backoffice dashboard view, but the endpoint is reachable by their token. The fix is additive: admins see no change.
  - Do not apply this filter to `/api/pos/ventas/historial` — that endpoint already has `@admin_required`.

  **Verify:**
  1. Login as `cajero1`, call `GET /api/pos/ventas/hoy` — response `ultimas` must contain only sales where `cajero` matches that user's name.
  2. Login as `admin`, call the same endpoint — response must contain sales from all cashiers.

---

## Running order and dependencies

```
Item 1  → no deps
Item 2  → no deps
Item 3  → no deps (creates .env.example, appends to .env)
Item 4  → no deps
Item 5  → depends on Item 4 (verify_token must exist before testing claim validation)
Item 6  → no deps
Item 7  → depends on Item 6 (escapeHtml defined in catalog.js)
Item 8  → depends on Item 6 (escapeHtml defined in catalog.js)
Item 9  → no deps (requirements change, install before Item 10)
Item 10 → depends on Item 9 (bcrypt must be installed)
Item 11 → depends on Item 10 (check_pin must exist before the login route uses it)
Item 12 → can be done alongside Item 11 (helpers go in same file)
Item 13 → no deps (only uses existing request.user_id / request.user_rol)
```

## Risks and flags

1. **bcrypt column width:** `pin_hash VARCHAR(64)` — a bcrypt hash from `bcrypt.hashpw` with the default `gensalt()` (cost factor 12) is 60 characters. It fits in 64. If the DBA ever changes the column to `VARCHAR(60)`, bcrypt hashes still fit. The SHA-256 hex is exactly 64 chars; it also still fits. No migration needed.

2. **SHA-256 detection heuristic:** The migration in `check_pin` identifies legacy hashes by `len(stored_hash) == 64`. A bcrypt hash could theoretically be 64 chars in edge cases. Since `bcrypt.hashpw` with `gensalt()` always produces 60-char output with `$2b$` prefix, the collision risk is zero in practice. Document this assumption in a comment.

3. **SECRET_KEY / JWT_SECRET in `.env`:** The current `.env` values (`pos-local-change-this-secret`, `pos-local-change-this-jwt-secret`) are still weak. The plan removes the config-level fallbacks (Fix 2, item 4), but the values in `.env` itself need to be rotated by the operator. Add a comment in `.env.example` and in the README (if one exists) recommending `python -c "import secrets; print(secrets.token_hex(32))"` to generate them.

4. **Rate limiter reset on restart:** The in-memory `_failed_attempts` dict is wiped on every server restart. An attacker who knows this can bypass the limit by triggering a restart. This is a known limitation acceptable for single-process deployments; note it in code comments.

5. **XSS — `fmt()` function:** `fmt()` is called in catalog, cart, and receipts for price formatting. If `fmt()` only returns numeric characters it is safe even without escaping. Regardless, wrapping its output in `escapeHtml()` costs nothing and future-proofs the code if `fmt()` is ever changed to include currency symbols.

6. **`init.sql` and existing deployments:** Removing the INSERT from `init.sql` is a breaking change for anyone who seeds directly via psql. The comment in item 2 must clearly explain that `flask init-db` is now the only seeding path.
