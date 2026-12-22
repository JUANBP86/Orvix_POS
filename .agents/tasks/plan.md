# Implementation Plan

Files touched: `static/admin/budgets.js`, `static/admin.css`  
Template (`templates/admin/_budget_modals.html`) does **not** need changes — the HTML structure is already correct.

---

- [ ] 1. **Move `<ul class="combobox-list">` to `document.body` and implement `position:fixed` via `posicionarLista()`**

  Inside `crearCombobox`, after the existing guard (`if (!inputEl || …) return;`) and after `const list = listEl;`, detach the `<ul>` from wherever it currently lives in the DOM and re-append it to `document.body`. Store scroll/resize listener refs on the closure so they can be removed on close. Add `posicionarLista()` that reads `inp.getBoundingClientRect()` and sets the list's style directly.

  **What to find** (in `crearCombobox`, after `const hidden = hiddenEl;`):

  ```js
  let lastValidId    = "";
  ```

  **Replace with:**

  ```js
  // Move list to body so it is never clipped by overflow:hidden ancestors
  if (list.parentNode !== document.body) {
      document.body.appendChild(list);
  }

  let _scrollListener = null;
  let _resizeListener = null;

  function posicionarLista() {
      const rect = inp.getBoundingClientRect();
      list.style.position  = "fixed";
      list.style.top       = (rect.bottom + 4) + "px";
      list.style.left      = rect.left + "px";
      list.style.width     = Math.max(rect.width, 340) + "px";
      list.style.maxHeight = "210px";
      list.style.zIndex    = "2000";
  }

  let lastValidId    = "";
  ```

  Then replace the **existing `openList` function**:

  ```js
  function openList() {
      const items = getItems();
      const q = normalizeText(inp.value);
      const filtered = q ? filterItems(items, q) : items;
      renderList(filtered);
      posicionarLista();
      list.classList.remove("hidden");
      inp.setAttribute("aria-expanded", "true");
      _scrollListener = () => posicionarLista();
      _resizeListener = () => posicionarLista();
      window.addEventListener("scroll", _scrollListener, true);
      window.addEventListener("resize", _resizeListener);
  }
  ```

  And replace the **existing `closeList` function**:

  ```js
  function closeList() {
      list.classList.add("hidden");
      inp.setAttribute("aria-expanded", "false");
      highlightIndex = -1;
      if (_scrollListener) {
          window.removeEventListener("scroll", _scrollListener, true);
          _scrollListener = null;
      }
      if (_resizeListener) {
          window.removeEventListener("resize", _resizeListener);
          _resizeListener = null;
      }
  }
  ```

  Files: `static/admin/budgets.js`  
  Verify: Open the modal, add a product line, click the product combobox → the dropdown appears visually on top of all rows without pushing content down, and repositions when the user scrolls the modal.

---

- [ ] 2. **Clean up orphan `<ul>` elements when `cerrarModalPresupuesto` is called**

  Replace the existing `cerrarModalPresupuesto` function:

  **Find:**

  ```js
  function cerrarModalPresupuesto() {
      document.getElementById("modalPresupuestoOverlay").classList.add("hidden");
  }
  ```

  **Replace with:**

  ```js
  function cerrarModalPresupuesto() {
      document.getElementById("modalPresupuestoOverlay").classList.add("hidden");
      // Remove any combobox lists that were moved to document.body
      document.querySelectorAll("body > ul.combobox-list").forEach(el => el.remove());
  }
  ```

  Files: `static/admin/budgets.js`  
  Verify: Open the modal, open a combobox dropdown, then close the modal via "Volver" or the ✕ button. Inspect `document.body` in DevTools — no stray `<ul class="combobox-list">` elements remain.

---

- [ ] 3. **Fix `renderList` to skip items with `id === ""` and use the three-`<span>` layout**

  **Find** the existing `renderList` function (the whole body, from `list.innerHTML = ""` to the closing `}`):

  ```js
  function renderList(items) {
      list.innerHTML = "";
      highlightIndex = -1;
      if (!items.length) {
          const li = document.createElement("li");
          li.className = "combobox-no-results";
          li.textContent = "Sin resultados";
          list.appendChild(li);
          return;
      }
      items.forEach((item, idx) => {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.setAttribute("aria-selected", "false");
          li.dataset.id    = String(item.id);
          li.dataset.label = String(item.label);
          if (item.id === "") {
              li.textContent = item.label;
          } else {
              li.innerHTML = `<span class="combobox-id">#${item.id}</span>${escapeHtml(item.label)}`
                  + (item.sublabel ? ` <span class="combobox-sub">${escapeHtml(item.sublabel)}</span>` : "");
          }
          li.addEventListener("mousedown", e => {
              e.preventDefault();
              selectItem(item.id, item.label);
          });
          list.appendChild(li);
      });
  }
  ```

  **Replace with:**

  ```js
  function renderList(items) {
      list.innerHTML = "";
      highlightIndex = -1;
      // Filter out blank-id placeholder items — they appear only as input placeholder text
      const visible = items.filter(item => item.id !== "");
      if (!visible.length) {
          const li = document.createElement("li");
          li.className = "combobox-no-results";
          li.textContent = "Sin resultados";
          list.appendChild(li);
          return;
      }
      visible.forEach((item, idx) => {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.setAttribute("aria-selected", "false");
          li.dataset.id    = String(item.id);
          li.dataset.label = String(item.label);
          li.innerHTML =
              `<span class="combobox-id">#${item.id}</span>` +
              `<span class="combobox-label">${escapeHtml(item.label)}</span>` +
              `<span class="combobox-sub">${escapeHtml(item.sublabel || "")}</span>`;
          li.addEventListener("mousedown", e => {
              e.preventDefault();
              selectItem(item.id, item.label);
          });
          list.appendChild(li);
      });
  }
  ```

  Files: `static/admin/budgets.js`  
  Verify: Open the client combobox — "Cliente sin identificar" does not appear in the dropdown list. Open a product combobox — "Selecciona un producto" does not appear. Each row shows `#id  Name  sublabel` in three spans.

---

- [ ] 4. **Fix the clear button to call `selectItem("", "")` instead of `selectItem("", "Cliente sin identificar")`**

  **Find:**

  ```js
  clr.addEventListener("click", e => {
      e.preventDefault();
      selectItem("", "Cliente sin identificar");
      inp.focus();
  });
  ```

  **Replace with:**

  ```js
  clr.addEventListener("click", e => {
      e.preventDefault();
      selectItem("", "");
      inp.focus();
  });
  ```

  Files: `static/admin/budgets.js`  
  Verify: Select a client, then click ×. The input clears and the hidden field is empty (`""`).

---

- [ ] 5. **Change the product `getItems` to use stock as sublabel and remove both placeholder items**

  **Find** the `getItems` callback inside `agregarLineaPresupuesto`:

  ```js
        getItems: () => {
              const items = [{ id: "", label: "Selecciona un producto", sublabel: "" }];
              (_presupuestoProductos || []).forEach(p => {
                  const sub = p.codigo_barras || "";
                  items.push({ id: String(p.id), label: p.nombre, sublabel: sub });
              });
              return items;
          },
  ```

  **Replace with:**

  ```js
        getItems: () => {
              const items = [];
              (_presupuestoProductos || []).forEach(p => {
                  const sub = p.stock_actual > 0 ? `${p.stock_actual} und` : "Sin stock";
                  items.push({ id: String(p.id), label: p.nombre, sublabel: sub });
              });
              return items;
          },
  ```

  Then **find** the client `getItems` callback inside `abrirModalPresupuesto`:

  ```js
        getItems: () => {
              const items = [{ id: "", label: "Cliente sin identificar", sublabel: "" }];
              (_presupuestoClientes || []).forEach(c => {
                  const sub = [c.documento, c.telefono].filter(Boolean).join(" · ");
                  items.push({ id: String(c.id), label: c.nombre, sublabel: sub });
              });
              return items;
          }
  ```

  **Replace with:**

  ```js
        getItems: () => {
              const items = [];
              (_presupuestoClientes || []).forEach(c => {
                  const sub = [c.documento, c.telefono].filter(Boolean).join(" · ");
                  items.push({ id: String(c.id), label: c.nombre, sublabel: sub });
              });
              return items;
          }
  ```

  Files: `static/admin/budgets.js`  
  Verify: Open a product combobox — each option shows stock (e.g. `931 und` or `Sin stock`) in the third span. No blank first option in either combobox.

---

- [ ] 6. **CSS: update `.presupuesto-line-grid` column widths**

  **Find** in `admin.css`:

  ```css
  .presupuesto-line-grid {
    display: grid;
    grid-template-columns: minmax(190px, 2fr) minmax(140px, 1.35fr) 76px 110px 92px 110px 34px;
    align-items: center; gap: 8px; min-width: 850px;
  }
  ```

  **Replace the `grid-template-columns` line only:**

  ```css
  .presupuesto-line-grid {
    display: grid;
    grid-template-columns: minmax(190px, 2.2fr) minmax(130px, 1.3fr) 76px 90px 80px 90px 36px;
    align-items: center; gap: 8px; min-width: 850px;
  }
  ```

  Files: `static/admin.css`  
  Verify: Reload the page and open the budget modal → the product column is wider, all columns fit without horizontal overflow.

---

- [ ] 7. **CSS: rewrite `.combobox-list` for `position:fixed` and improved appearance**

  **Find:**

  ```css
  .combobox-list {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    z-index: 1050;
    background: #fff;
    border: 1px solid var(--border, #e2e8f0);
    border-radius: 6px;
    max-height: 220px;
    overflow-y: auto;
    margin: 2px 0 0;
    padding: 0;
    list-style: none;
    box-shadow: 0 4px 12px rgba(0,0,0,0.1);
  }
  ```

  **Replace with:**

  ```css
  .combobox-list {
    position: fixed;
    z-index: 2000;
    background: #fff;
    border: 1px solid var(--border, #e2e8f0);
    border-radius: 8px;
    max-height: 210px;
    overflow-y: auto;
    margin: 0;
    padding: 0;
    list-style: none;
    box-shadow: 0 10px 25px rgba(15,23,42,.15);
  }
  ```

  (Note: `top`, `left`, `right`, and `width` are removed here because they are now set entirely by `posicionarLista()` in JS.)

  Files: `static/admin.css`  
  Verify: The dropdown never clips behind `overflow:hidden` containers and shows no visual regression on the client combobox.

---

- [ ] 8. **CSS: update `.combobox-list li` for flex layout and compact padding**

  **Find:**

  ```css
  .combobox-list li {
    padding: 0.5rem 0.75rem;
    cursor: pointer;
    font-size: 0.85rem;
    border-bottom: 1px solid var(--border, #f1f5f9);
    line-height: 1.4;
  }
  ```

  **Replace with:**

  ```css
  .combobox-list li {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0.45rem 0.75rem;
    cursor: pointer;
    font-size: 0.85rem;
    border-bottom: 1px solid var(--border, #f1f5f9);
    line-height: 1.4;
  }
  ```

  Files: `static/admin.css`  
  Verify: Each dropdown item shows `#id`, name, and stock side by side on one line.

---

- [ ] 9. **CSS: add `.combobox-label` rule and update `.combobox-sub` to push to the right**

  After the existing `.combobox-list li .combobox-sub` rule, add a new rule for `.combobox-label` and update `.combobox-sub`.

  **Find:**

  ```css
  .combobox-list li .combobox-sub {
    font-size: 0.75rem;
    color: var(--muted, #94a3b8);
    margin-left: 4px;
  }
  ```

  **Replace with:**

  ```css
  .combobox-list li .combobox-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .combobox-list li .combobox-sub {
    font-size: 0.75rem;
    color: var(--muted, #94a3b8);
    margin-left: auto;
    white-space: nowrap;
    flex-shrink: 0;
  }
  ```

  Files: `static/admin.css`  
  Verify: Stock label (`931 und` / `Sin stock`) appears right-aligned inside each product option, and long product names are truncated with `…` rather than wrapping.

---

## Dependency order summary

Items 1–5 are all in `budgets.js` and are independent of the CSS changes (6–9). Items 6–9 are pure CSS and can be applied in any order relative to each other. Apply JS changes first so the new three-span HTML structure is in place before the CSS flex rules are tested together.

## Quick smoke-test sequence

1. `python -m flask run` (or however the dev server starts) and open the admin page.  
2. Navigate to Presupuestos → click **+ Nuevo presupuesto**.  
3. Click the **Cliente** field: dropdown appears floating, no "Cliente sin identificar" placeholder row, each option shows `#id  Name  doc·phone`.  
4. Type a partial name → list filters live. Click an option → input shows `#1 · Juan Prueba`, hidden field has the ID, × button appears.  
5. Click × → input empties, hidden field is `""`.  
6. Click **+ Agregar línea**, click the **Producto** combobox: dropdown floats above subsequent rows without displacing them. Each option shows `#id  ProductName  931 und`.  
7. Close the modal via **Volver** → inspect `document.body` in DevTools, no stray `<ul class="combobox-list">` present.
