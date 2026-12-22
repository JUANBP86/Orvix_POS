// ═══════════════════════════════════════════════════════════════
// INVENTARIO
// ═══════════════════════════════════════════════════════════════

let _bodegas = [];

async function renderInventario(q = "", catFiltro = "", soloActivos = true) {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando inventario…");

    try {
        let url = `/productos?activo=${soloActivos ? 1 : 0}`;
        if (q)        url += `&q=${encodeURIComponent(q)}`;
        if (catFiltro) url += `&categoria=${encodeURIComponent(catFiltro)}`;

        const [productosResult, bodegasResult] = await Promise.allSettled([
            api("GET", url),
            api("GET", "/bodegas-inventario"),
        ]);

        if (productosResult.status === "rejected") {
            throw productosResult.reason;
        }
        _productos = productosResult.value;
        _invSoloActivosCargado = soloActivos;
        _bodegas   = bodegasResult.status === "fulfilled"
            ? (bodegasResult.value.bodegas || [])
            : [];

        const cats = [...new Set(_productos.map(p => p.categoria).filter(Boolean))].sort();
        _actualizarDatalistCategorias(cats);

        main.innerHTML = `
        <div>
          <div class="page-title">📦 Inventario de productos</div>
          <div class="page-subtitle">${_productos.length} producto(s)</div>
        </div>

        <div class="table-wrap">
          <div class="table-toolbar" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem; margin-bottom:0;">
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; flex:1; min-width:0;">
              <input class="inp" style="width:200px;" placeholder="🔍 Buscar…" id="invBusqueda"
                     value="${esc(q)}" oninput="debounceBusqInv(this.value)">
              <select class="inp" style="width:140px;" id="invCatFiltro"
                      onchange="aplicarFiltros()">
                <option value="">Todas las categorías</option>
                ${cats.map(c => `<option value="${esc(c)}" ${c===catFiltro?'selected':''}>${c}</option>`).join("")}
              </select>
              <select class="inp" style="width:160px;" id="invBodegaFiltro"
                      onchange="aplicarFiltros()">
                <option value="">Todas las bodegas</option>
                ${_bodegas.map(b => `<option value="${b.id}">${esc(b.nombre)}</option>`).join("")}
              </select>
              <label style="display:flex;align-items:center;gap:5px;font-size:.78rem;color:var(--muted);cursor:pointer;">
                <input type="checkbox" id="invSoloActivos" ${soloActivos?'checked':''}
                       onchange="aplicarFiltros()">
                Solo activos
              </label>
              <button class="btn btn-ghost btn-sm" type="button" onclick="abrirGestionBodegas()">⚙️ Gestionar bodegas</button>
              <button class="btn btn-ghost btn-sm" type="button" onclick="abrirImportacionProductos()">↑ Importar CSV/XLSX</button>
            </div>
            <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
              <div class="btn-group" role="group" aria-label="Vista">
                <button id="btnVistaTabla" class="btn btn-sm btn-primary" onclick="cambiarVista('tabla')" title="Vista tabla">☰ Tabla</button>
                <button id="btnVistaBodegas" class="btn btn-sm btn-ghost" onclick="cambiarVista('bodegas')" title="Vista por bodegas">🏬 Bodegas</button>
              </div>
              <button class="btn btn-success btn-sm" onclick="abrirModalProducto()">+ Nuevo producto</button>
            </div>
          </div>

          <div id="inventario-tabla-view">
            <div style="overflow-x:auto;">
            <table id="invTabla">
              <thead><tr>
                <th>Código</th><th>Nombre</th><th>Categoría</th>
                <th title="Stock por bodega; en azul la bodega de venta del POS">Stock por bodega</th>
                <th>P. Detal</th><th>P. Mayoreo</th><th>Mín. May.</th>
                <th>Costo (CNY)</th><th>Stock total</th><th>Estado</th><th>Acciones</th>
              </tr></thead>
              <tbody id="invTbody">
                ${_renderFilasProductos(_productos)}
              </tbody>
            </table>
            </div>
          </div>
          <div id="inventario-bodegas-view" class="hidden"></div>
        </div>`;

        // Debounce para búsqueda
        window._invDebounce = null;
        window.debounceBusqInv = (val) => {
            clearTimeout(window._invDebounce);
            window._invDebounce = setTimeout(() => aplicarFiltros(), 350);
        };
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

// ── Helpers de filtrado y renderizado de filas ──────────────────

function _renderFilasProductos(lista) {
    if (!lista.length) {
        return `<tr><td colspan="11" style="text-align:center;padding:24px;color:var(--muted);">Sin productos</td></tr>`;
    }
    return lista.map(p => {
        const bodegas    = p.bodegas || [];
        const conStock   = bodegas.filter(b => b.stock > 0);
        // Desglose por bodega; la principal es de donde descuenta el POS.
        const bodegaLabel = conStock.length === 0
            ? '<span class="badge badge-gray">—</span>'
            : conStock.map(b =>
                `<span class="badge ${b.principal ? 'badge-blue' : 'badge-gray'}" title="${b.principal ? 'Bodega de venta del POS' : 'No disponible para venta en el POS'}">${esc(b.bodega_nombre)}: ${Number(b.stock)}</span>`
              ).join(" ");
        return `
        <tr class="${p.stock_actual <= p.stock_minimo && p.activo ? 'low-stock' : ''}">
          <td style="font-family:monospace;font-size:.75rem;color:var(--muted);">${p.codigo_barras}</td>
          <td><strong>${p.nombre}</strong>
              ${p.referencia ? `<div style="font-size:.65rem;color:var(--muted);">${p.referencia}</div>` : ''}</td>
          <td><span class="badge badge-gray">${p.categoria || '—'}</span></td>
          <td style="white-space:normal;">${bodegaLabel}</td>
          <td style="font-weight:700;color:var(--success);">$${fmt(p.precio_detal)}</td>
          <td style="color:var(--warning);">$${fmt(p.precio_mayoreo)}</td>
          <td style="color:var(--muted);">×${p.cantidad_minima_mayoreo}</td>
          <td style="color:var(--muted);">$${fmt(p.costo)}</td>
          <td>
            <span class="badge ${p.stock_actual === 0 ? 'badge-red' : p.stock_actual <= p.stock_minimo ? 'badge-yellow' : 'badge-green'}">
              ${p.stock_actual} ${p.unidad}
            </span>
          </td>
          <td><span class="badge ${p.activo ? 'badge-green' : 'badge-red'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
          <td>
            <div class="td-actions">
              <button class="btn btn-ghost btn-sm" onclick="abrirModalProducto(${p.id})" title="Editar">✏️</button>
              <button class="btn btn-ghost btn-sm" onclick="confirmarAccion(
                '${p.activo ? 'Desactivar' : 'Reactivar'} producto',
                '¿${p.activo ? 'Desactivar' : 'Reactivar'} <strong>${esc(p.nombre)}</strong>?',
                () => toggleProducto(${p.id}, ${p.activo})
              )" title="${p.activo ? 'Desactivar' : 'Reactivar'}">
                ${p.activo ? '🗑️' : '♻️'}
              </button>
            </div>
          </td>
        </tr>`;
    }).join("");
}

// Tracks the value of "Solo activos" that was used when _productos was last loaded.
let _invSoloActivosCargado = true;

function aplicarFiltros() {
    const q        = document.getElementById("invBusqueda")?.value || "";
    const cat      = document.getElementById("invCatFiltro")?.value || "";
    const activos  = document.getElementById("invSoloActivos")?.checked ?? true;
    const bodegaId = document.getElementById("invBodegaFiltro")?.value || "";

    // If the activos toggle changed since the last load, re-fetch with the new flag.
    if (activos !== _invSoloActivosCargado) {
        _invSoloActivosCargado = activos;
        renderInventario(q, cat, activos);
        return;
    }

    let lista = _productos;
    if (q) {
        const qLow = q.toLowerCase();
        lista = lista.filter(p =>
            p.nombre.toLowerCase().includes(qLow) ||
            (p.referencia || "").toLowerCase().includes(qLow) ||
            p.codigo_barras.includes(q)
        );
    }
    if (cat)      lista = lista.filter(p => p.categoria === cat);
    if (bodegaId) {
        const bid = Number(bodegaId);
        lista = lista.filter(p =>
            (p.bodegas || []).some(b => b.bodega_id === bid && b.stock > 0)
        );
    }

    const tbody = document.getElementById("invTbody");
    if (tbody) tbody.innerHTML = _renderFilasProductos(lista);
}

// ── Vista alternancia ────────────────────────────────────────────

function cambiarVista(vista) {
    const tablaBtn    = document.getElementById("btnVistaTabla");
    const bodegasBtn  = document.getElementById("btnVistaBodegas");
    const tablaView   = document.getElementById("inventario-tabla-view");
    const bodegasView = document.getElementById("inventario-bodegas-view");
    if (!tablaView || !bodegasView) return;
    if (vista === "bodegas") {
        tablaView.classList.add("hidden");
        bodegasView.classList.remove("hidden");
        if (tablaBtn)   tablaBtn.classList.replace("btn-primary", "btn-ghost");
        if (bodegasBtn) bodegasBtn.classList.replace("btn-ghost", "btn-primary");
        renderVistaBodegas();
    } else {
        bodegasView.classList.add("hidden");
        tablaView.classList.remove("hidden");
        if (bodegasBtn) bodegasBtn.classList.replace("btn-primary", "btn-ghost");
        if (tablaBtn)   tablaBtn.classList.replace("btn-ghost", "btn-primary");
    }
}

// ── Vista por bodegas (cards) ────────────────────────────────────

function renderVistaBodegas() {
    const contenedor = document.getElementById("inventario-bodegas-view");
    if (!contenedor) return;
    if (!_bodegas || !_bodegas.length) {
        contenedor.innerHTML = `<p style="color:var(--muted);padding:20px;">No hay bodegas activas.</p>`;
        return;
    }
    const formatCOP = (val) => new Intl.NumberFormat('es-CO', {style:'currency', currency:'COP', maximumFractionDigits:0}).format(val || 0);
    contenedor.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:1.25rem; margin-top:1.25rem;">
        ${_bodegas.map(b => `
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; padding:1.25rem; box-shadow:0 1px 3px rgba(0,0,0,0.05); display:flex; flex-direction:column; justify-content:space-between;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:0.5rem;">
              <div>
                <div style="font-weight:600; font-size:1rem; color:#1e293b;">${esc(b.nombre)}</div>
                <div style="font-size:0.75rem; color:#94a3b8; margin-top:2px;">${esc(b.codigo)}</div>
              </div>
              ${b.principal ? '<span style="background:#eff6ff; color:#3b82f6; font-size:0.7rem; font-weight:600; padding:2px 8px; border-radius:20px;">Principal</span>' : ''}
            </div>
            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:0.5rem; margin:1rem 0; padding:0.75rem; background:#f8fafc; border-radius:8px;">
              <div style="text-align:center;">
                <div style="font-size:1.25rem; font-weight:700; color:#1e293b;">${b.total_referencias}</div>
                <div style="font-size:0.7rem; color:#64748b; margin-top:2px;">Referencias</div>
              </div>
              <div style="text-align:center;">
                <div style="font-size:1.25rem; font-weight:700; color:#1e293b;">${b.total_unidades}</div>
                <div style="font-size:0.7rem; color:#64748b; margin-top:2px;">Stock total</div>
              </div>
              <div style="text-align:center;">
                <div style="font-size:1rem; font-weight:700; color:#1e293b;">${formatCOP(b.valor_inventario)}</div>
                <div style="font-size:0.7rem; color:#64748b; margin-top:2px;">Valorizado</div>
              </div>
            </div>
            <button onclick="filtrarPorBodega(${b.id})" style="width:100%; border:1px solid #cbd5e1; background:#fff; border-radius:6px; padding:0.5rem 1rem; font-weight:500; color:#475569; cursor:pointer; transition:background 0.15s;" onmouseover="this.style.background='#f1f5f9'" onmouseout="this.style.background='#fff'">
              Ver detalle &rarr;
            </button>
          </div>`).join("")}
      </div>`;
}

function filtrarPorBodega(bodegaId) {
    cambiarVista("tabla");
    const sel = document.getElementById("invBodegaFiltro");
    if (sel) {
        sel.value = String(bodegaId);
        aplicarFiltros();
    }
}

// ── Modal Producto ────────────────────────────────────────────

function abrirModalProducto(id = null) {
    const overlay = document.getElementById("modalProductoOverlay");
    const titulo  = document.getElementById("modalProductoTitulo");

    // Limpiar
    document.getElementById("formProducto").reset();
    document.getElementById("prodId").value = "";

    const bodegaGrupo = document.getElementById("prodBodegaGrupo");

    if (id) {
        const prod = _productos.find(p => p.id === id);
        if (!prod) return;
        titulo.textContent = "Editar producto";
        document.getElementById("prodId").value           = prod.id;
        document.getElementById("prodCodigo").value       = prod.codigo_barras;
        document.getElementById("prodReferencia").value   = prod.referencia   || "";
        document.getElementById("prodNombre").value       = prod.nombre;
        document.getElementById("prodCategoria").value    = prod.categoria    || "";
        document.getElementById("prodUnidad").value       = prod.unidad       || "und";
        document.getElementById("prodPrecioDetal").value  = prod.precio_detal;
        document.getElementById("prodPrecioMayoreo").value = prod.precio_mayoreo;
        document.getElementById("prodCantMinMay").value   = prod.cantidad_minima_mayoreo;
        document.getElementById("prodCosto").value        = prod.costo;
        document.getElementById("prodStock").value        = prod.stock_actual;
        document.getElementById("prodStock").readOnly     = true;
        document.getElementById("prodStockLabel").textContent = "Stock actual (solo movimientos)";
        document.getElementById("prodStockMin").value     = prod.stock_minimo;
        document.getElementById("prodDescripcion").value  = prod.descripcion  || "";
        if (bodegaGrupo) bodegaGrupo.classList.add("hidden");
    } else {
        titulo.textContent = "Nuevo producto";
        document.getElementById("prodStock").readOnly = false;
        document.getElementById("prodStockLabel").textContent = "Stock inicial";
        // Populate bodega select for new products
        if (bodegaGrupo) {
            bodegaGrupo.classList.remove("hidden");
            document.getElementById("prodBodega").innerHTML =
                _bodegas.map(b =>
                    `<option value="${b.id}" ${b.principal ? "selected" : ""}>${esc(b.nombre)}</option>`
                ).join("");
        }
    }
    overlay.classList.remove("hidden");
    document.getElementById("prodCodigo").focus();
}

function cerrarModalProducto() {
    document.getElementById("modalProductoOverlay").classList.add("hidden");
}

async function guardarProducto(e) {
    e.preventDefault();
    const id  = document.getElementById("prodId").value;
    const btn = document.getElementById("btnGuardarProducto");
    btn.disabled = true; btn.textContent = "Guardando…";

    const payload = {
        codigo_barras:           document.getElementById("prodCodigo").value.trim(),
        referencia:              document.getElementById("prodReferencia").value.trim() || null,
        nombre:                  document.getElementById("prodNombre").value.trim(),
        categoria:               document.getElementById("prodCategoria").value.trim() || null,
        unidad:                  document.getElementById("prodUnidad").value.trim() || "und",
        precio_detal:            parseFloat(document.getElementById("prodPrecioDetal").value),
        precio_mayoreo:          parseFloat(document.getElementById("prodPrecioMayoreo").value || document.getElementById("prodPrecioDetal").value),
        cantidad_minima_mayoreo: parseInt(document.getElementById("prodCantMinMay").value) || 6,
        costo:                   parseFloat(document.getElementById("prodCosto").value || 0),
        stock_minimo:            parseInt(document.getElementById("prodStockMin").value) || 2,
        descripcion:             document.getElementById("prodDescripcion").value.trim() || null,
    };

    try {
        if (id) {
            await api("PUT", `/productos/${id}`, payload);
            toast("Producto actualizado", "success");
        } else {
            payload.stock_actual = parseInt(document.getElementById("prodStock").value) || 0;
            const bodegaVal = document.getElementById("prodBodega")?.value;
            if (bodegaVal) payload.bodega_id = parseInt(bodegaVal);
            await api("POST", "/productos", payload);
            toast("Producto creado", "success");
        }
        cerrarModalProducto();
        renderInventario();
    } catch (er) {
        toast(er.message, "error");
    } finally {
        btn.disabled = false; btn.textContent = "Guardar";
    }
}

async function abrirGestionBodegas() {
    document.getElementById("modalBodegasOverlay").classList.remove("hidden");
    await cargarBodegasAdmin();
}

function cerrarGestionBodegas() {
    document.getElementById("modalBodegasOverlay").classList.add("hidden");
}

async function cargarBodegasAdmin() {
    try {
        const data = await api("GET", "/bodegas");
        document.getElementById("bodegasResumen").innerHTML = data.bodegas.map(b => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--border);border-radius:8px;padding:9px;">
            <div><strong>${esc(b.nombre)}</strong><br><span style="font-size:.72rem;color:var(--muted);">${esc(b.codigo)} · ${b.principal ? "Bodega principal" : "Bodega"} · ${b.activa ? "Activa" : "Inactiva"}</span></div>
            <span class="badge ${b.unidades > 0 ? "badge-green" : "badge-gray"}">${b.unidades} unidades</span>
          </div>`).join("") || `<p style="color:var(--muted);">No hay bodegas</p>`;
        const opcionesBodegas = data.bodegas.map(b =>
            `<option value="${Number(b.id)}">${esc(b.nombre)}${b.principal ? " · Principal" : ""}</option>`
        ).join("");
        document.getElementById("movInventarioOrigen").innerHTML = opcionesBodegas;
        document.getElementById("movInventarioDestino").innerHTML = opcionesBodegas;
        const productos = await api("GET", "/productos?activo=1");
        document.getElementById("movInventarioProducto").innerHTML = productos.map(p =>
            `<option value="${Number(p.id)}">${esc(p.nombre)} · ${esc(p.codigo_barras)}</option>`
        ).join("");
        ajustarCamposMovimientoInventario();
    } catch (e) {
        toast(e.message, "error");
    }
}

function ajustarCamposMovimientoInventario() {
    const tipo = document.getElementById("movInventarioTipo").value;
    document.getElementById("movOrigenGrupo").classList.toggle("hidden", tipo === "entrada" || tipo === "ajuste");
    document.getElementById("movDestinoGrupo").classList.toggle("hidden", tipo === "salida");
    document.getElementById("movInventarioCantidad").min = tipo === "ajuste" ? "0" : "1";
}

async function registrarMovimientoInventarioAdmin() {
    const tipo = document.getElementById("movInventarioTipo").value;
    const producto_id = Number(document.getElementById("movInventarioProducto").value);
    const origen = document.getElementById("movInventarioOrigen").value;
    const destino = document.getElementById("movInventarioDestino").value;
    const cantidad = Number(document.getElementById("movInventarioCantidad").value);
    if (!producto_id || !Number.isFinite(cantidad) || cantidad < 0 || (tipo !== "ajuste" && cantidad === 0)) {
        toast("Selecciona producto y cantidad válida", "error");
        return;
    }
    const body = { tipo, producto_id, cantidad };
    if (tipo !== "entrada") body.bodega_origen_id = Number(origen);
    if (tipo !== "salida") body.bodega_destino_id = Number(destino);
    try {
        await api("POST", "/inventario/movimientos", body);
        toast("Movimiento registrado", "success");
        await cargarBodegasAdmin();
        await renderInventario();
    } catch (e) {
        toast(e.message, "error");
    }
}

async function crearBodegaAdmin() {
    const codigo = document.getElementById("bodegaCodigo").value.trim();
    const nombre = document.getElementById("bodegaNombre").value.trim();
    const principal = document.getElementById("bodegaPrincipal").value === "true";
    if (!codigo || !nombre) {
        toast("Código y nombre son obligatorios", "error");
        return;
    }
    try {
        await api("POST", "/bodegas", { codigo, nombre, principal });
        toast("Bodega creada", "success");
        document.getElementById("bodegaCodigo").value = "";
        document.getElementById("bodegaNombre").value = "";
        document.getElementById("bodegaPrincipal").value = "false";
        await cargarBodegasAdmin();
    } catch (e) {
        toast(e.message, "error");
    }
}

function abrirImportacionProductos() {
    document.getElementById("productosArchivoImportar").value = "";
    document.getElementById("productosImportacionResumen").textContent = "";
    document.getElementById("productosImportacionErrores").innerHTML = "";
    document.getElementById("btnConfirmarImportacionProductos").disabled = true;
    const selectBodega = document.getElementById("productosBodegaImportar");
    if (selectBodega) {
        selectBodega.innerHTML = _bodegas.map(b =>
            `<option value="${Number(b.id)}" ${b.principal ? "selected" : ""}>${esc(b.nombre)}${b.principal ? " · Principal (venta POS)" : ""}</option>`
        ).join("") || `<option value="">Principal</option>`;
    }
    document.getElementById("modalImportarProductosOverlay").classList.remove("hidden");
}

function cerrarImportacionProductos() {
    document.getElementById("modalImportarProductosOverlay").classList.add("hidden");
}

async function previsualizarImportacionProductos() {
    const archivo = document.getElementById("productosArchivoImportar").files[0];
    if (!archivo) {
        toast("Selecciona un archivo CSV o XLSX", "error");
        return;
    }
    const form = new FormData();
    form.append("archivo", archivo);
    const bodegaImportar = document.getElementById("productosBodegaImportar")?.value;
    if (bodegaImportar) form.append("bodega_id", bodegaImportar);
    const resumen = document.getElementById("productosImportacionResumen");
    const errores = document.getElementById("productosImportacionErrores");
    resumen.textContent = "Validando archivo…";
    errores.innerHTML = "";
    try {
        const r = await fetch(`${API}/productos/importar/previsualizar`, {
            method: "POST",
            headers: { Authorization: `Bearer ${_token}` },
            body: form,
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo validar el archivo");
        const destino = data.bodega
            ? ` · el stock se registrará en ${data.bodega.nombre}${data.bodega.principal ? " (bodega de venta del POS)" : " (no disponible para venta en el POS hasta trasladarlo a la Principal)"}`
            : "";
        resumen.textContent = `${data.total_validas} fila(s) válidas · ${data.total_errores} error(es)${destino}`;
        errores.innerHTML = data.errores.length
            ? `<div style="display:grid;gap:5px;">${data.errores.map(e =>
                `<div style="padding:6px;border:1px solid #fecaca;border-radius:6px;color:#b91c1c;">${esc(e.error)}</div>`
            ).join("")}</div>`
            : `<div style="padding:6px;border:1px solid rgba(21,128,61,.25);border-radius:6px;color:#166534;">No se encontraron errores.</div>`;
        document.getElementById("btnConfirmarImportacionProductos").disabled = data.total_validas === 0;
    } catch (e) {
        resumen.textContent = e.message;
        document.getElementById("btnConfirmarImportacionProductos").disabled = true;
    }
}

async function confirmarImportacionProductos() {
    const archivo = document.getElementById("productosArchivoImportar").files[0];
    if (!archivo) return;
    const form = new FormData();
    form.append("archivo", archivo);
    const bodegaImportar = document.getElementById("productosBodegaImportar")?.value;
    if (bodegaImportar) form.append("bodega_id", bodegaImportar);
    const resumen = document.getElementById("productosImportacionResumen");
    const btn = document.getElementById("btnConfirmarImportacionProductos");
    btn.disabled = true;
    resumen.textContent = "Importando productos…";
    try {
        const r = await fetch(`${API}/productos/importar`, {
            method: "POST",
            headers: { Authorization: `Bearer ${_token}` },
            body: form,
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo importar");
        const importados   = data.importados  ?? data.insertados ?? 0;
        const actualizados = data.actualizados ?? 0;
        resumen.textContent = `${importados} producto(s) nuevos · ${actualizados} actualizado(s) · ${data.errores.length} omitido(s)` +
            (data.bodega ? ` · stock registrado en ${data.bodega.nombre}` : "");
        document.getElementById("productosImportacionErrores").innerHTML = data.errores.length
            ? data.errores.map(e =>
                `<div style="margin-top:5px;padding:6px;border:1px solid #fecaca;border-radius:6px;color:#b91c1c;">${esc(e.error)}</div>`
            ).join("")
            : "";
        toast(data.message, "success");
        await renderInventario();
    } catch (e) {
        resumen.textContent = e.message;
        toast(e.message, "error");
    }
}

function descargarPlantillaProductos() {
    const cabeceras = "codigo_barras,nombre,referencia,categoria,descripcion,precio_detal,precio_mayoreo,cantidad_minima_mayoreo,costo,stock_inicial,stock_minimo,unidad\n";
    const ejemplo = "7700009000010,Camiseta ejemplo,CAM-EJE-001,Camisetas,Producto de prueba,25000,18000,6,12000,20,2,und\n";
    const blob = new Blob([cabeceras + ejemplo], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = "plantilla_productos.csv";
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function toggleProducto(id, activo) {
    try {
        if (activo) {
            await api("DELETE", `/productos/${id}`);
            toast("Producto desactivado", "warning");
        } else {
            await api("PUT", `/productos/${id}`, { activo: true });
            toast("Producto reactivado", "success");
        }
        renderInventario();
    } catch (e) {
        toast(e.message, "error");
    }
}

