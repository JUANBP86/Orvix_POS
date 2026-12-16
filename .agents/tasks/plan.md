# Implementation Plan — Multi-Bodega Inventory Module

## Context discovered during exploration

**Stack:** Flask + psycopg3 (psycopg pool, `dict_row` factory). Blueprint `pos_bp` registered at `/api/pos`.  
**Frontend:** Bootstrap 5 + JS vanilla split into module files loaded in `templates/admin.html`.  
**Key files touched:**
- `app/routes/pos.py` — all API endpoints
- `static/admin/inventory.js` — inventory page render + modal logic
- `templates/admin/_inventory_modals.html` — HTML for all inventory modals
- `templates/admin.html` — script tag version strings (bump when JS changes)

**What already exists and must not change:**
- `inventario_bodegas(id, producto_id, bodega_id, stock, actualizado_en)` — UNIQUE(producto_id, bodega_id)
- `bodegas(id, codigo, nombre, principal, activa, creado_en)` — seeds PRINCIPAL + BODEGA-1…4
- `GET /api/pos/bodegas` — returns bodegas with `unidades` sum (no per-bodega metrics)
- `POST /api/pos/inventario/movimientos` — entrada/salida/traslado/ajuste; already syncs stock correctly
- `POST /api/pos/productos` — creates product; already inserts into `inventario_bodegas` with principal bodega
- Bulk import (`/productos/importar`) — already inserts into `inventario_bodegas` with principal bodega
- `editar_producto` (PUT) — already rejects `stock_actual` changes

**Pattern for psycopg3 queries:** `get_db()` returns connection; use `with db.cursor() as cur:` then `cur.execute(sql, params)`. Parameterised with `%s`. Commit via `db.commit()`. Dict rows returned directly.

**Pattern for JS fetch:** `api("GET/POST/PUT", "/path", body)` from `shared.js`. Renders into `#mainContent` via innerHTML template literals. `esc()` for HTML-escaping. `fmt()` for number formatting.

**Version bump:** `admin.html` loads scripts with `?v=modules-1`; bump to `?v=modules-2` for the JS files changed here (inventory.js).

---

## Ordered implementation steps

---

- [ ] 1. **Backend — enrich `GET /api/pos/productos` with bodega data**

  Modify `listar_productos()` in `app/routes/pos.py`. After fetching the product rows, run a second query to retrieve all `inventario_bodegas` rows joined with `bodegas` for all matching product IDs, then attach a `bodegas` list and a `stock_total` integer to each product dict before returning.

  **Why a second query instead of a subquery per row:** The current query already builds a flat list; a single bulk JOIN is simpler and avoids N+1. It does not break the existing shape because we are adding fields, not removing them.

  Specific SQL to add (run after the existing SELECT, using the returned product IDs):
  ```sql
  SELECT ib.producto_id,
         ib.bodega_id,
         b.nombre AS bodega_nombre,
         ib.stock
  FROM   inventario_bodegas ib
  JOIN   bodegas b ON b.id = ib.bodega_id
  WHERE  ib.producto_id = ANY(%s)
  ORDER  BY b.principal DESC, b.nombre
  ```
  Build a dict keyed by `producto_id`, then for each product row:
  - `p["bodegas"] = bodegas_map.get(p["id"], [])`
  - `p["stock_total"] = sum(x["stock"] for x in p["bodegas"])`

  The existing `stock_actual` field is kept unchanged (it is the value stored in `productos` table and used by the POS scanner endpoint — do not replace it).

  **Files:** `app/routes/pos.py` — only `listar_productos()` function.

  **Verify:** Start the Flask dev server (`flask run` or via `main.py`) and call:
  ```
  curl -H "Authorization: Bearer <token>" http://localhost:5000/api/pos/productos
  ```
  Each product object must have `"bodegas": [...]` and `"stock_total": <int>`. Existing fields (`codigo_barras`, `precio_detal`, etc.) must still be present.

---

- [ ] 2. **Backend — new `GET /api/pos/bodegas-inventario` endpoint**

  Add a new route function `listar_bodegas_inventario()` in `app/routes/pos.py`, decorated `@pos_bp.route("/bodegas-inventario", methods=["GET"])` and `@login_required`.

  Returns all **active** bodegas with per-bodega metrics computed in a single SQL query:
  ```sql
  SELECT b.id, b.codigo, b.nombre, b.principal, b.activa,
         COUNT(DISTINCT ib.producto_id)
             FILTER (WHERE ib.stock > 0)      AS total_referencias,
         COALESCE(SUM(ib.stock), 0)            AS total_unidades,
         COALESCE(SUM(ib.stock * p.costo), 0)  AS valor_inventario
  FROM   bodegas b
  LEFT JOIN inventario_bodegas ib ON ib.bodega_id = b.id
  LEFT JOIN productos p            ON p.id = ib.producto_id AND p.activo = TRUE
  WHERE  b.activa = TRUE
  GROUP  BY b.id
  ORDER  BY b.principal DESC, b.nombre
  ```

  Response shape: `{"bodegas": [{"id":…, "codigo":…, "nombre":…, "principal":…, "activa":…, "total_referencias":…, "total_unidades":…, "valor_inventario":…}, …]}`

  **Why a separate endpoint instead of modifying `/bodegas`:** The existing `/bodegas` endpoint is used by `cargarBodegasAdmin()` to populate movement selects. Adding metrics there would be a silent breaking change for callers expecting the current shape. A new endpoint preserves backward compatibility.

  **Files:** `app/routes/pos.py` — add function after `listar_bodegas()`.

  **Verify:** Call `GET /api/pos/bodegas-inventario` with a valid admin token. Response must include `total_referencias`, `total_unidades`, and `valor_inventario` for each active bodega. The existing `/api/pos/bodegas` endpoint must still return its original shape unchanged.

---

- [ ] 3. **Backend — new `PUT /api/pos/inventario/<id>/bodega` endpoint (UPSERT stock in bodega)**

  Add `actualizar_stock_bodega(prod_id)` in `app/routes/pos.py`, decorated `@pos_bp.route("/inventario/<int:prod_id>/bodega", methods=["PUT"])`, `@login_required`, `@admin_required`.

  Accepts JSON body `{"bodega_id": <int>, "stock": <int>}`.

  Logic:
  1. Validate `bodega_id` and `stock` (stock must be >= 0).
  2. Verify the product exists (`SELECT id FROM productos WHERE id = %s`).
  3. Verify the bodega exists and is active (`SELECT id FROM bodegas WHERE id = %s AND activa = TRUE`).
  4. UPSERT into `inventario_bodegas`:
     ```sql
     INSERT INTO inventario_bodegas (producto_id, bodega_id, stock)
     VALUES (%s, %s, %s)
     ON CONFLICT (producto_id, bodega_id)
     DO UPDATE SET stock = EXCLUDED.stock, actualizado_en = NOW()
     ```
  5. After the UPSERT, recalculate and update `productos.stock_actual`:
     ```sql
     UPDATE productos
     SET stock_actual = (
         SELECT COALESCE(SUM(stock), 0)
         FROM inventario_bodegas
         WHERE producto_id = %s
     ), actualizado_en = NOW()
     WHERE id = %s
     ```
  6. Commit and return `{"message": "Stock actualizado"}`.

  This endpoint is intentionally scoped to a single bodega UPSERT (not a full multi-bodega batch) to keep it simple and consistent with how the movement system already works. The quick-row dropdown (Parte 2d) uses it; it can also be used in future improvements.

  **Files:** `app/routes/pos.py` — add after `registrar_movimiento_inventario()`.

  **Verify:** POST a movement first to put stock in a bodega, then call:
  ```
  curl -X PUT .../api/pos/inventario/1/bodega \
       -H "Authorization: Bearer <token>" \
       -H "Content-Type: application/json" \
       -d '{"bodega_id": 1, "stock": 10}'
  ```
  Response is 200 with `{"message": "Stock actualizado"}`. Confirm `inventario_bodegas` and `productos.stock_actual` updated correctly in DB.

---

- [ ] 4. **Backend — verify/fix `POST /api/pos/productos` bodega_id support**

  Inspect `crear_producto()`. It already queries `SELECT id FROM bodegas WHERE principal=TRUE` and inserts into `inventario_bodegas`. We need it to accept an optional `bodega_id` parameter: if the caller sends `bodega_id`, use that bodega instead of the principal.

  Change:
  - Read `bodega_id_param = int(d["bodega_id"])` if `d.get("bodega_id")` is not None.
  - If provided, verify the bodega exists: `SELECT id FROM bodegas WHERE id = %s AND activa = TRUE`.
  - Use that bodega's id for the `inventario_bodegas` insert; fall through to principal if not provided (keep existing default).

  This is strictly additive — the existing path (no `bodega_id` → principal) is unchanged. The bulk import path is unaffected because it uses `_normalizar_fila_producto` which does not expose `bodega_id`.

  **Files:** `app/routes/pos.py` — only `crear_producto()`.

  **Verify:** POST to `/api/pos/productos` without `bodega_id` → product created with principal bodega (existing behavior). POST with `"bodega_id": 2` → `inventario_bodegas` row created for bodega 2 instead of principal.

---

- [ ] 5. **Frontend — bodega filter + view-toggle toolbar in `renderInventario`**

  Modify `renderInventario()` in `static/admin/inventory.js`.

  **5a. Load bodegas-inventario data at render time**

  At the top of `renderInventario`, add a parallel fetch call:
  ```js
  const [_productos, bodegasData] = await Promise.all([
      api("GET", url),
      api("GET", "/bodegas-inventario"),
  ]);
  _bodegas = bodegasData.bodegas;  // store in module-level var (declare at top of file)
  ```
  Declare `let _bodegas = [];` at the top of `inventory.js` alongside `_productos`.

  **5b. Add view-toggle buttons and bodega filter to the toolbar HTML**

  In the toolbar `<div class="table-toolbar">`, after the existing buttons and before `+ Nuevo producto`, add:
  ```html
  <!-- Vista toggle -->
  <div class="btn-group" role="group" aria-label="Vista">
    <button id="btnVistaTabla" class="btn btn-sm btn-primary" onclick="cambiarVista('tabla')"
            title="Vista tabla">☰ Tabla</button>
    <button id="btnVistaBodegas" class="btn btn-sm btn-ghost" onclick="cambiarVista('bodegas')"
            title="Vista por bodegas">🏬 Bodegas</button>
  </div>
  <!-- Filtro bodega -->
  <select class="inp" style="width:160px;" id="invBodegaFiltro"
          onchange="aplicarFiltros()">
    <option value="">Todas las bodegas</option>
    ${_bodegas.map(b => `<option value="${b.id}">${esc(b.nombre)}</option>`).join("")}
  </select>
  ```

  **5c. Split the content area into two sibling containers**

  Replace the single `<div style="overflow-x:auto;"><table>…</table></div>` with:
  ```html
  <div id="inventario-tabla-view">
    <div style="overflow-x:auto;"><table>…</table></div>
  </div>
  <div id="inventario-bodegas-view" class="hidden">
    <!-- rendered by renderVistaBoedgas() -->
  </div>
  ```

  **5d. Add `cambiarVista(vista)` function**

  ```js
  function cambiarVista(vista) {
      const tablaBtn   = document.getElementById("btnVistaTabla");
      const bodegasBtn = document.getElementById("btnVistaBodegas");
      const tablaView  = document.getElementById("inventario-tabla-view");
      const bodegasView = document.getElementById("inventario-bodegas-view");
      if (vista === "bodegas") {
          tablaView.classList.add("hidden");
          bodegasView.classList.remove("hidden");
          tablaBtn.classList.replace("btn-primary", "btn-ghost");
          bodegasBtn.classList.replace("btn-ghost", "btn-primary");
          renderVistaBodegas();
      } else {
          bodegasView.classList.add("hidden");
          tablaView.classList.remove("hidden");
          bodegasBtn.classList.replace("btn-primary", "btn-ghost");
          tablaBtn.classList.replace("btn-ghost", "btn-primary");
      }
  }
  ```

  **5e. Extract `aplicarFiltros()` helper** (replaces the inline `onchange` on `invCatFiltro` and the debounce calls)

  ```js
  function aplicarFiltros() {
      const q         = document.getElementById("invBusqueda")?.value || "";
      const cat       = document.getElementById("invCatFiltro")?.value || "";
      const activos   = document.getElementById("invSoloActivos")?.checked ?? true;
      const bodegaId  = document.getElementById("invBodegaFiltro")?.value || "";
      _filtrarTablaInventario(q, cat, activos, bodegaId ? Number(bodegaId) : null);
  }
  ```

  `_filtrarTablaInventario` filters the already-loaded `_productos` array in memory (no new network call):
  ```js
  function _filtrarTablaInventario(q, cat, activos, bodegaId) {
      let lista = _productos;
      if (activos)   lista = lista.filter(p => p.activo);
      if (!activos)  lista = lista.filter(p => !p.activo);  // "solo inactivos" if unchecked
      if (q)         lista = lista.filter(p =>
                                 p.nombre.toLowerCase().includes(q.toLowerCase()) ||
                                 (p.referencia||"").toLowerCase().includes(q.toLowerCase()) ||
                                 p.codigo_barras.includes(q));
      if (cat)       lista = lista.filter(p => p.categoria === cat);
      if (bodegaId)  lista = lista.filter(p =>
                                 (p.bodegas || []).some(b => b.bodega_id === bodegaId && b.stock > 0));
      _renderTablaProductos(lista);
  }
  ```

  `_renderTablaProductos(lista)` replaces the `<tbody>` innerHTML with the row template (extract the existing row-rendering template literal into this function).

  **Important:** The `debounceBusqInv` function and the `onchange` handlers on `invCatFiltro` and `invSoloActivos` should all call `aplicarFiltros()` instead of `renderInventario()` so that filtering works in-memory without re-fetching. The full `renderInventario()` is only called on initial page load, after save, or after a movement.

  **Files:** `static/admin/inventory.js`

  **Verify:** Open the admin panel → Inventario. The toolbar shows two view-toggle buttons and a bodega select. Selecting a bodega from the dropdown filters the table rows to only those with stock in that bodega. Switching back to "Todas las bodegas" shows all products. The search and category filters still work.

---

- [ ] 6. **Frontend — Bodega column in the inventory table**

  In `_renderTablaProductos(lista)` (created in step 5), add a `<th>Bodega</th>` header after the `<th>Stock</th>` column, and in each row add:
  ```js
  // determine display label for the bodega column
  const bodegas = p.bodegas || [];
  const conStock = bodegas.filter(b => b.stock > 0);
  const bodegaLabel = conStock.length === 0
      ? '—'
      : conStock.length === 1
          ? esc(conStock[0].bodega_nombre)
          : 'Múltiples';
  ```
  Then render the cell:
  ```html
  <td><span class="badge badge-gray">${bodegaLabel}</span></td>
  ```
  Place it between the Stock and Estado columns. Update `colspan` on the "Sin productos" empty-row `<td>` from `10` to `11`.

  **Files:** `static/admin/inventory.js`

  **Verify:** The table now has 11 columns. Each row shows the bodega name (or "Múltiples") in the new Bodega column. Products with no stock in any bodega show "—".

---

- [ ] 7. **Frontend — Bodega selector in the creation modal**

  Modify `abrirModalProducto()` and `guardarProducto()` in `static/admin/inventory.js`, and add the select field to the HTML modal in `templates/admin/_inventory_modals.html`.

  **7a. Add the HTML field in `_inventory_modals.html`**

  Inside `#modalProductoOverlay > .modal > form#formProducto`, after the stock row (the row containing `prodStock` and `prodStockMin`), add:
  ```html
  <div class="form-group" id="prodBodegaGrupo">
    <label class="form-label">Bodega inicial</label>
    <select class="inp" id="prodBodega"></select>
  </div>
  ```
  This group is hidden when editing (shown only for new products).

  **7b. Populate the select in `abrirModalProducto()`**

  When `id` is null (new product), show `#prodBodegaGrupo` and populate `#prodBodega`:
  ```js
  const bodegaGrupo = document.getElementById("prodBodegaGrupo");
  if (!id) {
      bodegaGrupo.classList.remove("hidden");
      document.getElementById("prodBodega").innerHTML =
          _bodegas.map(b =>
              `<option value="${b.id}" ${b.principal ? "selected" : ""}>${esc(b.nombre)}</option>`
          ).join("");
  } else {
      bodegaGrupo.classList.add("hidden");
  }
  ```
  `_bodegas` is already loaded in `renderInventario()` (step 5a); no extra fetch needed.

  **7c. Send `bodega_id` in `guardarProducto()`**

  In the `else` branch (new product, `!id`):
  ```js
  payload.stock_actual = parseInt(document.getElementById("prodStock").value) || 0;
  const bodegaVal = document.getElementById("prodBodega")?.value;
  if (bodegaVal) payload.bodega_id = parseInt(bodegaVal);
  ```

  **Files:** `static/admin/inventory.js`, `templates/admin/_inventory_modals.html`

  **Verify:** Click "+ Nuevo producto". The form shows a "Bodega inicial" select with all active bodegas; the principal bodega is pre-selected. Submit and confirm the product is inserted with stock in the chosen bodega (check via `/api/pos/productos` → product's `bodegas` field). Open an existing product for editing — the bodega select is not visible.

---

- [ ] 8. **Frontend — Vista por bodegas (card grid)**

  Add `renderVistaBodegas()` function in `static/admin/inventory.js`. This function writes into `#inventario-bodegas-view`.

  ```js
  function renderVistaBodegas() {
      const contenedor = document.getElementById("inventario-bodegas-view");
      if (!_bodegas || !_bodegas.length) {
          contenedor.innerHTML = `<p style="color:var(--muted);padding:20px;">No hay bodegas activas.</p>`;
          return;
      }
      contenedor.innerHTML = `
        <div class="row row-cols-1 row-cols-md-2 row-cols-lg-3 g-4" style="margin-top:4px;">
          ${_bodegas.map(b => `
            <div class="col">
              <div class="card h-100 shadow-sm">
                <div class="card-body">
                  <h5 class="card-title">${esc(b.nombre)}</h5>
                  <p class="card-text" style="font-size:.78rem;color:var(--muted);">
                    ${esc(b.codigo)}${b.principal ? " · <span class='badge badge-green'>Principal</span>" : ""}
                  </p>
                  <ul class="list-unstyled mb-3" style="font-size:.85rem;">
                    <li>📦 <strong>${fmt(b.total_referencias)}</strong> referencias (SKUs con stock)</li>
                    <li>🔢 <strong>${fmt(b.total_unidades)}</strong> unidades totales</li>
                    <li>💰 <strong>$${fmt(b.valor_inventario)}</strong> valor inventario</li>
                  </ul>
                </div>
                <div class="card-footer bg-transparent border-0">
                  <button class="btn btn-sm btn-ghost w-100"
                          onclick="filtrarPorBodega(${b.id})">
                    Ver detalle →
                  </button>
                </div>
              </div>
            </div>`).join("")}
        </div>`;
  }
  ```

  Add `filtrarPorBodega(bodegaId)`:
  ```js
  function filtrarPorBodega(bodegaId) {
      cambiarVista("tabla");
      const sel = document.getElementById("invBodegaFiltro");
      if (sel) {
          sel.value = String(bodegaId);
          aplicarFiltros();
      }
  }
  ```

  **Files:** `static/admin/inventory.js`

  **Verify:** Click "🏬 Bodegas" toggle button. The page shows a Bootstrap card grid — one card per active bodega — with references, units, and valor. Clicking "Ver detalle →" on a card switches back to the table view with that bodega pre-selected in the filter. Clicking "☰ Tabla" returns to the full unfiltered table.

---

- [ ] 9. **Bump JS version string in `admin.html`**

  In `templates/admin.html`, change the `?v=` query string on `inventory.js` from `?v=modules-1` to `?v=modules-2` so browsers invalidate their cached copy of the modified JS file.

  ```html
  <script src="{{ url_for('static', filename='admin/inventory.js') }}?v=modules-2"></script>
  ```

  **Files:** `templates/admin.html`

  **Verify:** Hard-refresh the admin panel in the browser and confirm the browser loads the new version of `inventory.js` (check Network tab — status 200, not 304 from cache).

---

## Constraints honored throughout

- No schema changes: `bodegas` and `inventario_bodegas` DDL is untouched.
- Bulk import flow (`/productos/importar`, `/productos/importar/previsualizar`) is unchanged — it still defaults to the principal bodega.
- `/api/pos/bodegas` returns its original shape (backward-compatible).
- All JS stays vanilla (no npm, no bundler, no new libraries).
- All HTML uses Bootstrap 5 classes already in use (`row`, `col`, `card`, `card-body`, etc.).
- All new endpoints follow the existing pattern: `get_db()`, `with db.cursor() as cur:`, parameterised `%s`, `db.commit()`, `jsonify()`.
- `editar_producto` still rejects `stock_actual` — no change to that guard.

## End-to-end verification sequence

After all steps are implemented:

1. `flask run` (or start via `main.py`) — server starts without errors.
2. Login as admin. Navigate to Inventario.
3. Table loads with the new "Bodega" column. Each product shows its primary bodega or "Múltiples".
4. Click "+ Nuevo producto", fill in details, pick a non-principal bodega in the "Bodega inicial" select, save. Verify the product appears with the correct bodega in the table.
5. Select a bodega in the "Todas las bodegas" dropdown → table filters to only products with stock there.
6. Click "🏬 Bodegas" → card grid appears with correct metrics for each bodega.
7. Click "Ver detalle →" on a card → switches to table view filtered by that bodega.
8. Click "☰ Tabla" → full table, no filter.
9. Open an existing product for editing → "Bodega inicial" field not visible.
10. Use the existing "🏬 Bodegas" modal to register a movement (entrada/salida/traslado/ajuste) → still works as before. After the movement, re-render verifies the bodega column and card metrics update.
11. Bulk import via CSV → products created, assigned to principal bodega, appear correctly in both views.
