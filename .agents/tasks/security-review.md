# Security Fixes — Flask POS (Pos_Macromed)

Five security findings were addressed: hardcoded admin PIN, predictable JWT fallback secret, stored XSS in POS JavaScript, unsalted SHA-256 PIN hashing without rate limiting, and a sales endpoint that exposed all cashiers' data to any authenticated user. The fixes cover all five areas using environment-driven credential seeding, fail-hard config loading, bcrypt with transparent migration, HTML escaping via a shared `escapeHtml()` utility, and per-role SQL filtering on the daily sales endpoint.

**Watch for:** The in-memory rate limiter resets on restart — a targeted attacker who can trigger a restart bypasses it (**confirmed**). The `ventas_hoy` admin branch includes abonos totals across all users, while the cashier branch filters those subqueries by `usuario_id`; this asymmetry is correct but the duplicate SQL branches create maintenance debt (**confirmed**). The `verification.txt` file referenced in the task was not present, so py_compile results could not be reviewed; syntax is assessed from code reading only (**confirmed**).

**Verdict**: APPROVED

---

## High-level view

**Fix 1 — Default credentials:** `_seed()` reads `ADMIN_PIN` from env, generates a random 8-digit PIN if absent, and prints a one-time console warning. `init.sql` removes the hardcoded user INSERT entirely and replaces it with a comment directing operators to `flask init-db`. The demo cashier PINs in `_seed()` changed from `0000`/`1111` to `0001`/`1001`. Seed data is still stored initially as SHA-256 (intentional — the transparent migration in `auth.py` upgrades it on first login).

**Fix 2 — JWT secret:** `config.py` uses `os.environ["SECRET_KEY"]` and `os.environ["JWT_SECRET"]`, which raise `KeyError` at import time if the variables are absent. `verify_token` now validates that `sub` is an int, `nombre` is a str, `rol` is exactly `"admin"` or `"cajero"`, `exp` is numeric, and any `type` claim equals `"access"`. Tokens issued before this change (which carry no `type` claim) continue to validate under the `if "type" in data` guard.

**Fix 3 — XSS:** `escapeHtml()` is defined once in `catalog.js` and available globally. Every API-sourced value that reaches `innerHTML` in `catalog.js`, `cart.js`, and `receipts.js` is now wrapped with `escapeHtml()`. Hardcoded SVG markup and static class strings are left untouched. `receipts.js` switched from raw template-literal interpolation to `escapeHtml()` on product names, prices, and quantities. The history table in `buscarHistorialRecibos` already used `textContent` and needed no changes.

**Fix 4 — PIN hashing and rate limiting:** `bcrypt>=4.0` is added to `requirements.txt`. `hash_pin` now produces bcrypt hashes; `check_pin` distinguishes legacy SHA-256 hashes (exactly 64 hex chars) from bcrypt hashes and falls through to transparent upgrade in the login route. The `pin_hash VARCHAR(64)` column fits both: bcrypt output with `gensalt()` is 60 chars, SHA-256 hex is exactly 64. In-memory rate limiting (5 failures / 5-minute window per IP, with a `threading.Lock`) is wired into the login endpoint. The known multi-worker and reverse-proxy limitations are documented in code comments.

**Fix 5 — Sales endpoint scoping:** `ventas_hoy` now branches on `is_admin`. For non-admins, every query — the aggregate summary, the last-20 list, and the top-5 products — appends `AND v.usuario_id = %s` (or `AND a.usuario_id = %s` for the `abonos_cartera` subqueries). Admins see the full picture unchanged. The `uid` value flows from `request.user_id`, which `login_required` sets from the JWT `sub` claim that `verify_token` has already validated as an int.

---

<details>
<summary>Issues (2)</summary>

1. **Rate limiter bypassed on restart** — The `_failed_attempts` dict is module-level and clears on every server restart. An attacker who can trigger a restart (e.g. via a crash loop or deployment) resets their counter. For single-process deployments this is documented and acceptable; if the app ever moves to multi-worker or needs persistence across restarts, replace with Redis-backed storage. No change required before shipping, but the comment should explicitly note the crash-bypass risk, not just the multi-worker limitation. (**confirmed**)

2. **Duplicate SQL branches in `ventas_hoy`** — The admin and cashier paths are copy-pasted SQL with minor differences. If the query shape ever changes (new column, timezone fix), both branches must be updated in sync. Consider extracting the WHERE predicate and running a single parameterized query. This is a maintenance concern, not a correctness bug at this revision. (**confirmed**)

</details>

<details>
<summary>Details</summary>

### Fix 1 — Admin credential seeding

The hardcoded PIN hashes `03ac67...` (1234), `9af15b...` (0000), and `0ffe1a...` (1111) no longer appear anywhere in `init.sql`. Operators who relied on `psql -f init.sql` for user seeding must switch to `flask init-db`; the comment makes this explicit.

### Fix 2 — JWT secret and claim validation

`os.environ["SECRET_KEY"]` and `os.environ["JWT_SECRET"]` raise `KeyError` at class-body evaluation time (import), not at first request — any deployment that omits these variables crashes before accepting connections.

The `jti` check in `login_required` (must be a non-empty str) runs after `verify_token` as a separate guard. The `generate_token` function does not set a `type` claim, so the `if "type" in data` guard keeps already-issued tokens valid through the upgrade.

### Fix 3 — XSS in POS JavaScript

`escapeHtml` escapes `& < > " '` using the standard entity replacements and is defined at the top of `catalog.js`, making it available to `cart.js` and `receipts.js` through the shared page scope.

In `renderCatalogo`, every variable sourced from the API (`p.categoria`, `p.nombre`, `p.talla`, `p.color`, `p.codigo_barras`, `p.stock_actual`, `p.unidad`, and the results of `fmt()` on prices) is now wrapped in `escapeHtml()`. The catalog uses event delegation (`grid.onclick`) rather than inline `onclick` strings, which eliminates a secondary injection vector.

In `renderCarrito`, `item.nombre`, `item.talla`, and `item.color` are escaped. Numeric `onclick` arguments use `Number(item.producto_id)` and `Number(item.cantidad_minima_mayoreo)`, preventing string injection into event handlers.

In `mostrarTicket`, `ticketLineas` builds its HTML using `escapeHtml(i.nombre.toUpperCase())` for the product name and `escapeHtml()` around `fmtTicket()` calls for price and quantity. The remaining elements in the ticket use `textContent` and were already safe.

### Fix 4 — bcrypt and rate limiting

`check_pin` uses `len(stored_hash) == 64` to detect legacy SHA-256 hashes. This heuristic is reliable because `bcrypt.hashpw` with the default `gensalt()` always produces a 60-character `$2b$`-prefixed string — a collision with the 64-char boundary is not possible in practice, as documented in a code comment.

The login route performs transparent upgrade in a separate `db.cursor()` block after the credential check passes. If the update fails (network hiccup), the user still logs in; the upgrade retries next time. `db.commit()` is called explicitly after the upgrade, consistent with other write routes in the file.

The rate limiter uses a `threading.Lock` to protect the dict across threads. On a failed attempt it appends the current timestamp to the IP's list; on success it removes the IP's entry. `_is_rate_limited` prunes stale timestamps before comparing against `_RATE_MAX`, so the window is sliding. The `request.remote_addr` caveat (proxy IP) is documented inline.

### Fix 5 — Sales endpoint scoping

The `ventas_hoy` route branches into separate `cur.execute` calls for admin and non-admin paths. For the cashier path, all three queries carry `AND v.usuario_id = %s` (or `AND a.usuario_id = %s` for `abonos_cartera` subqueries). The cashier summary query passes `(uid, uid, uid, uid)` — one for each of the two abonos subqueries plus one for the outer ventas WHERE, plus one more for the effectivo/transferencia subquery breakdown — four parameters total, matching the four `%s` placeholders.

The duplicate-branch structure means changes to the query shape (timezone adjustment, new aggregate column) must be applied twice. This is confirmed maintenance debt but introduces no security regression at this revision.

</details>

---

<details>
<summary>File map</summary>

| File | What changed |
|------|-------------|
| `app/config.py` | `SECRET_KEY` and `JWT_SECRET` changed from `os.getenv(…, fallback)` to `os.environ[…]` |
| `app/auth.py` | `verify_token` adds claim type validation; `hash_pin` rewritten to bcrypt; `check_pin` added with legacy SHA-256 migration path; `bcrypt` imported |
| `app/database.py` | `_seed()` reads `ADMIN_PIN` from env, generates random PIN with warning if absent, changes demo cashier PINs |
| `app/routes/pos.py` | Login route rewritten with `check_pin`, transparent bcrypt upgrade, rate limiting; `ventas_hoy` branches on `is_admin` for all three queries; rate-limiter helpers and `threading` import added; `check_pin` added to auth import |
| `init.sql` | `usuarios_cajas` INSERT block removed; replaced with comment explaining `flask init-db` is the seeding path |
| `requirements.txt` | `bcrypt>=4.0` added |
| `static/pos/catalog.js` | `escapeHtml()` utility added; all API-sourced values in `renderCatalogo` wrapped with it; event delegation replaces inline onclick strings |
| `static/pos/cart.js` | `item.nombre`, `item.talla`, `item.color` escaped; numeric onclick args use `Number()` |
| `static/pos/receipts.js` | Product name and formatted prices in `ticketLineas` wrapped with `escapeHtml()` |

Full diff: `git diff main` from workspace root.

</details>
