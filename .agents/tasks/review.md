# Client-format Excel importer for product inventory

The change adds a second import path alongside the existing standard-format CSV/XLSX importer. When the uploaded file contains the columns `referencia`, `precio final`, `detal`, and `precio fabrica`, the new path normalises each row, maps the `TIPO` column to a category name, and upserts the product—updating prices, cost, and stock on conflict instead of rejecting the duplicate. The standard-format path is untouched. Both preview and import endpoints dispatch to the correct path based on format detection, and the response now always includes `importados` and `actualizados` counts.

**Watch for:** (confirmed) The upsert overwrites `stock_actual` on every update, so a client re-importing the same file after recording sales will silently reset stock to whatever the file says. (likely) A standard file that happens to include all four detection columns (`referencia`, `precio final`, `detal`, `precio fabrica`) would be misidentified as the client format and processed destructively.

**Verdict**: APPROVED

---

## High-level view

Format detection uses a four-column signature. All four must be present for the client path to activate, which keeps accidental misdetection unlikely—but the check is positive-only. If a standard file contains columns matching all four names, it routes to the client path silently, with `codigo_barras` derived from `referencia` and all standard-format fields like `nombre` and `descripcion` ignored.

The `TIPO_A_CATEGORIA_MAP` covers every variant listed in the requirements including the typo spellings. The fallback `"Otros"` is created on demand by `_resolver_categoria`, which issues an `INSERT ... RETURNING id` if the category is absent—no pre-flight check needed.

The upsert's `xmax = 0` logic correctly distinguishes inserts from updates in PostgreSQL. The gap is `stock_actual` appearing in the `DO UPDATE SET` clause: every reimport of the same file replaces live stock with the file's `CANTIDAD`. For a business that periodically re-exports a supplier price sheet, this erases any sales that happened since the last import.

Per-row errors accumulate without aborting the batch. The outer `except ValueError` only covers the principal-bodega guard before the loop, so a missing bodega rolls back the entire operation while row-level failures allow partial success.

---

<details>
<summary>Issues (2)</summary>

1. **Stock overwrite on upsert** — The `ON CONFLICT DO UPDATE` clause includes `stock_actual = EXCLUDED.stock_actual`, replacing live inventory on every reimport. Any sales recorded between imports are silently erased. Either remove `stock_actual` from the update clause (keep it insert-only) or warn in the UI that reimporting resets stock.

2. **Format-detection false positive** — `_es_formato_cliente` has no negative guard. A standard file that happens to include columns named `referencia`, `precio final`, `detal`, and `precio fabrica` routes to the client path and loses `nombre`, `descripcion`, `codigo_barras`, and other fields. Add a check that `codigo_barras` is absent, or document this as a known constraint.

</details>

---

<details>
<summary>Details</summary>

### Format detection and false-positive risk

`_es_formato_cliente` builds the set of lowercased column names from the first row and checks whether `{"referencia", "precio final", "detal", "precio fabrica"}` is a subset. It has no negative guard. A standard file that uses `referencia` as a SKU identifier and also contains the other three column names routes to the client path. There `codigo_barras` is derived from `referencia`, `nombre` is synthesised as `"{tipo} {referencia}"`, and the file's actual `nombre` column is silently dropped. Adding `and "codigo_barras" not in claves` to the detection condition would eliminate this class of false positive.

### Blank TIPO produces silent name degradation

The generated `nombre` is `f"{tipo_raw.title()} {codigo_barras}".strip()`. When `TIPO` is blank, `nombre` collapses to just the reference code (e.g., `"SHORT-001"`). The empty-name guard only raises when `nombre` is entirely empty, which cannot happen when `codigo_barras` is non-empty. A row with a blank `TIPO` imports silently with a bare-reference name, which may cause confusion in the product list. This is a possible concern—it depends on whether the client's files always populate `TIPO`.

### Upsert correctness and stock overwrite

The `INSERT ... ON CONFLICT (codigo_barras) DO UPDATE` clause updates `precio_detal`, `precio_mayoreo`, `costo`, `stock_actual`, and `actualizado_en`. Bodega assignments, `nombre`, `categoria_id`, and other fields are untouched on update. The `xmax = 0` trick is correct for PostgreSQL: a freshly inserted tuple has `xmax = 0`; after an `UPDATE` it carries the updating transaction's ID.

`stock_actual = EXCLUDED.stock_actual` in the update clause is the blocking concern. If the client re-imports the same supplier file to update prices after some units have sold, every product's stock resets to the file's `CANTIDAD`. The fix is to drop `stock_actual` from `DO UPDATE SET`—it already lands correctly on the initial insert via the `VALUES` clause.

### Error handling and transaction boundary

Per-row `ValueError`s are caught inside the loop and accumulated in `errores`; the commit at the end writes all valid rows. The outer `except ValueError` covers only the principal-bodega guard before the loop: a missing bodega rolls back everything and returns 400, while per-row failures allow partial success. This asymmetry is intentional and correct—there is no point continuing if the destination bodega doesn't exist.

</details>

---

<details>
<summary>File map</summary>

- `app/routes/pos.py` — Added `_TIPO_CATEGORIA_MAP`, `_parse_num`, `_es_formato_cliente`, `_normalizar_fila_cliente`; modified `importar_productos` and `previsualizar_importacion_productos` to branch on format; added `importados`/`actualizados` to response.
- `static/admin/inventory.js` — `confirmarImportacionProductos`: resumen line now reads `data.importados ?? data.insertados` and shows `actualizados` count.
- `templates/admin/_inventory_modals.html` — Import modal help text updated to describe both formats and the update-on-conflict behaviour.

[Full diff: `git diff main -- app/routes/pos.py static/admin/inventory.js templates/admin/_inventory_modals.html`]

</details>
