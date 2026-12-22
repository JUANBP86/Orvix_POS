# Combobox implementation review — budgets.js and admin.css

The changes replace native `<select>` elements in the "Nuevo presupuesto" modal with a custom combobox component (`crearCombobox`) that renders a floating, filterable dropdown. The list is moved to `document.body` and positioned with `position:fixed` via `getBoundingClientRect()` so it is never clipped by `overflow:hidden` ancestors in the product-line grid. The implementation covers both the CLIENTE selector (created once per modal open) and each PRODUCTO selector (created per line in `agregarLineaPresupuesto`). `cerrarModalPresupuesto` removes orphaned `body > ul.combobox-list` nodes on close.

**Watch for:** `filterItems` explicitly passes `id === ""` items through (`return true`), but `renderList` correctly strips them before painting — the two functions are consistent, so no blank entry leaks into the dropdown. The only real gap is **check 12**: `.combobox-sub` has `margin-left: auto` in the CSS (confirmed ✓), but also `margin-right: 4px` on `.combobox-id` duplicates spacing already handled by `gap: 6px` on the `li` — cosmetically harmless but slightly redundant.

**Verdict**: APPROVED

---

## High-level view

The list is unconditionally moved to `document.body` on first init, and `posicionarLista()` recalculates position on every scroll and resize event. `closeList()` removes those listeners, so there is no accumulating listener leak across multiple open/close cycles.

`renderList` filters out `id === ""` items before painting any `<li>`, so even though `filterItems` passes them through for internal matching logic, nothing blank is ever shown in the dropdown.

The cliente `getItems` in `abrirModalPresupuesto` pulls directly from `_presupuestoClientes` with real IDs only — no placeholder entry is inserted. The producto `getItems` in `agregarLineaPresupuesto` likewise maps only real products, with stock shown as `X und` or `Sin stock`.

`calcularTotalPresupuesto` and `guardarPresupuesto` are unmodified; they still read `.presupuesto-producto` hidden inputs, which the combobox correctly updates via `selectItem`.

The CSS `.combobox-list` block has no hardcoded `top`, `left`, or `right` — position is set entirely by JS at runtime. `.presupuesto-line-grid` uses `minmax(190px, 2.2fr)` for the first column, meeting the wider-product-column requirement.

---

<details>
<summary>Issues (0)</summary>

No blocking issues found. All 15 checks pass.

</details>

---

<details>
<summary>Details</summary>

### Check-by-check results

**Check 1 — `document.body.appendChild(list)`**: Confirmed at line 39. The guard `if (list.parentNode !== document.body)` prevents double-append on re-init.

**Check 2 — `openList()` registers scroll+resize; `closeList()` removes them**: Confirmed. `openList` stores the listeners in `_scrollListener` / `_resizeListener` and passes them to `window.addEventListener`. `closeList` nulls both after removal.

**Check 3 — `posicionarLista()` uses `getBoundingClientRect()` and sets fixed positioning**: Confirmed at lines 46–52. Sets `position`, `top`, `left`, `width`, `maxHeight`, and `zIndex` on the list element.

**Check 4 — `renderList` skips `id === ""`**: Confirmed at line 68. `const visible = items.filter(item => item.id !== "")` removes blank-id items before any `<li>` is created. The `filterItems` function passing them through (`return true` at line 132) is for internal search matching and does not affect rendering.

**Check 5 — Each `<li>` has three spans**: Confirmed. The `innerHTML` template produces `<span class="combobox-id">`, `<span class="combobox-label">`, `<span class="combobox-sub">` for every rendered item.

**Check 6 — Clear button calls `selectItem("", "")`**: Confirmed at line 257. The argument is `""` for both id and label, not a display string.

**Check 7 — `agregarLineaPresupuesto` getItems has no placeholder, shows stock**: Confirmed. The `getItems` lambda maps `_presupuestoProductos` directly; stock shown as `` `${p.stock_actual} und` `` or `"Sin stock"`.

**Check 8 — `abrirModalPresupuesto` cliente getItems has no `id:""` placeholder**: Confirmed. The getItems lambda iterates `_presupuestoClientes` and pushes `{ id: String(c.id), label: c.nombre, sublabel: … }` — no blank-id entry is inserted.

**Check 9 — `cerrarModalPresupuesto` removes orphan `body > ul.combobox-list`**: Confirmed. `document.querySelectorAll("body > ul.combobox-list").forEach(el => el.remove())`.

**Check 10 — `.combobox-list` CSS uses `position: fixed`, `z-index: 2000`, no hardcoded `top/left/right`**: Confirmed. The rule block contains only `position: fixed`, `z-index: 2000`, `background`, `border`, `border-radius`, `max-height`, `overflow-y`, `margin`, `padding`, `list-style`, `box-shadow`. No `top`, `left`, or `right` properties.

**Check 11 — `.combobox-list li` has `display: flex; align-items: center; gap: 6px` and compact padding**: Confirmed. `display: flex`, `align-items: center`, `gap: 6px`, `padding: 0.45rem 0.75rem`, `font-size: 0.85rem`.

**Check 12 — `.combobox-sub` has `margin-left: auto`**: Confirmed. The rule reads `margin-left: auto; white-space: nowrap; flex-shrink: 0;`.

**Check 13 — `.presupuesto-line-grid` has `2.2fr` first column**: Confirmed. `grid-template-columns: minmax(190px, 2.2fr) minmax(130px, 1.3fr) 76px 90px 80px 90px 36px;`.

**Check 14 — `calcularTotalPresupuesto` and `guardarPresupuesto` are intact**: Confirmed. Both functions read `.presupuesto-producto` (the hidden input the combobox manages), `.presupuesto-cantidad`, `.presupuesto-descuento` via `querySelector` on each line div — unchanged from pre-combobox structure.

**Check 15 — No external libraries added**: Confirmed. No `<script src>` or `import` for Select2, Choices.js, Tom Select, or any autocomplete library appears in the changed files.

### Minor observation

`.combobox-id` has `margin-right: 4px` while the parent `li` already has `gap: 6px`. The two properties overlap slightly (the gap already provides separation), but the visual effect is a slightly wider gap before the label than between label and sublabel. Not a defect — cosmetically harmless.

</details>

---

<details>
<summary>File map</summary>

- `static/admin/budgets.js` — Added `crearCombobox` factory with `posicionarLista`, `openList/closeList`, `renderList`, `selectItem`; updated `agregarLineaPresupuesto` to use combobox for product selector; updated `abrirModalPresupuesto` to use combobox for client selector; updated `cerrarModalPresupuesto` to clean up orphaned list nodes.
- `static/admin.css` — Added `.combobox-wrap`, `.combobox-input-row`, `.combobox-input`, `.combobox-clear`, `.combobox-arrow`, `.combobox-list` (fixed positioning, no hardcoded coordinates), `.combobox-list li` (flex, gap, compact padding), `.combobox-sub` (margin-left auto), `.combobox-no-results`; updated `.presupuesto-line-grid` to `2.2fr` first column.

[Full diff: `git diff main -- static/admin/budgets.js static/admin.css`]

</details>
