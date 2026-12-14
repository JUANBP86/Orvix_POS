// ═══════════════════════════════════════════════════════════════
// INVENTARIO
// ═══════════════════════════════════════════════════════════════

async function renderInventario(q = "", catFiltro = "", soloActivos = true) {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando inventario…");

    try {
        let url = `/productos?activo=${soloActivos ? 1 : 0}`;
        if (q)        url += `&q=${encodeURIComponent(q)}`;
        if (catFiltro) url += `&categoria=${encodeURIComponent(catFiltro)}`;

        _productos = await api("GET", url);
        const cats = [...new Set(_productos.map(p => p.categoria).filter(Boolean))].sort();
        _actualizarDatalistCategorias(cats);

        main.innerHTML = `
        <div>
          <div class="page-title">📦 Inventario de productos</div>
          <div class="page-subtitle">${_productos.length} producto(s)</div>
        </div>

        <div class="table-wrap">
          <div class="table-toolbar">
            <span class="table-toolbar-title"></span>
            <!-- Búsqueda -->
            <input class="inp" style="width:200px;" placeholder="🔍 Buscar…" id="invBusqueda"
                   value="${esc(q)}" oninput="debounceBusqInv(this.value)">
            <!-- Filtro categoría -->
            <select class="inp" style="width:140px;" id="invCatFiltro"
                    onchange="renderInventario(document.getElementById('invBusqueda').value, this.value, document.getElementById('invSoloActivos').checked)">
              <option value="">Todas las categorías</option>
              ${cats.map(c => `<option value="${esc(c)}" ${c===catFiltro?'selected':''}>${c}</option>`).join("")}
            </select>
            <label style="display:flex;align-items:center;gap:5px;font-size:.78rem;color:var(--muted);cursor:pointer;">
              <input type="checkbox" id="invSoloActivos" ${soloActivos?'checked':''}
                     onchange="renderInventario(document.getElementById('invBusqueda').value,
                               document.getElementById('invCatFiltro').value, this.checked)">
              Solo activos
            </label>
            <button class="btn btn-ghost btn-sm" type="button" onclick="abrirGestionBodegas()">🏬 Bodegas</button>
            <button class="btn btn-ghost btn-sm" type="button" onclick="abrirImportacionProductos()">↑ Importar CSV/XLSX</button>
            <button class="btn btn-success btn-sm" onclick="abrirModalProducto()">+ Nuevo producto</button>
          </div>

          <div style="overflow-x:auto;">
          <table>
            <thead><tr>
              <th>Código</th><th>Nombre</th><th>Categoría</th>
              <th>P. Detal</th><th>P. Mayoreo</th><th>Mín. May.</th>
              <th>Costo (COP)</th><th>Stock</th><th>Estado</th><th>Acciones</th>
            </tr></thead>
            <tbody>
              ${_productos.length ? _productos.map(p => `
              <tr class="${p.stock_actual <= p.stock_minimo && p.activo ? 'low-stock' : ''}">
                <td style="font-family:monospace;font-size:.75rem;color:var(--muted);">${p.codigo_barras}</td>
                <td><strong>${p.nombre}</strong>
                    ${p.referencia ? `<div style="font-size:.65rem;color:var(--muted);">${p.referencia}</div>` : ''}</td>
                <td><span class="badge badge-gray">${p.categoria || '—'}</span></td>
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
              </tr>`).join("") : `<tr><td colspan="10" style="text-align:center;padding:24px;color:var(--muted);">Sin productos</td></tr>`}
            </tbody>
          </table>
          </div>
        </div>`;

        // Debounce para búsqueda
        window._invDebounce = null;
        window.debounceBusqInv = (val) => {
            clearTimeout(window._invDebounce);
            window._invDebounce = setTimeout(() => {
                renderInventario(val,
                    document.getElementById("invCatFiltro")?.value || "",
                    document.getElementById("invSoloActivos")?.checked ?? true);
            }, 350);
        };
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

// ── Modal Producto ────────────────────────────────────────────

function abrirModalProducto(id = null) {
    const overlay = document.getElementById("modalProductoOverlay");
    const titulo  = document.getElementById("modalProductoTitulo");

    // Limpiar
    document.getElementById("formProducto").reset();
    document.getElementById("prodId").value = "";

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
    } else {
        titulo.textContent = "Nuevo producto";
        document.getElementById("prodStock").readOnly = false;
        document.getElementById("prodStockLabel").textContent = "Stock inicial";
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
        resumen.textContent = `${data.total_validas} fila(s) válidas · ${data.total_errores} error(es)`;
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
        resumen.textContent = `${data.insertados} producto(s) importado(s) · ${data.errores.length} omitido(s)`;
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

