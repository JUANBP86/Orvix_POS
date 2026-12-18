// ═══════════════════════════════════════════════════════════════
// PRESUPUESTOS
// ═══════════════════════════════════════════════════════════════

let _presupuestoProductos = [];
let _presupuestoClientes = [];

/**
 * Crea un combobox de búsqueda sobre un campo existente.
 * @param {object} config
 * @param {string} config.inputId       - ID del <input type="text"> visible
 * @param {string} config.hiddenId      - ID del <input type="hidden"> con el valor real
 * @param {string} config.listId        - ID del <ul> desplegable
 * @param {string} config.clearId       - ID del botón × limpiar
 * @param {function} config.getItems    - función que devuelve array de {id, label, sublabel}
 * @param {function} [config.onChange]  - callback(id, label) cuando cambia la selección
 */
function crearCombobox(config) {
    // Soportar tanto referencias directas (inputEl) como IDs (inputId)
    const inputEl  = config.inputEl  || document.getElementById(config.inputId);
    const hiddenEl = config.hiddenEl || document.getElementById(config.hiddenId);
    const listEl   = config.listEl   || document.getElementById(config.listId);
    const clearEl  = config.clearEl  || document.getElementById(config.clearId);
    if (!inputEl || !hiddenEl || !listEl || !clearEl) return;

    // Eliminar listeners anteriores clonando el nodo (safe re-init)
    const newInput = inputEl.cloneNode(true);
    inputEl.parentNode.replaceChild(newInput, inputEl);
    const newClear = clearEl.cloneNode(true);
    clearEl.parentNode.replaceChild(newClear, clearEl);

    const inp   = newInput;
    const clr   = newClear;
    const list  = listEl;
    const hidden = hiddenEl;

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
    let lastValidLabel = "";
    let highlightIndex = -1;

    function getItems() {
        try { return config.getItems(); } catch(e) { return []; }
    }

    function normalizeText(t) {
        return String(t || "").toLowerCase().replace(/^#/, "").trim();
    }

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
                (config.showId !== false ? `<span class="combobox-id">#${item.id}</span>` : "") +
                `<span class="combobox-label">${escapeHtml(item.label)}</span>` +
                (config.showSublabel !== false && item.sublabel ? `<span class="combobox-sub">${escapeHtml(item.sublabel)}</span>` : "");
            li.addEventListener("mousedown", e => {
                e.preventDefault();
                selectItem(item.id, item.label);
            });
            list.appendChild(li);
        });
    }

    function escapeHtml(s) {
        return String(s || "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    }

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

    function filterItems(items, q) {
        const numeric = /^\d+$/.test(q);
        return items.filter(item => {
            if (item.id === "") return false; // placeholder never shown in list
            if (numeric && String(item.id).includes(q)) return true;
            if (normalizeText(item.label).includes(q)) return true;
            if (item.sublabel && normalizeText(item.sublabel).includes(q)) return true;
            return false;
        });
    }

    function selectItem(id, label) {
        lastValidId    = id;
        lastValidLabel = label;
        hidden.value   = id;
        if (id === "") {
            inp.value = "";
        } else if (config.formatDisplay) {
            inp.value = config.formatDisplay(id, label);
        } else {
            inp.value = `#${id} · ${label}`;
        }
        clr.classList.toggle("hidden", id === "");
        closeList();
        if (config.onChange) config.onChange(id, label);
    }

    function restoreLastValid() {
        const currentText = inp.value.trim();
        // If the field is empty, clear hidden value and button
        if (!currentText) {
            hidden.value = "";
            lastValidId    = "";
            lastValidLabel = "";
            clr.classList.add("hidden");
            return;
        }
        // Check if current text matches a valid item
        const items = getItems();
        const match = items.find(item => {
            if (item.id === "") return false;
            let expected;
            if (config.formatDisplay) {
                expected = config.formatDisplay(item.id, item.label);
            } else {
                expected = `#${item.id} · ${item.label}`;
            }
            return expected.toLowerCase() === currentText.toLowerCase();
        });
        if (match) {
            // Text is already the correct display value — nothing to do
            return;
        }
        // Partial / unrecognised text: leave the text in place but
        // invalidate the hidden value so no stale ID gets submitted
        hidden.value = "";
        lastValidId    = "";
        lastValidLabel = "";
        clr.classList.remove("hidden");
    }

    function highlightItem(idx) {
        const lis = [...list.querySelectorAll("li:not(.combobox-no-results)")];
        lis.forEach((li, i) => {
            li.setAttribute("aria-selected", i === idx ? "true" : "false");
            if (i === idx) li.scrollIntoView({ block: "nearest" });
        });
        highlightIndex = idx;
    }

    // ── Event listeners ──

    inp.addEventListener("focus", () => openList());

    inp.addEventListener("click", () => openList());

    inp.addEventListener("input", () => {
        const q = normalizeText(inp.value);
        const items = getItems();
        const filtered = q ? filterItems(items, q) : items;
        renderList(filtered);
        list.classList.remove("hidden");
        inp.setAttribute("aria-expanded", "true");
        // If input was cleared by typing, reset hidden
        if (!inp.value.trim()) {
            hidden.value = "";
            clr.classList.add("hidden");
        } else {
            clr.classList.remove("hidden");
        }
    });

    inp.addEventListener("keydown", e => {
        const lis = [...list.querySelectorAll("li:not(.combobox-no-results)")];
        if (e.key === "ArrowDown") {
            e.preventDefault();
            if (list.classList.contains("hidden")) openList();
            const next = Math.min(highlightIndex + 1, lis.length - 1);
            highlightItem(next);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            const prev = Math.max(highlightIndex - 1, 0);
            highlightItem(prev);
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (!list.classList.contains("hidden") && highlightIndex >= 0 && lis[highlightIndex]) {
                const li = lis[highlightIndex];
                selectItem(li.dataset.id, li.dataset.label);
            } else if (!list.classList.contains("hidden") && lis.length === 1) {
                const li = lis[0];
                selectItem(li.dataset.id, li.dataset.label);
            }
        } else if (e.key === "Escape") {
            closeList();
            restoreLastValid();
        }
    });

    inp.addEventListener("blur", () => {
        // Delay to allow mousedown on list items to fire first
        setTimeout(() => {
            closeList();
            restoreLastValid();
        }, 150);
    });

    clr.addEventListener("click", e => {
        e.preventDefault();
        selectItem("", "");
        inp.focus();
    });

    // Initialize with empty state
    hidden.value = "";
    inp.value    = "";
    clr.classList.add("hidden");
    lastValidId    = "";
    lastValidLabel = "";

    return { preselect: selectItem };
}

async function renderPresupuestos() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando presupuestos…");
    try {
        await cargarCatPresupuestos();
        const data = await api("GET", "/presupuestos?per_page=100");
        pintarPresupuestos(data);
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

async function cargarCatPresupuestos() {
    const [productos, clientes] = await Promise.all([
        api("GET", "/productos?activo=1"),
        api("GET", "/clientes"),
    ]);
    _presupuestoProductos = productos.productos || productos || [];
    _presupuestoClientes = clientes.clientes || clientes || [];
}

async function buscarPresupuestos() {
    const estado = document.getElementById("presupuestoFiltroEstado")?.value || "";
    const buscar = document.getElementById("presupuestoBuscar")?.value.trim() || "";
    const params = new URLSearchParams({ per_page: "100" });
    if (estado) params.set("estado", estado);
    if (buscar) params.set("buscar", buscar);
    try {
        const data = await api("GET", `/presupuestos?${params}`);
        pintarPresupuestos(data);
    } catch (e) {
        toast(e.message, "error");
    }
}

function pintarPresupuestos(data) {
    const main = document.getElementById("mainContent");
    const rows = (data.presupuestos || []).map(p => {
        const estadoClase = {
            borrador: "badge-blue",
            aprobado: "badge-green",
            rechazado: "badge-red",
            vencido: "badge-yellow",
            convertido: "badge-green",
            anulado: "badge-red",
        }[p.estado] || "badge-blue";
        const puedeEditar = p.estado === "borrador";
        const puedeAprobar = p.estado === "borrador";
        const puedeConvertir = p.estado === "aprobado";
        return `<tr>
          <td style="font-weight:750;">${esc(p.numero)}</td>
          <td>${esc(p.cliente_nombre || "Sin identificar")}</td>
          <td>${p.creado_en ? esc(String(p.creado_en).replace("T"," ").slice(0,16)) : "—"}</td>
          <td>${p.vigencia_hasta ? esc(p.vigencia_hasta) : "Sin límite"}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:750;">$${fmt(p.total)}</td>
          <td><span class="badge ${estadoClase}">${esc(p.estado)}</span></td>
          <td>
            <div class="td-actions">
              <button class="btn btn-ghost btn-sm" type="button" aria-label="Ver cotización PDF" onclick="abrirCotizacionPresupuestoAdmin(${Number(p.id)})">Cotización</button>
              <button class="btn btn-ghost btn-sm" type="button" onclick="abrirDetallePresupuesto(${Number(p.id)})">Ver</button>
              ${puedeEditar ? `<button class="btn btn-ghost btn-sm" type="button" onclick="abrirModalPresupuesto(${Number(p.id)})">Editar</button>` : ""}
              ${puedeAprobar ? `<button class="btn btn-primary btn-sm" type="button" onclick="cambiarEstadoPresupuesto(${Number(p.id)},'aprobado')">Aprobar</button>` : ""}
              ${puedeConvertir ? `<button class="btn btn-primary btn-sm" type="button" onclick="abrirConvertirPresupuesto(${Number(p.id)},${Number(p.total)})">Convertir</button>` : ""}
              ${p.estado === "borrador" ? `<button class="btn btn-ghost btn-sm" type="button" onclick="cambiarEstadoPresupuesto(${Number(p.id)},'rechazado')">Rechazar</button>` : ""}
            </div>
          </td>
        </tr>`;
    }).join("");

    main.innerHTML = `
      <div>
        <div class="page-title">🧾 Presupuestos</div>
        <div class="page-subtitle">Cotizaciones, vigencia y conversión a venta</div>
      </div>
      <div class="table-wrap">
        <div class="table-toolbar">
          <span class="table-toolbar-title">Listado</span>
          <input id="presupuestoBuscar" class="inp" style="max-width:260px;" placeholder="Número, cliente o N° de cliente" value="${esc(document.getElementById("presupuestoBuscar")?.value || "")}" oninput="buscarPresupuestos()">
          <select id="presupuestoFiltroEstado" class="inp" style="width:auto;" onchange="buscarPresupuestos()">
            <option value="">Todos los estados</option>
            ${["borrador","aprobado","rechazado","vencido","convertido","anulado"].map(estado =>
                `<option value="${estado}" ${document.getElementById("presupuestoFiltroEstado")?.value === estado ? "selected" : ""}>${estado[0].toUpperCase()+estado.slice(1)}</option>`
            ).join("")}
          </select>
          <button class="btn btn-primary btn-sm" type="button" onclick="abrirModalPresupuesto()">+ Nuevo presupuesto</button>
        </div>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>Presupuesto</th><th>Cliente</th><th>Creado</th><th>Vigencia</th><th style="text-align:right;">Total</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>${rows || `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--muted);">No hay presupuestos</td></tr>`}</tbody>
          </table>
        </div>
      </div>`;
}

function fechaCotizacionPresupuesto(valor) {
    if (!valor) return "—";
    const texto = String(valor);
    const fecha = new Date(/^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T12:00:00` : texto);
    return Number.isNaN(fecha.getTime())
        ? texto
        : fecha.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" });
}

async function abrirCotizacionPresupuestoAdmin(presupuestoId) {
    try {
        const data = await api("GET", `/presupuestos/${presupuestoId}`);
        const presupuesto = data.presupuesto;
        const items = data.items || [];
        const numero = presupuesto.numero || `P-${Number(presupuestoId)}`;
        const filas = items.map(item => `
          <tr>
            <td><strong>${esc(item.nombre_snapshot)}</strong>
              ${item.codigo_snapshot ? `<span class="presupuesto-quote-item-code">Código: ${esc(item.codigo_snapshot)}</span>` : ""}
            </td>
            <td class="numeric">${Number(item.cantidad)}</td>
            <td class="numeric">$${fmtMoney(item.precio_unitario)}</td>
            <td class="numeric">$${fmtMoney(item.descuento_linea)}</td>
            <td class="numeric"><strong>$${fmtMoney(item.subtotal)}</strong></td>
          </tr>`).join("");
        const contenido = document.getElementById("presupuestoCotizacionContenido");
        contenido.dataset.numero = String(numero);
        contenido.innerHTML = `
          <article class="print-document presupuesto-quote-document">
            <header class="presupuesto-quote-header">
              <div class="presupuesto-quote-brand">ORVIX POS<small>COTIZACIONES</small></div>
              <div class="presupuesto-quote-title">
                <h1>COTIZACIÓN</h1>
                <strong>${esc(numero)}</strong>
              </div>
            </header>
            <div class="presupuesto-quote-meta">
              <div><span>Fecha de emisión</span><strong>${esc(fechaCotizacionPresupuesto(presupuesto.creado_en))}</strong></div>
              <div><span>Vigencia hasta</span><strong>${esc(fechaCotizacionPresupuesto(presupuesto.vigencia_hasta))}</strong></div>
              <div><span>Tipo de venta</span><strong>${presupuesto.tipo_venta === "mayoreo" ? "Mayoreo" : "Detal"}</strong></div>
            </div>
            <section class="presupuesto-quote-client">
              <span>Preparada para</span>
              <strong>${esc(presupuesto.cliente_nombre || "Cliente sin identificar")}</strong>
              <div class="presupuesto-quote-client-details">
                ${presupuesto.cliente_numero ? `Cliente #${Number(presupuesto.cliente_numero)}` : ""}
                ${presupuesto.cliente_telefono ? ` · Tel. ${esc(presupuesto.cliente_telefono)}` : ""}
                ${presupuesto.creado_por ? ` · Atendido por ${esc(presupuesto.creado_por)}` : ""}
              </div>
            </section>
            <table class="presupuesto-quote-table">
              <thead><tr><th>Producto</th><th class="numeric">Cant.</th><th class="numeric">Precio unitario</th><th class="numeric">Desc.</th><th class="numeric">Subtotal</th></tr></thead>
              <tbody>${filas || `<tr><td colspan="5">Sin productos</td></tr>`}</tbody>
            </table>
            <div class="presupuesto-quote-totals">
              <div class="presupuesto-quote-total-row"><span>Subtotal</span><strong>$${fmtMoney(presupuesto.subtotal)}</strong></div>
              <div class="presupuesto-quote-total-row"><span>Descuento global</span><strong>− $${fmtMoney(presupuesto.descuento)}</strong></div>
              <div class="presupuesto-quote-total-row presupuesto-quote-total-final"><span>Total cotizado</span><strong>$${fmtMoney(presupuesto.total)}</strong></div>
            </div>
            ${presupuesto.notas ? `<section class="presupuesto-quote-notes"><strong>Notas</strong><div>${esc(presupuesto.notas)}</div></section>` : ""}
            <p class="presupuesto-quote-terms">
              La disponibilidad de inventario se confirma al convertir la cotización en venta. Esta cotización no reserva existencias.
            </p>
          </article>`;
        document.getElementById("modalCotizacionPresupuestoOverlay").classList.remove("hidden");
        document.getElementById("btnImprimirCotizacionPresupuesto").focus();
    } catch (e) {
        toast(e.message, "error");
    }
}

function cerrarCotizacionPresupuestoAdmin() {
    cerrarDocumentoAdmin("modalCotizacionPresupuestoOverlay");
}

function imprimirCotizacionPresupuestoAdmin() {
    const numero = document.getElementById("presupuestoCotizacionContenido").dataset.numero || "cotizacion";
    const nombreArchivo = `Cotizacion-${numero}`.replace(/[^a-zA-Z0-9_-]+/g, "-");
    imprimirDocumentoAdmin("modalCotizacionPresupuestoOverlay", nombreArchivo);
}

function opcionesProductosPresupuesto() {
    return _presupuestoProductos.map(producto => {
        const stock = Math.max(0, Number(producto.stock_actual) || 0);
        const unidad = producto.unidad || "und";
        const codigo = producto.codigo_barras ? ` · ${esc(producto.codigo_barras)}` : "";
        return `<option value="${Number(producto.id)}">${esc(producto.nombre)}${codigo}</option>`;
    }).join("");
}

async function abrirModalPresupuesto(presupuestoId = null) {
    // Guard: load catalog only if not yet populated
    if (!_presupuestoClientes?.length || !_presupuestoProductos?.length) {
        await cargarCatPresupuestos();
    }
    const productoOptions = opcionesProductosPresupuesto();
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("modalPresupuestoTitulo").textContent = presupuestoId ? "Editar presupuesto" : "Nuevo presupuesto";
    document.getElementById("formPresupuesto").reset();
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("presupuestoLineas").innerHTML = "";
    document.getElementById("presupuestoLineas").dataset.options = productoOptions;

    let clientePreseleccionadoId = "";
    let clientePreseleccionadoNombre = "";

    if (presupuestoId) {
        try {
            const data = await api("GET", `/presupuestos/${presupuestoId}`);
            const p = data.presupuesto;
            clientePreseleccionadoId = p.cliente_id ? String(p.cliente_id) : "";
            if (clientePreseleccionadoId) {
                const c = (_presupuestoClientes || []).find(cl => String(cl.id) === clientePreseleccionadoId);
                clientePreseleccionadoNombre = c ? c.nombre : "";
            }
            document.getElementById("presupuestoTipo").value = p.tipo_venta;
            document.getElementById("presupuestoVigencia").value = p.vigencia_hasta || "";
            document.getElementById("presupuestoDescuento").value = p.descuento;
            document.getElementById("presupuestoNotas").value = p.notas || "";
            data.items.forEach(item => agregarLineaPresupuesto({
                producto_id: item.producto_id,
                cantidad: item.cantidad,
                descuento: item.descuento_linea,
            }));
            calcularTotalPresupuesto();
        } catch (e) {
            toast(e.message, "error");
            return;
        }
    } else {
        agregarLineaPresupuesto();
    }

    document.getElementById("modalPresupuestoOverlay").classList.remove("hidden");

    const cb = crearCombobox({
        inputId:  "presupuestoClienteInput",
        hiddenId: "presupuestoCliente",
        listId:   "comboboxClienteList",
        clearId:  "presupuestoClienteClear",
        getItems: () => {
            const items = [];
            (_presupuestoClientes || []).forEach(c => {
                const sub = [c.documento, c.telefono].filter(Boolean).join(" · ");
                items.push({ id: String(c.id), label: c.nombre, sublabel: sub });
            });
            return items;
        }
    });

    // Pre-seleccionar cliente al editar (usa la interfaz interna para mantener lastValidId/lastValidLabel)
    if (clientePreseleccionadoId && cb) {
        cb.preselect(clientePreseleccionadoId, clientePreseleccionadoNombre);
    }

    document.getElementById("presupuestoClienteInput").focus();
}

function cerrarModalPresupuesto() {
    document.getElementById("modalPresupuestoOverlay").classList.add("hidden");
    // Remove any combobox lists that were moved to document.body
    document.querySelectorAll("body > ul.combobox-list").forEach(el => el.remove());
}

function agregarLineaPresupuesto(datos = null) {
    const contenedor = document.getElementById("presupuestoLineas");
    const linea = document.createElement("div");
    linea.className = "presupuesto-linea presupuesto-line-grid";
    linea.innerHTML = `
      <div class="combobox-wrap presupuesto-producto-wrap">
        <div class="combobox-input-row">
          <input type="text" class="inp combobox-input presupuesto-producto-input"
                 placeholder="Buscar producto..." autocomplete="off" role="combobox"
                 aria-expanded="false" aria-autocomplete="list">
          <button type="button" class="combobox-clear hidden" aria-label="Limpiar producto" tabindex="-1">×</button>
          <span class="combobox-arrow" aria-hidden="true">▾</span>
        </div>
        <ul class="combobox-list hidden" role="listbox"></ul>
        <input type="hidden" class="presupuesto-producto" value="">
      </div>
      <span class="presupuesto-stock-status is-unselected" role="status">Selecciona producto</span>
      <input class="inp presupuesto-cantidad" type="number" min="1" step="1" value="${datos?.cantidad || 1}" aria-label="Cantidad" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-unit-price" aria-label="Precio unitario">—</span>
      <input class="inp presupuesto-descuento" type="number" min="0" step="0.01" value="${datos?.descuento || 0}" aria-label="Descuento de línea" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-line-subtotal" aria-label="Subtotal de línea">$0</span>
      <button class="btn btn-ghost btn-sm presupuesto-remove-line" type="button" aria-label="Eliminar línea" title="Eliminar línea" onclick="this.closest('.presupuesto-linea').remove();calcularTotalPresupuesto()">✕</button>`;
    contenedor.appendChild(linea);

    const wrap = linea.querySelector(".presupuesto-producto-wrap");
    const cb = crearCombobox({
        inputEl:  wrap.querySelector(".presupuesto-producto-input"),
        hiddenEl: wrap.querySelector(".presupuesto-producto"),
        listEl:   wrap.querySelector(".combobox-list"),
        clearEl:  wrap.querySelector(".combobox-clear"),
        showId:       false,
        showSublabel: false,
        getItems: () => {
              const items = [];
              (_presupuestoProductos || []).forEach(p => {
                  items.push({ id: String(p.id), label: p.nombre, sublabel: "" });
              });
              return items;
          },
        formatDisplay: (id, label) => label,
        onChange: () => calcularTotalPresupuesto()
    });

    if (datos?.producto_id && cb) {
        const productoEncontrado = (_presupuestoProductos || []).find(p => String(p.id) === String(datos.producto_id));
        cb.preselect(String(datos.producto_id), productoEncontrado ? productoEncontrado.nombre : "");
    }
    calcularTotalPresupuesto();
}

function calcularTotalPresupuesto() {
    const tipo = document.getElementById("presupuestoTipo").value;
    const lineas = [...document.querySelectorAll("#presupuestoLineas .presupuesto-linea")];
    const cantidadesPorProducto = new Map();
    lineas.forEach(linea => {
        const productoId = Number(linea.querySelector(".presupuesto-producto").value);
        const cantidad = Math.max(0, Number(linea.querySelector(".presupuesto-cantidad").value || 0));
        if (productoId > 0) {
            cantidadesPorProducto.set(productoId, (cantidadesPorProducto.get(productoId) || 0) + cantidad);
        }
    });
    let subtotal = 0;
    lineas.forEach(linea => {
        const productoId = Number(linea.querySelector(".presupuesto-producto").value);
        const cantidad = Math.max(0, Number(linea.querySelector(".presupuesto-cantidad").value || 0));
        const descuentoLinea = Math.max(0, Number(linea.querySelector(".presupuesto-descuento").value || 0));
        const producto = _presupuestoProductos.find(p => Number(p.id) === productoId);
        const estadoStock = linea.querySelector(".presupuesto-stock-status");
        const precioElement = linea.querySelector(".presupuesto-unit-price");
        const subtotalElement = linea.querySelector(".presupuesto-line-subtotal");
        if (!producto) {
            estadoStock.className = "presupuesto-stock-status is-unselected";
            estadoStock.textContent = "Selecciona producto";
            precioElement.textContent = "—";
            subtotalElement.textContent = "$0";
            return;
        }
        const stock = Math.max(0, Number(producto.stock_actual) || 0);
        const unidad = producto.unidad || "und";
        const cantidadProducto = cantidadesPorProducto.get(productoId) || cantidad;
        if (stock <= 0) {
            estadoStock.className = "presupuesto-stock-status is-empty";
            estadoStock.textContent = `Sin stock (0 ${unidad})`;
        } else if (cantidadProducto > stock) {
            estadoStock.className = "presupuesto-stock-status is-insufficient";
            estadoStock.textContent = `Stock insuficiente (disp: ${stock} ${unidad}; solicitado: ${cantidadProducto})`;
        } else {
            estadoStock.className = "presupuesto-stock-status is-available";
            estadoStock.textContent = `En stock (${stock} ${unidad})`;
        }
        const mayor = tipo === "mayoreo" && cantidadProducto >= Number(producto.cantidad_minima_mayoreo);
        const precio = mayor ? Number(producto.precio_mayoreo) : Number(producto.precio_detal);
        const subtotalLinea = Math.max(0, precio * cantidad - descuentoLinea);
        precioElement.textContent = `$${fmtMoney(precio)}`;
        subtotalElement.textContent = `$${fmtMoney(subtotalLinea)}`;
        subtotal += subtotalLinea;
    });
    const descuento = Math.max(0, Number(document.getElementById("presupuestoDescuento").value || 0));
    document.getElementById("presupuestoSubtotal").textContent = `$${fmtMoney(subtotal)}`;
    document.getElementById("presupuestoDescuentoResumen").textContent = `$${fmtMoney(descuento)}`;
    document.getElementById("presupuestoTotal").textContent = `$${fmtMoney(Math.max(0, subtotal - descuento))}`;
}

async function guardarPresupuesto(event) {
    event.preventDefault();
    const id = document.getElementById("presupuestoId").value;
    const items = [...document.querySelectorAll("#presupuestoLineas .presupuesto-linea")].map(linea => ({
        producto_id: Number(linea.querySelector(".presupuesto-producto").value),
        cantidad: Number(linea.querySelector(".presupuesto-cantidad").value),
        descuento: Number(linea.querySelector(".presupuesto-descuento").value || 0),
    })).filter(item => item.producto_id > 0);
    if (!items.length) {
        toast("Agrega al menos un producto", "error");
        return;
    }
    const body = {
        cliente_id: document.getElementById("presupuestoCliente").value || null,
        tipo_venta: document.getElementById("presupuestoTipo").value,
        vigencia_hasta: document.getElementById("presupuestoVigencia").value || null,
        descuento: Number(document.getElementById("presupuestoDescuento").value || 0),
        notas: document.getElementById("presupuestoNotas").value.trim(),
        items,
    };
    const btn = document.getElementById("presupuestoGuardarBtn");
    btn.disabled = true;
    try {
        const respuesta = await api(id ? "PUT" : "POST", id ? `/presupuestos/${id}` : "/presupuestos", body);
        const presupuestoGuardadoId = Number(id || respuesta.presupuesto_id);
        toast(id ? "Presupuesto actualizado" : "Presupuesto creado", "success");
        cerrarModalPresupuesto();
        await renderPresupuestos();
        if (presupuestoGuardadoId > 0) await abrirCotizacionPresupuestoAdmin(presupuestoGuardadoId);
    } catch (e) {
        toast(e.message, "error");
    } finally {
        btn.disabled = false;
    }
}

async function cambiarEstadoPresupuesto(id, estado) {
    if (estado === "aprobado" && !confirm("¿Aprobar este presupuesto?")) return;
    if (estado === "rechazado" && !confirm("¿Rechazar este presupuesto?")) return;
    try {
        await api("PATCH", `/presupuestos/${id}/estado`, { estado });
        toast(`Presupuesto marcado como ${estado}`, "success");
        await renderPresupuestos();
    } catch (e) {
        toast(e.message, "error");
    }
}

async function abrirDetallePresupuesto(id) {
    try {
        const data = await api("GET", `/presupuestos/${id}`);
        const p = data.presupuesto;
        const items = data.items.map(i =>
            `<div class="ticket-linea"><span class="ticket-desc">${esc(i.nombre_snapshot)} × ${Number(i.cantidad)}<br><small>$${fmt(i.precio_unitario)} c/u</small></span><span class="ticket-monto">$${fmt(i.subtotal)}</span></div>`
        ).join("");
        document.getElementById("modalVentaTitulo").textContent = `Presupuesto ${p.numero}`;
        document.getElementById("modalVentaContenido").innerHTML = `
          <div style="font-size:.78rem;color:var(--muted);margin-bottom:12px;">
            Cliente: ${esc(p.cliente_nombre || "Sin identificar")} · Estado: ${esc(p.estado)} · Vigencia: ${esc(p.vigencia_hasta || "Sin límite")}
          </div>
          ${items || "<p style='color:var(--muted);'>Sin productos</p>"}
          <div class="ticket-total"><span>Descuento</span><span>$${fmt(p.descuento)}</span></div>
          <div class="ticket-total"><span>TOTAL</span><span>$${fmt(p.total)}</span></div>
          ${p.notas ? `<p style="font-size:.78rem;color:var(--muted);margin-top:12px;"><strong>Notas:</strong> ${esc(p.notas)}</p>` : ""}
        `;
        document.getElementById("modalVentaOverlay").classList.remove("hidden");
    } catch (e) {
        toast(e.message, "error");
    }
}

function abrirConvertirPresupuesto(id, total) {
    document.getElementById("presupuestoConvertirId").value = String(id);
    document.getElementById("presupuestoConvertirResumen").textContent = `Total del presupuesto: $${fmt(total)}. Se verificará el inventario antes de generar la venta.`;
    document.getElementById("presupuestoRecibido").value = "";
    document.getElementById("modalConvertirPresupuestoOverlay").classList.remove("hidden");
    document.getElementById("presupuestoMetodo").focus();
}

function cerrarConvertirPresupuesto() {
    document.getElementById("modalConvertirPresupuestoOverlay").classList.add("hidden");
}

async function confirmarConversionPresupuesto() {
    const id = Number(document.getElementById("presupuestoConvertirId").value);
    const metodo = document.getElementById("presupuestoMetodo").value;
    const recibido = Number(document.getElementById("presupuestoRecibido").value || 0);
    try {
        const data = await api("POST", `/presupuestos/${id}/convertir`, {
            metodo_pago: metodo,
            monto_recibido: recibido,
        });
        cerrarConvertirPresupuesto();
        toast(`Presupuesto convertido a venta #${data.venta_id}`, "success");
        await renderPresupuestos();
    } catch (e) {
        toast(e.message, "error");
    }
}

// FUTURO: crearCombobox puede reutilizarse para los selectores de producto en las líneas
// del presupuesto. Cada línea generada en agregarLineaPresupuesto() tendría que:
// 1. Reemplazar el <select class="presupuesto-producto"> por la estructura combobox-wrap
// 2. Generar IDs únicos por línea (ej: "presupuestoProductoInput-0", "presupuestoProductoInput-1")
// 3. Llamar crearCombobox({inputId, hiddenId, listId, clearId, getItems: () => items de _presupuestoProductos})
// Se deja como mejora futura para no romper calcularTotalPresupuesto() que depende de .presupuesto-producto.

