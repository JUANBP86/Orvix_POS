# Implementation Plan — Client-format Excel import

## Background (read before coding)

The existing import pipeline has three layers:

1. **`_leer_archivo_productos(file)`** — reads CSV or XLSX, returns a list of plain dicts with lowercased header keys.
2. **`_normalizar_fila_producto(fila, numero_fila)`** — maps known aliases to canonical field names, validates types, and returns a clean product dict.
3. **`importar_productos` / `previsualizar_importacion_productos`** — orchestrate reading, normalising, DB upsert/check, and returning the response.

The plan adds a parallel normaliser for the client format, auto-detects which path to take inside each endpoint, and updates the JS/HTML to handle the new response shape.

---

## Plan

- [ ] 1. Add `_es_formato_cliente(filas)` and `_normalizar_fila_cliente(fila, numero_fila)` to `pos.py`.

  **What to do:**

  Add two new module-level helper functions immediately below `_normalizar_fila_producto` (around line 395 in pos.py).

  **`_es_formato_cliente(filas: list[dict]) -> bool`**
  - If `filas` is empty, return `False`.
  - Take the keys of the first dict, strip whitespace, lowercase each one.
  - Return `True` only when all four strings `"referencia"`, `"precio final"`, `"detal"`, `"precio fabrica"` are present in that set.

  **`_normalizar_fila_cliente(fila: dict, numero_fila: int) -> dict`**

  Input: one raw dict from `_leer_archivo_productos` (keys already lowercased and stripped by the caller).

  Steps:
  1. Extract column values using these keys (all already lowercase at this point):
     - `tipo` → raw string, strip, title-case for the nombre field; strip+upper for the mapping table
     - `referencia` → strip spaces and strip trailing `*` characters with `.rstrip("* ")` → `codigo_barras` and `referencia`
     - `precio final` → `precio_mayoreo`
     - `detal` → `precio_detal`
     - `precio fabrica` → `costo`
     - `cantidad` → `stock_actual` (default 0 if absent/None/empty)

  2. Build `codigo_barras`:
     ```python
     raw_ref = str(fila.get("referencia") or "").strip()
     codigo_barras = raw_ref.rstrip("* ").strip()
     ```
     Raise `ValueError(f"Fila {numero_fila}: REFERENCIA es obligatoria")` if `codigo_barras` is empty after cleaning.

  3. Build `nombre`:
     ```python
     tipo_raw = str(fila.get("tipo") or "").strip()
     nombre = f"{tipo_raw.title()} {codigo_barras}".strip()
     ```
     If `nombre` is empty (both TIPO and REFERENCIA missing), raise `ValueError(f"Fila {numero_fila}: TIPO y REFERENCIA son obligatorios")`.

  4. Parse numeric fields with `_parse_num(val, campo, numero_fila)` (see edge cases below):
     ```python
     precio_mayoreo = _parse_num(fila.get("precio final"), "PRECIO FINAL", numero_fila)
     precio_detal   = _parse_num(fila.get("detal"),        "DETAL",         numero_fila)
     costo          = _parse_num(fila.get("precio fabrica"),"PRECIO FABRICA",numero_fila)
     ```
     Values must be `>= 0` and finite; raise `ValueError` otherwise.

  5. Parse `cantidad`:
     ```python
     raw_cant = fila.get("cantidad")
     stock_actual = int(float(raw_cant)) if raw_cant not in (None, "", "N/A") else 0
     ```
     Raise `ValueError` if the conversion fails or the result is negative.

  6. Resolve `categoria_id` using the mapping table (see below). Do **not** call `_resolver_categoria` yet — the caller will do so because it already has an open cursor.

  7. Return:
     ```python
     {
         "codigo_barras":           codigo_barras,
         "referencia":              codigo_barras,  # same cleaned value
         "nombre":                  nombre,
         "categoria_nombre":        _TIPO_CATEGORIA_MAP.get(tipo_raw.strip().upper(), "Otros"),
         "precio_mayoreo":          precio_mayoreo,
         "precio_detal":            precio_detal,
         "costo":                   costo,
         "stock_actual":            stock_actual,
     }
     ```
     Note the key `"categoria_nombre"` (string) instead of `"categoria_id"` (int) — the endpoint resolves it via `_resolver_categoria`.

  **Category mapping constant** — add above both new functions:
  ```python
  _TIPO_CATEGORIA_MAP: dict[str, str] = {
      "SHORT":        "Shorts",
      "PANTALON":     "Pantalones",
      "BLUSA":        "Blusas",
      "CONJUNTO":     "Conjuntos",
      "VESTIDO":      "Vestidos",
      "ENTERIZO":     "Enterizos",
      "ENTRIZO":      "Enterizos",
      "JEAN":         "Jeans",
      "JEANS":        "Jeans",
      "JENAS":        "Jeans",
      "BERMUDA":      "Bermudas",
      "BERUDA LARGA": "Bermudas",
      "BURMUDA":      "Bermudas",
      "CAPRI":        "Capris",
      "LEGGIN":       "Leggings",
      "FALDA":        "Faldas",
      "CHAQUETA":     "Chaquetas",
      "CHALECO":      "Chalecos",
      "BUZO":         "Buzos",
      "CAMISETA":     "Camisetas",
  }
  ```
  Anything not in this map → `"Otros"`.

  **`_parse_num` helper** (also add as a module-level function near the other helpers):
  ```python
  def _parse_num(val, campo: str, numero_fila: int) -> float:
      if val is None or str(val).strip() == "":
          return 0.0
      try:
          result = float(str(val).replace(",", "."))
      except (TypeError, ValueError):
          raise ValueError(f"Fila {numero_fila}: {campo} debe ser numérico")
      if not math.isfinite(result):
          raise ValueError(f"Fila {numero_fila}: {campo} debe ser finito")
      if result < 0:
          raise ValueError(f"Fila {numero_fila}: {campo} no puede ser negativo")
      return round(result, 2)
  ```

  **Files:** `d:\juan\juan perso\Pos_Macromed\app\routes\pos.py`

  **Verify:** The file must be syntactically valid Python. Run:
  ```
  python -c "import py_compile; py_compile.compile(r'd:\\juan\\juan perso\\Pos_Macromed\\app\\routes\\pos.py', doraise=True)"
  ```
  Expected: no output / exit code 0.

---

- [ ] 2. Update `previsualizar_importacion_productos` to handle both formats.

  **What to do:**

  After `filas = _leer_archivo_productos(archivo)` and the empty check, detect the format:

  ```python
  cliente_fmt = _es_formato_cliente(filas)
  ```

  Replace the existing `for indice, fila in enumerate(filas, start=2):` loop body with a branch:

  ```python
  for indice, fila in enumerate(filas, start=2):
      try:
          fila_norm = {str(k).strip().lower(): v for k, v in fila.items() if k is not None}
          if cliente_fmt:
              producto = _normalizar_fila_cliente(fila_norm, indice)
              # For preview only: check for duplicate codigo_barras in-file
              if producto["codigo_barras"] in codigos_vistos:
                  raise ValueError(f"Fila {indice}: código duplicado en el archivo")
              codigos_vistos.add(producto["codigo_barras"])
              # Look up whether the product exists (update vs insert preview)
              cur.execute("SELECT id FROM productos WHERE codigo_barras = %s",
                          (producto["codigo_barras"],))
              existe = cur.fetchone() is not None
              producto["_accion"] = "actualizar" if existe else "insertar"
          else:
              producto = _normalizar_fila_producto(fila_norm, indice)
              if producto["codigo_barras"] in codigos_vistos:
                  raise ValueError(f"Fila {indice}: código_barras duplicado dentro del archivo")
              codigos_vistos.add(producto["codigo_barras"])
              cur.execute("SELECT id FROM productos WHERE codigo_barras = %s",
                          (producto["codigo_barras"],))
              if cur.fetchone():
                  raise ValueError(f"Fila {indice}: el código {producto['codigo_barras']} ya existe")
          validas.append(producto)
      except ValueError as error:
          errores.append({"fila": indice, "error": str(error)})
  ```

  The response already returns `total_validas`, `total_errores`, `validas`, `errores` — keep those keys intact. Add `"formato": "cliente"` or `"formato": "estandar"` to the response for debugging, but do not change the fields the frontend depends on.

  **Files:** `d:\juan\juan perso\Pos_Macromed\app\routes\pos.py`

  **Verify:** Same syntax check as item 1. No server restart needed yet.

---

- [ ] 3. Update `importar_productos` to handle both formats.

  **What to do:**

  After reading and validating the file, detect format:

  ```python
  cliente_fmt = _es_formato_cliente(filas)
  ```

  Rename the existing counters:
  ```python
  insertados = 0
  actualizados = 0
  ```

  Replace the existing per-row processing block with:

  ```python
  for indice, fila in enumerate(filas, start=2):
      try:
          fila_norm = {str(k).strip().lower(): v for k, v in fila.items() if k is not None}
          if cliente_fmt:
              producto = _normalizar_fila_cliente(fila_norm, indice)
              if producto["codigo_barras"] in codigos_vistos:
                  raise ValueError(f"Fila {indice}: código duplicado en el archivo")
              codigos_vistos.add(producto["codigo_barras"])
              categoria_id = _resolver_categoria(cur, producto["categoria_nombre"])
              cur.execute(
                  """INSERT INTO productos
                       (codigo_barras, referencia, nombre, categoria_id,
                        precio_detal, precio_mayoreo,
                        cantidad_minima_mayoreo, costo,
                        stock_actual, stock_minimo, unidad)
                     VALUES (%s, %s, %s, %s, %s, %s, 6, %s, %s, 2, 'und')
                     ON CONFLICT (codigo_barras) DO UPDATE
                       SET precio_detal    = EXCLUDED.precio_detal,
                           precio_mayoreo  = EXCLUDED.precio_mayoreo,
                           costo           = EXCLUDED.costo,
                           stock_actual    = EXCLUDED.stock_actual,
                           actualizado_en  = NOW()
                     RETURNING id, (xmax = 0) AS inserted""",
                  (
                      producto["codigo_barras"],
                      producto["referencia"],
                      producto["nombre"],
                      categoria_id,
                      producto["precio_detal"],
                      producto["precio_mayoreo"],
                      producto["costo"],
                      producto["stock_actual"],
                  ),
              )
              row = cur.fetchone()
              if row["inserted"]:
                  insertados += 1
              else:
                  actualizados += 1
              # Do NOT insert into inventario_bodegas (spec requirement)
          else:
              # ── existing standard-format path ──────────────────
              producto = _normalizar_fila_producto(fila_norm, indice)
              if producto["codigo_barras"] in codigos_vistos:
                  raise ValueError(f"Fila {indice}: código_barras duplicado dentro del archivo")
              codigos_vistos.add(producto["codigo_barras"])
              cur.execute("SELECT id FROM productos WHERE codigo_barras = %s",
                          (producto["codigo_barras"],))
              if cur.fetchone():
                  raise ValueError(f"Fila {indice}: el código {producto['codigo_barras']} ya existe")
              categoria_id = _resolver_categoria(cur, producto["categoria"])
              cur.execute(
                  """INSERT INTO productos
                       (codigo_barras, referencia, nombre, descripcion, categoria_id,
                        precio_detal, precio_mayoreo, cantidad_minima_mayoreo, costo,
                        stock_actual, stock_minimo, unidad)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                     RETURNING id""",
                  (
                      producto["codigo_barras"], producto["referencia"], producto["nombre"],
                      producto["descripcion"], categoria_id, producto["precio_detal"],
                      producto["precio_mayoreo"], producto["cantidad_minima_mayoreo"],
                      producto["costo"], producto["stock_inicial"],
                      producto["stock_minimo"], producto["unidad"],
                  ),
              )
              producto_id = cur.fetchone()["id"]
              cur.execute(
                  """INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
                     VALUES (%s, %s, %s)
                     ON CONFLICT (producto_id, bodega_id)
                     DO UPDATE SET stock = EXCLUDED.stock, actualizado_en = NOW()""",
                  (producto_id, bodega["id"], producto["stock_inicial"]),
              )
              insertados += 1
      except ValueError as error:
          errores.append({"fila": indice, "error": str(error)})
  ```

  **Note on `(xmax = 0) AS inserted`:** In PostgreSQL, `xmax = 0` is `TRUE` for a freshly inserted row and `FALSE` for an updated row in an `ON CONFLICT DO UPDATE`. This is a standard idiom for distinguishing inserts from updates in a single upsert statement.

  **Response** — replace the existing `return jsonify(...)` with:
  ```python
  return jsonify({
      "message": f"{insertados} producto(s) importado(s), {actualizados} actualizado(s)",
      "insertados": insertados,       # backward-compat alias
      "importados": insertados,       # new canonical name
      "actualizados": actualizados,
      "errores": errores,
  })
  ```

  **Standard-format bodega guard** — the existing code fetches the principal bodega before the loop. Keep that fetch in place; in the new code it is only used by the standard-format branch, so if `cliente_fmt` is `True` and there is no principal bodega, it still raises early. That is acceptable — if for some reason the principal bodega disappears, we still want to guard. No change needed here.

  **Files:** `d:\juan\juan perso\Pos_Macromed\app\routes\pos.py`

  **Verify:** Syntax check:
  ```
  python -c "import py_compile; py_compile.compile(r'd:\\juan\\juan perso\\Pos_Macromed\\app\\routes\\pos.py', doraise=True)"
  ```
  Then start the Flask development server and POST a minimal client-format XLSX (one row: `TIPO=CAMISETA, REFERENCIA=H998*, PRECIO FINAL=50000, DETAL=60000, PRECIO FABRICA=12000, CANTIDAD=5`) to `/api/pos/productos/importar`. Expect `{"importados":1,"actualizados":0,"insertados":1,"errores":[]}`. POST the same file a second time and expect `{"importados":0,"actualizados":1,"insertados":0,"errores":[]}`.

---

- [ ] 4. Update `confirmarImportacionProductos` in `inventory.js`.

  **What to do:**

  Locate the line:
  ```javascript
  resumen.textContent = `${data.insertados} producto(s) importado(s) · ${data.errores.length} omitido(s)`;
  ```
  Replace it with:
  ```javascript
  const importados  = data.importados  ?? data.insertados ?? 0;
  const actualizados = data.actualizados ?? 0;
  resumen.textContent = `${importados} producto(s) nuevos · ${actualizados} actualizado(s) · ${data.errores.length} omitido(s)`;
  ```

  **Files:** `d:\juan\juan perso\Pos_Macromed\static\admin\inventory.js`

  **Verify:** Open the browser, trigger a client-format import, and confirm the resumen line reads e.g. `"3 producto(s) nuevos · 0 actualizado(s) · 0 omitido(s)"`. Trigger the same file again and confirm it reads `"0 producto(s) nuevos · 3 actualizado(s) · 0 omitido(s)"`.

---

- [ ] 5. Update the help text in the import modal in `_inventory_modals.html`.

  **What to do:**

  Locate the existing `<p>` tag inside `#modalImportarProductosOverlay`:
  ```html
  <p style="font-size:.78rem;color:var(--muted);margin:0;">
    Se insertan solo productos nuevos. Los códigos existentes y las filas duplicadas se reportarán como error.
  </p>
  ```
  Replace it with:
  ```html
  <p style="font-size:.78rem;color:var(--muted);margin:0;">
    Acepta dos formatos: <strong>Formato estándar del sistema</strong> (CSV/XLSX con columnas: codigo_barras, nombre, etc.) o <strong>Formato de tienda</strong> (XLSX con columnas: TIPO, REFERENCIA, PRECIO FINAL, DETAL, PRECIO FABRICA, CANTIDAD). El sistema detecta el formato automáticamente.
  </p>
  ```

  **Files:** `d:\juan\juan perso\Pos_Macromed\templates\admin\_inventory_modals.html`

  **Verify:** Open the browser, click "↑ Importar CSV/XLSX", and confirm the new help text is visible in the modal. No JS errors in the console.

---

## Edge cases and decisions

| Case | Decision |
|------|----------|
| TIPO key is missing or blank in a client-format row | `tipo_raw` is `""`, `nombre` becomes just the `codigo_barras`, category maps to `"Otros"`. Not an error. |
| REFERENCIA is `"H998*"` or `"H998 *"` | `.rstrip("* ").strip()` → `"H998"`. |
| CANTIDAD cell is `None`, `""`, `"N/A"` | `stock_actual = 0`. |
| PRECIO FABRICA is `""` or missing | `_parse_num` returns `0.0`. |
| Numbers stored with comma decimals (e.g. `"12,5"`) | `_parse_num` replaces `,` with `.` before converting. |
| Duplicate REFERENCIA within the same file (client format) | Reported as `ValueError` per row, not a hard stop. The other rows continue. |
| `_resolver_categoria` with `"Otros"` | The function does `ON CONFLICT (nombre) DO NOTHING` semantically — it first tries `SELECT`, then inserts. The `categorias.nombre` column has a `UNIQUE` constraint, so a concurrent insert of `"Otros"` is safe. |
| Standard-format rows where `codigo_barras` already exists | Existing behaviour preserved: reported as an error, skipped. |
| `(xmax = 0)` trick on RDS/Aurora | Standard PostgreSQL behaviour, supported by all PostgreSQL-compatible Aurora versions. |
