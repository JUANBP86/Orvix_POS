// ═══════════════════════════════════════════════════════════════
// admin.js — Backoffice Velo POS
// ═══════════════════════════════════════════════════════════════

const API = window.location.origin + "/api/pos";

// ── Estado ───────────────────────────────────────────────────
let _token   = localStorage.getItem("admin_token") || null;
let _usuario = JSON.parse(localStorage.getItem("admin_usuario") || "null");
let _paginaActual = "dashboard";
let _productos = [];   // cache inventario
let _ventas    = [];   // cache ventas
let _usuarios  = [];   // cache usuarios
let _clientes  = [];
let _carteraCuentas = [];
let _carteraCuentaEditar = null;
let _carteraCuentaSeguimiento = null;
let _carteraVistaActual = "resumen";
let _carteraModalOrigen = null;
let _carteraDrawerCuentaId = null;
let _carteraDrawerTrigger = null;
let _carteraAbonoCuentaId = null;
let _carteraAbonoSaldo = null;
let _carteraAbonoTrigger = null;

// ── Init ─────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
    if (_token && _usuario?.rol === "admin") {
        mostrarAdmin();
    }
});

// ═══════════════════════════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════════════════════════

async function doLogin() {
    const usr = document.getElementById("loginUsuario").value.trim();
    const pin = document.getElementById("loginPin").value.trim();
    const err = document.getElementById("loginError");
    err.textContent = "";

    if (!usr || !pin) { err.textContent = "Usuario y PIN requeridos"; return; }

    const btn = document.getElementById("btnLogin");
    btn.disabled = true; btn.textContent = "Verificando…";

    try {
        const r    = await fetch(`${API}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ usuario: usr, pin }),
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Credenciales incorrectas");
        if (data.usuario.rol !== "admin") throw new Error("Se requiere rol Administrador");

        _token   = data.token;
        _usuario = data.usuario;
        localStorage.setItem("admin_token",   _token);
        localStorage.setItem("admin_usuario", JSON.stringify(_usuario));
        mostrarAdmin();
    } catch (e) {
        err.textContent = e.message;
        document.getElementById("loginPin").value = "";
    } finally {
        btn.disabled = false; btn.textContent = "Ingresar al backoffice";
    }
}

async function doLogout(forzar = false) {
    if (!forzar && !confirm("¿Cerrar sesión?")) return;
    const tokenParaRevocar = _token;
    _token = null; _usuario = null;
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_usuario");
    localStorage.removeItem("pos_token");
    localStorage.removeItem("pos_usuario");
    document.getElementById("adminScreen").classList.add("hidden");
    document.getElementById("loginScreen").style.display = "flex";
    if (!tokenParaRevocar) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const response = await fetch(`${API}/logout`, {
            method: "POST",
            headers: { Authorization: `Bearer ${tokenParaRevocar}` },
            signal: controller.signal,
        });
        if (!response.ok && response.status !== 401) {
            toast("Sesión cerrada en este navegador, pero no se pudo revocar en el servidor.", "warning");
        }
    } catch {
        toast("Sesión cerrada en este navegador, pero no se pudo revocar en el servidor.", "warning");
    } finally {
        clearTimeout(timeout);
    }
}

function mostrarAdmin() {
    document.getElementById("loginScreen").style.display  = "none";
    document.getElementById("adminScreen").classList.remove("hidden");
    document.getElementById("userNombre").textContent = _usuario.nombre;
    showPage("dashboard");
}

// ═══════════════════════════════════════════════════════════════
// NAVEGACIÓN
// ═══════════════════════════════════════════════════════════════

function showPage(page) {
    _paginaActual = page;
    document.querySelectorAll(".nav-item").forEach(b => b.classList.remove("active"));
    const navEl = document.getElementById(`nav-${page}`);
    if (navEl) navEl.classList.add("active");

    const pages = {
        dashboard:  renderDashboard,
        inventario: renderInventario,
        ventas:     renderVentas,
        presupuestos: renderPresupuestos,
        reportes:   renderReportes,
        cartera:    renderCartera,
        clientes:   renderClientes,
        usuarios:   renderUsuarios,
        cierres:    renderCierres,
    };
    (pages[page] || (() => {}))();
}

// ═══════════════════════════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════════════════════════

async function renderDashboard() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando dashboard…");

    try {
        const [resumenR, prodR, resumenProductosR] = await Promise.all([
            api("GET", "/ventas/hoy"),
            api("GET", "/productos?activo=1"),
            api("GET", "/productos/resumen"),
        ]);
        const { resumen, ultimas, top_productos } = resumenR;
        const prods = prodR;
        const bajoStock = prods.filter(p => p.stock_actual <= p.stock_minimo);
        const categoriasDashboard = resumenProductosR.categorias || [];

        // Calcular margen estimado del día desde top productos
        main.innerHTML = `
        <div>
          <div class="page-title">📊 Dashboard</div>
          <div class="page-subtitle">Resumen del día — ${fechaHoy()}</div>
        </div>

        <!-- KPIs -->
        <div class="kpi-grid">
          <div class="kpi-card accent">
            <div class="kpi-icon">💰</div>
            <div class="kpi-val">$${fmt(resumen.total_general)}</div>
            <div class="kpi-lbl">Recaudado hoy</div>
          </div>
          <div class="kpi-card green">
            <div class="kpi-icon">🛍️</div>
            <div class="kpi-val">${resumen.total_ventas}</div>
            <div class="kpi-lbl">Ventas realizadas</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-icon">👗</div>
            <div class="kpi-val">$${fmt(resumen.total_detal)}</div>
            <div class="kpi-lbl">Ventas al detal</div>
          </div>
          <div class="kpi-card yellow">
            <div class="kpi-icon">📦</div>
            <div class="kpi-val">$${fmt(resumen.total_mayoreo)}</div>
            <div class="kpi-lbl">Ventas mayoreo</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-icon">💵</div>
            <div class="kpi-val">$${fmt(resumen.efectivo)}</div>
            <div class="kpi-lbl">Efectivo</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-icon">💳</div>
            <div class="kpi-val">$${fmt(resumen.tarjeta)}</div>
            <div class="kpi-lbl">Tarjeta</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-icon">📱</div>
            <div class="kpi-val">$${fmt(resumen.transferencia)}</div>
            <div class="kpi-lbl">Transferencia</div>
          </div>
          <div class="kpi-card ${bajoStock.length > 0 ? 'yellow' : ''}">
            <div class="kpi-icon">${bajoStock.length > 0 ? '⚠️' : '✅'}</div>
            <div class="kpi-val">${bajoStock.length}</div>
            <div class="kpi-lbl">Bajo stock</div>
          </div>
          <div class="kpi-card accent">
            <div class="kpi-icon">📦</div>
            <div class="kpi-val">${resumenProductosR.resumen.total}</div>
            <div class="kpi-lbl">Total productos</div>
          </div>
        </div>

        <div class="chart-wrap" style="margin-bottom:14px;">
          <div class="chart-title">📦 Productos por categoría · Total general</div>
          ${categoriasDashboard.length ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
            ${categoriasDashboard.map(c => {
              const cantidad = Number(c.total);
              const maximo = Math.max(1, ...categoriasDashboard.map(x => Number(x.total)));
              return `
              <div style="border:1px solid var(--border);border-radius:8px;padding:9px;">
                <div style="display:flex;justify-content:space-between;gap:8px;font-size:.76rem;">
                  <strong>${esc(c.categoria)}</strong><span>${cantidad}</span>
                </div>
                <div style="height:5px;background:var(--border);border-radius:3px;margin-top:7px;">
                  <div style="width:${Math.round(cantidad/maximo*100)}%;height:100%;border-radius:3px;background:var(--accent);"></div>
                </div>
              </div>`;
            }).join("")}
          </div>` : emptyState("Sin categorías")}
        </div>

        <!-- Fila: Top productos + Últimas ventas -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">

          <!-- Top productos -->
          <div class="chart-wrap">
            <div class="chart-title">🏆 Top productos hoy</div>
            ${top_productos.length ? `
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${top_productos.map((p, i) => `
              <div style="display:flex;align-items:center;gap:8px;font-size:.8rem;">
                <span style="color:var(--muted);min-width:16px;font-weight:700;">${i+1}</span>
                <div style="flex:1;min-width:0">
                  <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p.nombre}</div>
                  <div style="position:relative;height:5px;background:var(--border);border-radius:3px;margin-top:3px;">
                    <div style="position:absolute;left:0;top:0;height:100%;border-radius:3px;
                         background:var(--accent);width:${Math.round((p.unidades/top_productos[0].unidades)*100)}%"></div>
                  </div>
                </div>
                <span style="font-weight:700;white-space:nowrap;">${p.unidades} uds</span>
                <span style="color:var(--success);white-space:nowrap;">$${fmt(p.total)}</span>
              </div>`).join("")}
            </div>` : emptyState("Sin ventas hoy")}
          </div>

          <!-- Últimas ventas -->
          <div class="chart-wrap" style="overflow-y:auto;max-height:280px;">
            <div class="chart-title">🕐 Últimas ventas</div>
            ${ultimas.length ? `
            <table style="width:100%;border-collapse:collapse;font-size:.78rem;">
              <thead>
                <tr>
                  <th style="text-align:left;color:var(--muted);padding:4px 0;font-size:.65rem;text-transform:uppercase;">#</th>
                  <th style="text-align:left;color:var(--muted);padding:4px 6px;font-size:.65rem;text-transform:uppercase;">Hora</th>
                  <th style="text-align:left;color:var(--muted);padding:4px 6px;font-size:.65rem;text-transform:uppercase;">Tipo</th>
                  <th style="text-align:right;color:var(--muted);padding:4px 0;font-size:.65rem;text-transform:uppercase;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${ultimas.map(v => `
                <tr style="border-bottom:1px solid var(--border);cursor:pointer;" onclick="verDetalleVenta(${v.id})">
                  <td style="padding:5px 0;color:var(--muted);">#${v.id}</td>
                  <td style="padding:5px 6px;">${v.hora}</td>
                  <td style="padding:5px 6px;">
                    <span class="badge ${v.tipo_venta==='mayoreo' ? 'badge-yellow' : 'badge-blue'}">${v.tipo_venta}</span>
                    ${v.tipo_pago === 'credito' ? '<span class="badge badge-yellow">crédito</span>' : ''}
                  </td>
                  <td style="padding:5px 0;text-align:right;font-weight:700;color:var(--success);">$${fmt(v.total)}</td>
                </tr>`).join("")}
              </tbody>
            </table>` : emptyState("Sin ventas hoy")}
          </div>
        </div>

        <!-- Alerta bajo stock -->
        ${bajoStock.length > 0 ? `
        <div class="table-wrap">
          <div class="table-toolbar">
            <span class="table-toolbar-title">⚠️ Productos con bajo stock</span>
            <button class="btn btn-ghost btn-sm" onclick="showPage('inventario')">Ver inventario →</button>
          </div>
          <table>
            <thead><tr>
              <th>Producto</th><th>Categoría</th>
              <th>Stock actual</th><th>Mínimo</th>
            </tr></thead>
            <tbody>
              ${bajoStock.map(p => `
              <tr class="low-stock">
                <td><strong>${p.nombre}</strong></td>
                <td><span class="badge badge-gray">${p.categoria || '—'}</span></td>
                <td><span class="badge ${p.stock_actual === 0 ? 'badge-red' : 'badge-yellow'}">${p.stock_actual} ${p.unidad}</span></td>
                <td style="color:var(--muted);">${p.stock_minimo}</td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>` : ""}
        `;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

// ═══════════════════════════════════════════════════════════════
// REPORTES
// ═══════════════════════════════════════════════════════════════

async function renderReportes(desde, hasta) {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando reportes…");

    if (!desde) desde = isoHoy();
    if (!hasta) hasta = isoHoy();

    try {
        const data = await api("GET", `/reportes?desde=${desde}&hasta=${hasta}`);
        const r = data.resumen;
        const tendenciaMax = Math.max(...data.tendencia.map(d => Number(d.total)), 1);
        const utilidadLabel = data.utilidad == null ? "Pendiente" : `$${fmt(data.utilidad)}`;
        const margenLabel = data.margen == null ? "Pendiente" : `${fmtMoney(data.margen)}%`;

        main.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div class="page-title">📈 Reportes</div>
            <div class="page-subtitle">Análisis comercial del ${desde} al ${hasta}</div>
          </div>
          <div class="print-hide" style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-success btn-sm" onclick="exportarReporteExcel('${desde}','${hasta}')">📊 Exportar Excel</button>
            <button class="btn btn-primary btn-sm" onclick="imprimirReporte()">🖨️ Imprimir / PDF</button>
          </div>
        </div>

        <div class="print-hide" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;font-size:.8rem;">
            <label style="color:var(--muted);">Desde</label>
            <input class="inp" style="width:150px;" type="date" id="reporteDesde" value="${desde}"
                   onchange="renderReportes(this.value,document.getElementById('reporteHasta').value)">
          </div>
          <div style="display:flex;align-items:center;gap:6px;font-size:.8rem;">
            <label style="color:var(--muted);">Hasta</label>
            <input class="inp" style="width:150px;" type="date" id="reporteHasta" value="${hasta}"
                   onchange="renderReportes(document.getElementById('reporteDesde').value,this.value)">
          </div>
          <button class="btn btn-ghost btn-sm" onclick="renderReportes('${isoHoy()}','${isoHoy()}')">Hoy</button>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card accent"><div class="kpi-val">$${fmt(r.ventas_netas)}</div><div class="kpi-lbl">Ventas netas</div></div>
          <div class="kpi-card green"><div class="kpi-val">${r.transacciones}</div><div class="kpi-lbl">Transacciones</div></div>
          <div class="kpi-card"><div class="kpi-val">$${fmt(data.ticket_promedio)}</div><div class="kpi-lbl">Ticket promedio</div></div>
          <div class="kpi-card"><div class="kpi-val">${data.unidades}</div><div class="kpi-lbl">Unidades vendidas</div></div>
          <div class="kpi-card yellow"><div class="kpi-val">$${fmt(r.descuentos)}</div><div class="kpi-lbl">Descuentos</div></div>
          <div class="kpi-card green"><div class="kpi-val">${utilidadLabel}</div><div class="kpi-lbl">Utilidad FIFO</div></div>
          <div class="kpi-card"><div class="kpi-val">${margenLabel}</div><div class="kpi-lbl">Margen FIFO</div></div>
          <div class="kpi-card"><div class="kpi-val">$${fmt(r.credito)}</div><div class="kpi-lbl">Ventas a crédito</div></div>
        </div>
        ${data.lineas_sin_costo ? `<p role="status" style="color:var(--warning);font-size:.78rem;">
          ${data.lineas_sin_costo} línea(s) de venta no tienen costo FIFO registrado. La utilidad se muestra como pendiente y las ventas históricas no se recalculan.
        </p>` : ""}

        <div style="display:grid;grid-template-columns:minmax(0,1.5fr) minmax(260px,.8fr);gap:14px;">
          <div class="chart-wrap">
            <div class="chart-title">📅 Tendencia de ventas</div>
            ${data.tendencia.length ? `
              <div class="bar-chart" style="height:150px;">
                ${data.tendencia.map(d => `
                  <div class="bar-item" title="${d.fecha}: $${fmt(d.total)}">
                    <div style="font-size:.58rem;color:var(--muted);">$${fmt(d.total)}</div>
                    <div class="bar-fill" style="height:${Math.max(4, Number(d.total)/tendenciaMax*110)}px;"></div>
                    <div class="bar-lbl">${d.fecha.slice(5)}</div>
                  </div>`).join("")}
              </div>` : emptyState("Sin ventas en el período")}
          </div>
          <div class="chart-wrap">
            <div class="chart-title">💳 Métodos de pago</div>
            ${[
              ["Efectivo", r.efectivo],
              ["Tarjeta", r.tarjeta],
              ["Transferencia", r.transferencia],
              ["Mixto", r.mixto],
            ].map(([nombre, valor]) => `
              <div style="display:flex;justify-content:space-between;font-size:.8rem;padding:7px 0;border-bottom:1px solid var(--border);">
                <span>${nombre}</span><strong>$${fmt(valor)}</strong>
              </div>`).join("")}
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
          ${tablaReporte("Por cajero", ["Cajero","Ventas","Unidades","Total"], data.cajeros.map(c =>
            [esc(c.cajero), c.transacciones, c.unidades, `$${fmt(c.total)}`
          ]))}
          ${tablaReporte("Por categoría", ["Categoría","Ventas","Unidades","Total","Utilidad"], data.categorias.map(c =>
            [esc(c.categoria), c.ventas, c.unidades, `$${fmt(c.total)}`, c.utilidad == null ? "Pendiente" : `$${fmt(c.utilidad)}`
          ]))}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
          ${tablaReporte("🏆 Más vendidos", ["Producto","Referencia","Unidades","Total","Utilidad"], data.mas_vendidos.map(p =>
            [esc(p.nombre), esc(p.referencia || "—"), p.unidades, `$${fmt(p.total)}`, p.utilidad == null ? "Pendiente" : `$${fmt(p.utilidad)}`
          ]))}
          ${tablaReporte("📉 Menos vendidos", ["Producto","Referencia","Unidades","Total"], data.menos_vendidos.map(p =>
            [esc(p.nombre), esc(p.referencia || "—"), p.unidades, `$${fmt(p.total)}`
          ]))}
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function tablaReporte(titulo, encabezados, filas) {
    return `
    <div class="table-wrap">
      <div class="table-toolbar"><span class="table-toolbar-title">${titulo}</span></div>
      <div style="overflow-x:auto;">
        <table>
          <thead><tr>${encabezados.map(h => `<th>${h}</th>`).join("")}</tr></thead>
          <tbody>
            ${filas.length ? filas.map(fila =>
              `<tr>${fila.map((valor, i) => `<td ${i === fila.length - 1 ? 'style="font-weight:700;color:var(--success);"' : ""}>${valor}</td>`).join("")}</tr>`
            ).join("") : `<tr><td colspan="${encabezados.length}" style="text-align:center;padding:18px;color:var(--muted);">Sin datos</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>`;
}

async function exportarReporteExcel(desde, hasta) {
    try {
        const r = await fetch(`${API}/reportes/excel?desde=${desde}&hasta=${hasta}`, {
            headers: { Authorization: `Bearer ${_token}` },
        });
        if (r.status === 401) { doLogout(true); throw new Error("Sesión expirada"); }
        if (!r.ok) {
            const data = await r.json();
            throw new Error(data.error || "No se pudo exportar el reporte");
        }
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `reporte-${desde}-a-${hasta}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast("Reporte Excel descargado", "success");
    } catch (e) {
        toast(e.message, "error");
    }
}

function imprimirReporte() {
    document.body.classList.add("report-printing");
    window.addEventListener("afterprint", () => {
        document.body.classList.remove("report-printing");
    }, { once: true });
    window.print();
}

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
              <th>Costo (CNY)</th><th>Stock</th><th>Estado</th><th>Acciones</th>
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
                <td style="color:var(--muted);">¥${fmt(p.costo)}
                    <div style="font-size:.65rem;">${p.tasa_cambio_cop ? `1 CNY = $${fmt(p.tasa_cambio_cop)} COP` : "Sin tasa"}</div></td>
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
        document.getElementById("prodTasaCambio").value   = prod.tasa_cambio_cop || "";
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
        tasa_cambio_cop:         parseFloat(document.getElementById("prodTasaCambio").value || 0),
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
    const costos = tipo === "entrada" || tipo === "ajuste";
    document.getElementById("movCostoGrupo").classList.toggle("hidden", !costos);
    document.getElementById("movCostoCny").required = tipo === "entrada";
    document.getElementById("movTasaCambio").required = tipo === "entrada";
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
    const costoCny = document.getElementById("movCostoCny").value;
    const tasaCambio = document.getElementById("movTasaCambio").value;
    if (costoCny !== "") body.costo_cny = Number(costoCny);
    if (tasaCambio !== "") body.tasa_cambio_cop = Number(tasaCambio);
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
    const cabeceras = "codigo_barras,nombre,referencia,categoria,descripcion,precio_detal,precio_mayoreo,cantidad_minima_mayoreo,costo,tasa_cambio_cop,stock_inicial,stock_minimo,unidad\n";
    const ejemplo = "7700009000010,Camiseta ejemplo,CAM-EJE-001,Camisetas,Producto de prueba,25000,18000,6,25.50,580,20,2,und\n";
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

// ═══════════════════════════════════════════════════════════════
// VENTAS
// ═══════════════════════════════════════════════════════════════

async function renderVentas(fechaFiltro = "") {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando ventas…");

    try {
        // Listado general de ventas con filtro de fecha
        let url = "/ventas/historial";
        if (fechaFiltro) url += `?fecha=${fechaFiltro}`;

        // Usamos ventas/hoy como proxy si no hay historial endpoint separado
        // El endpoint real que tenemos es /ventas/hoy → lo ampliamos a historial en pos.py
        // Por ahora cargamos /ventas/hoy + mostramos tabla con lo que hay
        const data = await api("GET", "/ventas/hoy");
        _ventas = data.ultimas || [];

        main.innerHTML = `
        <div>
          <div class="page-title">💰 Historial de ventas</div>
          <div class="page-subtitle">Ventas del día actual</div>
        </div>

        <!-- KPIs rápidos del día -->
        <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
          <div class="kpi-card accent">
            <div class="kpi-val">$${fmt(data.resumen.total_general)}</div>
            <div class="kpi-lbl">Total del día</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-val">${data.resumen.total_ventas}</div>
            <div class="kpi-lbl">Transacciones</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-val">$${fmt(data.resumen.total_detal)}</div>
            <div class="kpi-lbl">Detal</div>
          </div>
          <div class="kpi-card yellow">
            <div class="kpi-val">$${fmt(data.resumen.total_mayoreo)}</div>
            <div class="kpi-lbl">Mayoreo</div>
          </div>
        </div>

        <div class="table-wrap">
          <div class="table-toolbar">
            <span class="table-toolbar-title">Ventas de hoy</span>
          </div>
          <div style="overflow-x:auto;">
          <table>
            <thead><tr>
              <th>#</th><th>Hora</th><th>Cajero</th><th>Tipo</th>
              <th>Método</th><th>Total</th><th>Estado</th><th>Acciones</th>
            </tr></thead>
            <tbody>
              ${_ventas.length ? _ventas.map(v => `
              <tr>
                <td style="color:var(--muted);font-weight:700;">#${v.id}</td>
                <td>${v.hora}</td>
                <td>${v.cajero}</td>
                <td><span class="badge ${v.tipo_venta==='mayoreo' ? 'badge-yellow' : 'badge-blue'}">${v.tipo_venta}</span></td>
                <td>${v.tipo_pago === 'credito' ? 'Crédito' : v.metodo_pago}</td>
                <td style="font-weight:700;color:var(--success);">$${fmt(v.total)}</td>
                <td><span class="badge badge-green">Activa</span></td>
                <td>
                  <div class="td-actions">
                    <button class="btn btn-ghost btn-sm" onclick="verDetalleVenta(${v.id})" title="Ver detalle">🔍</button>
                    <button class="btn btn-ghost btn-sm" onclick="confirmarAccion(
                      'Anular venta',
                      '¿Anular la venta <strong>#${v.id}</strong>? El stock será revertido.',
                      () => anularVenta(${v.id})
                    )" title="Anular">❌</button>
                  </div>
                </td>
              </tr>`).join("") : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted);">Sin ventas hoy</td></tr>`}
            </tbody>
          </table>
          </div>
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

async function verDetalleVenta(id) {
    const overlay = document.getElementById("modalVentaOverlay");
    const cont    = document.getElementById("modalVentaContenido");
    document.getElementById("modalVentaTitulo").textContent = `Detalle — Venta #${id}`;
    cont.innerHTML = spinner("Cargando…");
    overlay.classList.remove("hidden");

    try {
        const { venta, items } = await api("GET", `/venta/${id}`);
        cont.innerHTML = `
        <div style="font-size:.78rem;color:var(--muted);margin-bottom:14px;display:flex;gap:16px;flex-wrap:wrap;">
          <span>📅 ${venta.fecha}</span>
          <span>👤 ${venta.cajero_nombre}</span>
          <span>🏷️ ${venta.tipo_venta === 'mayoreo' ? 'Al por mayor' : 'Por prenda'}</span>
          <span>💳 ${venta.tipo_pago === 'credito' ? 'A crédito' : `Contado · ${venta.metodo_pago}`}</span>
          ${venta.cliente_nombre ? `<span>👤 ${esc(venta.cliente_nombre)} · Cliente #${Number(venta.cliente_numero)}</span>` : ''}
          ${venta.tipo_pago === 'credito' ? `<span>Saldo pendiente: $${fmt(venta.saldo_pendiente)}</span>` : ''}
          ${venta.anulada ? '<span style="color:var(--danger);font-weight:700;">❌ ANULADA</span>' : ''}
        </div>

        <table style="width:100%;font-size:.8rem;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="text-align:left;padding:6px 0;color:var(--muted);font-size:.65rem;text-transform:uppercase;border-bottom:1px solid var(--border);">Producto</th>
              <th style="text-align:right;padding:6px 0;color:var(--muted);font-size:.65rem;text-transform:uppercase;border-bottom:1px solid var(--border);">Cant.</th>
              <th style="text-align:right;padding:6px 0;color:var(--muted);font-size:.65rem;text-transform:uppercase;border-bottom:1px solid var(--border);">P. Unit.</th>
              <th style="text-align:right;padding:6px 0;color:var(--muted);font-size:.65rem;text-transform:uppercase;border-bottom:1px solid var(--border);">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            ${items.map(i => `
            <tr style="border-bottom:1px solid var(--border);">
              <td style="padding:7px 0;">${i.nombre} <span style="font-size:.65rem;color:var(--muted);">(${i.codigo})</span></td>
              <td style="text-align:right;padding:7px 0;">${i.cantidad}</td>
              <td style="text-align:right;padding:7px 0;color:var(--muted);">$${fmt(i.precio_unitario)}</td>
              <td style="text-align:right;padding:7px 0;font-weight:700;">$${fmt(i.subtotal)}</td>
            </tr>`).join("")}
          </tbody>
        </table>

        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:.82rem;">
          <div style="display:flex;justify-content:space-between;padding:4px 0;">
            <span style="color:var(--muted);">Subtotal</span><span>$${fmt(venta.subtotal)}</span>
          </div>
          ${venta.descuento > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--danger);">
            <span>Descuento</span><span>-$${fmt(venta.descuento)}</span>
          </div>` : ''}
          <div style="display:flex;justify-content:space-between;padding:6px 0;font-size:1rem;font-weight:800;color:var(--success);">
            <span>TOTAL</span><span>$${fmt(venta.total)}</span>
          </div>
          ${venta.cambio > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--muted);">
            <span>Cambio entregado</span><span>$${fmt(venta.cambio)}</span>
          </div>` : ''}
        </div>

        ${!venta.anulada ? `
        <div style="margin-top:16px;display:flex;justify-content:flex-end;">
          <button class="btn btn-danger btn-sm" onclick="confirmarAccion(
            'Anular venta',
            '¿Anular venta #${venta.id}? El stock será revertido.',
            () => { anularVenta(${venta.id}); document.getElementById('modalVentaOverlay').classList.add('hidden'); }
          )">❌ Anular venta</button>
        </div>` : ''}`;
    } catch (e) {
        cont.innerHTML = `<p style="color:var(--danger)">Error: ${e.message}</p>`;
    }
}

async function anularVenta(id) {
    try {
        await api("PUT", `/venta/${id}/anular`);
        toast(`Venta #${id} anulada y stock revertido`, "warning");
        renderVentas();
    } catch (e) {
        toast(e.message, "error");
    }
}

// ═══════════════════════════════════════════════════════════════
// PRESUPUESTOS
// ═══════════════════════════════════════════════════════════════

let _presupuestoProductos = [];
let _presupuestoClientes = [];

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
              <div class="presupuesto-quote-brand">VELO POS<small>COTIZACIONES</small></div>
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
        const disponibilidad = stock > 0 ? `${stock} ${unidad}` : "Sin stock";
        const codigo = producto.codigo_barras ? ` · ${esc(producto.codigo_barras)}` : "";
        return `<option value="${Number(producto.id)}">${esc(producto.nombre)} (${esc(disponibilidad)})${codigo}</option>`;
    }).join("");
}

async function abrirModalPresupuesto(presupuestoId = null) {
    const productoOptions = opcionesProductosPresupuesto();
    const clienteSelect = document.getElementById("presupuestoCliente");
    clienteSelect.innerHTML = `<option value="">Cliente sin identificar</option>` +
        _presupuestoClientes.map(c => `<option value="${Number(c.id)}">${esc(c.nombre)} · Cliente #${Number(c.numero_cliente)}</option>`).join("");
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("modalPresupuestoTitulo").textContent = presupuestoId ? "Editar presupuesto" : "Nuevo presupuesto";
    document.getElementById("formPresupuesto").reset();
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("presupuestoLineas").innerHTML = "";
    document.getElementById("presupuestoLineas").dataset.options = productoOptions;

    if (presupuestoId) {
        try {
            const data = await api("GET", `/presupuestos/${presupuestoId}`);
            const p = data.presupuesto;
            clienteSelect.value = p.cliente_id ? String(p.cliente_id) : "";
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
    document.getElementById("presupuestoCliente").focus();
}

function cerrarModalPresupuesto() {
    document.getElementById("modalPresupuestoOverlay").classList.add("hidden");
}

function agregarLineaPresupuesto(datos = null) {
    const contenedor = document.getElementById("presupuestoLineas");
    const options = contenedor.dataset.options || opcionesProductosPresupuesto();
    const linea = document.createElement("div");
    linea.className = "presupuesto-linea presupuesto-line-grid";
    linea.innerHTML = `
      <select class="inp presupuesto-producto" aria-label="Producto" onchange="calcularTotalPresupuesto()">
        <option value="">Selecciona un producto</option>${options}
      </select>
      <span class="presupuesto-stock-status is-unselected" role="status">Selecciona producto</span>
      <input class="inp presupuesto-cantidad" type="number" min="1" step="1" value="${datos?.cantidad || 1}" aria-label="Cantidad" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-unit-price" aria-label="Precio unitario">—</span>
      <input class="inp presupuesto-descuento" type="number" min="0" step="0.01" value="${datos?.descuento || 0}" aria-label="Descuento de línea" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-line-subtotal" aria-label="Subtotal de línea">$0</span>
      <button class="btn btn-ghost btn-sm presupuesto-remove-line" type="button" aria-label="Eliminar línea" title="Eliminar línea" onclick="this.parentElement.remove();calcularTotalPresupuesto()">✕</button>`;
    contenedor.appendChild(linea);
    if (datos?.producto_id) linea.querySelector(".presupuesto-producto").value = String(datos.producto_id);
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

// ═══════════════════════════════════════════════════════════════
// CARTERA
// ═══════════════════════════════════════════════════════════════

async function renderCartera() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando cartera…");

    try {
        const { cuentas } = await api("GET", "/cartera");
        _carteraCuentas = cuentas;
        const pendientes = cuentas.filter(c => Number(c.saldo_pendiente) > 0);
        const saldoTotal = pendientes.reduce((total, c) => total + Number(c.saldo_pendiente), 0);
        const hoy = hoyCarteraISO();
        const limite30 = fechaLocalAdmin(new Date(Date.now() + 30 * 86400000));
        const vencido = cuentas.reduce((total, c) => total + saldoCuotasHasta(c, hoy, true), 0);
        const proximo = cuentas.reduce((total, c) => total + saldoCuotasEntre(c, hoy, limite30), 0);
        const antiguedad = antiguedadCartera(cuentas, hoy);

        main.innerHTML = `
        <div class="cartera-page-header">
          <div class="page-title">📒 Cartera</div>
          <div class="page-subtitle">Saldos, vencimientos, abonos y estados de cuenta</div>
        </div>
        <div class="cartera-toolbar">
          <nav class="cartera-tabs" role="tablist" aria-label="Vistas de cartera">
            <button id="carteraTab-resumen" class="cartera-tab active" role="tab" tabindex="0"
                    aria-selected="true" aria-controls="carteraVista-resumen"
                    onclick="seleccionarCarteraVistaAdmin('resumen')" onkeydown="manejarTeclasCarteraAdmin(event)">Resumen</button>
            <button id="carteraTab-cuentas" class="cartera-tab" role="tab" tabindex="-1"
                    aria-selected="false" aria-controls="carteraVista-cuentas"
                    onclick="seleccionarCarteraVistaAdmin('cuentas')" onkeydown="manejarTeclasCarteraAdmin(event)">Cuentas y abonos</button>
          </nav>
          <div class="cartera-actions" role="group" aria-label="Acciones de cartera">
            <span class="cartera-actions-label">Acciones</span>
            <button id="carteraRegistrarSaldoBtn" class="btn btn-ghost" type="button" aria-haspopup="dialog"
                    aria-controls="modalSaldoCarteraOverlay" onclick="abrirModalSaldoCarteraAdmin()">
              ＋ Registrar saldo
            </button>
            <button id="carteraImportarBtn" class="btn btn-ghost" type="button" aria-haspopup="dialog"
                    aria-controls="modalImportarCarteraOverlay" onclick="abrirModalImportarCarteraAdmin()">
              ↑ Importar cartera
            </button>
          </div>
        </div>

        <section id="carteraVista-resumen" class="cartera-vista" role="tabpanel" aria-labelledby="carteraTab-resumen">
          <div class="kpi-grid">
            <div class="kpi-card accent"><div class="kpi-val">$${fmtMoney(saldoTotal)}</div><div class="kpi-lbl">Saldo pendiente</div></div>
            <div class="kpi-card yellow"><div class="kpi-val">${pendientes.length}</div><div class="kpi-lbl">Cuentas abiertas</div></div>
            <div class="kpi-card" style="border-color:rgba(220,38,38,.25);"><div class="kpi-val" style="color:var(--danger);">$${fmtMoney(vencido)}</div><div class="kpi-lbl">Cuotas vencidas</div></div>
            <div class="kpi-card green"><div class="kpi-val">$${fmtMoney(proximo)}</div><div class="kpi-lbl">Vence en 30 días</div></div>
          </div>

          <div class="table-wrap">
            <div class="table-toolbar"><span class="table-toolbar-title">Antigüedad de cuotas vencidas</span></div>
            <div class="kpi-grid" style="padding:12px;">
              ${antiguedad.map(grupo => `
                <div class="kpi-card">
                  <div class="kpi-val">$${fmtMoney(grupo.saldo)}</div>
                  <div class="kpi-lbl">${grupo.etiqueta} · ${grupo.cuotas} cuota(s)</div>
                </div>`).join("")}
            </div>
          </div>

          <div class="table-wrap">
            <div class="table-toolbar">
              <span class="table-toolbar-title">Cartera por cliente</span>
              <button class="btn btn-ghost btn-sm" type="button" onclick="exportarCarteraAdmin()">Exportar cuentas CSV</button>
              <button class="btn btn-ghost btn-sm" type="button" onclick="exportarAbonosCarteraAdmin()">Exportar abonos CSV</button>
              <input id="carteraBuscarAdmin" class="inp" style="max-width:260px;" placeholder="Buscar por cliente o N° de cliente" oninput="filtrarCarteraAdmin()">
              <select id="carteraFiltroAdmin" class="inp" style="width:auto;" onchange="filtrarCarteraAdmin()">
                <option value="todas">Todas</option>
                <option value="pendiente">Pendientes</option>
                <option value="vencida">Con cuotas vencidas</option>
                <option value="pagada">Pagadas</option>
              </select>
            </div>
            <div class="cartera-table-scroll">
              <table>
                <thead><tr><th>Cliente</th><th>Cuentas</th><th>Saldo inicial</th><th>Abonado</th><th>Pendiente</th><th></th></tr></thead>
                <tbody id="carteraClientesTbody"></tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="carteraVista-cuentas" class="cartera-vista hidden" role="tabpanel" aria-labelledby="carteraTab-cuentas">
          <div class="table-wrap">
            <div class="table-toolbar"><span class="table-toolbar-title">Facturas, cuotas y abonos</span></div>
            <div class="cartera-table-scroll">
              <table class="cartera-accounts-table">
                <thead><tr><th>Cliente</th><th>Origen</th><th>Vencimiento</th><th class="numeric-cell">Saldo inicial</th><th class="numeric-cell">Abonado</th><th class="numeric-cell">Pendiente</th><th>Cuotas / abonos</th><th>Registrar abono</th></tr></thead>
                <tbody id="carteraCuentasTbody"></tbody>
              </table>
            </div>
          </div>
        </section>`;
        renderCarteraListas();
        seleccionarCarteraVistaAdmin(_carteraVistaActual);
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function seleccionarCarteraVistaAdmin(vista) {
    const vistas = ["resumen", "cuentas"];
    if (!vistas.includes(vista)) return;
    _carteraVistaActual = vista;
    vistas.forEach(nombre => {
        const activa = nombre === vista;
        document.getElementById(`carteraVista-${nombre}`)?.classList.toggle("hidden", !activa);
        const tab = document.getElementById(`carteraTab-${nombre}`);
        if (tab) {
            tab.classList.toggle("active", activa);
            tab.setAttribute("aria-selected", String(activa));
            tab.tabIndex = activa ? 0 : -1;
        }
    });
}

function manejarTeclasCarteraAdmin(event) {
    const tabs = ["resumen", "cuentas"];
    const actual = tabs.findIndex(vista => document.activeElement?.id === `carteraTab-${vista}`);
    let siguiente = actual;
    if (event.key === "ArrowRight") siguiente = (actual + 1) % tabs.length;
    else if (event.key === "ArrowLeft") siguiente = (actual - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") siguiente = 0;
    else if (event.key === "End") siguiente = tabs.length - 1;
    else return;
    event.preventDefault();
    seleccionarCarteraVistaAdmin(tabs[siguiente]);
    document.getElementById(`carteraTab-${tabs[siguiente]}`).focus();
}

function renderCarteraListas() {
    const texto = document.getElementById("carteraBuscarAdmin")?.value.trim().toLowerCase() || "";
    const estado = document.getElementById("carteraFiltroAdmin")?.value || "todas";
    const hoy = hoyCarteraISO();
    const cuentas = _carteraCuentas.filter(c => {
        const saldo = Number(c.saldo_pendiente);
        const vencida = saldoCuotasHasta(c, hoy, true) > 0;
        const coincideTexto = `${c.cliente_nombre} ${c.cliente_numero}`.toLowerCase().includes(texto);
        const coincideEstado = estado === "todas"
            || (estado === "pendiente" && saldo > 0)
            || (estado === "vencida" && vencida)
            || (estado === "pagada" && saldo <= 0);
        return coincideTexto && coincideEstado;
    });

    const clientes = new Map();
    cuentas.forEach(c => {
        if (!clientes.has(c.cliente_id)) {
            clientes.set(c.cliente_id, {
                id: c.cliente_id, nombre: c.cliente_nombre,
                numero_cliente: c.cliente_numero, cuentas: [],
            });
        }
        clientes.get(c.cliente_id).cuentas.push(c);
    });
    const clientesBody = document.getElementById("carteraClientesTbody");
    clientesBody.innerHTML = [...clientes.values()].map(cliente => {
        const saldo = cliente.cuentas.reduce((sum, c) => sum + Number(c.saldo_pendiente), 0);
        const inicial = cliente.cuentas.reduce((sum, c) => sum + Number(c.total), 0);
        return `<tr>
          <td><strong>${esc(cliente.nombre)}</strong><br><span style="font-size:.72rem;color:var(--muted);">Cliente #${Number(cliente.numero_cliente)}</span></td>
          <td>${cliente.cuentas.length}</td><td>$${fmtMoney(inicial)}</td>
          <td>$${fmtMoney(inicial - saldo)}</td><td style="font-weight:700;">$${fmtMoney(saldo)}</td>
          <td><button class="btn btn-ghost btn-sm" onclick="verEstadoCuentaAdmin(${Number(cliente.id)})">Estado de cuenta</button></td>
        </tr>`;
    }).join("") || `<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--muted);">No hay clientes que coincidan con el filtro</td></tr>`;

    const cuentasBody = document.getElementById("carteraCuentasTbody");
    cuentasBody.innerHTML = cuentas.map(c => {
        const saldo = Number(c.saldo_pendiente);
        const abonado = Number(c.total) - saldo;
        const cuotas = Array.isArray(c.cuotas) ? c.cuotas : [];
        const abonos = Array.isArray(c.abonos) ? c.abonos : [];
        const totalCuotas = cuotas.reduce((total, cuota) => total + Number(cuota.monto || 0), 0);
        const titulo = c.origen === "venta" ? `Factura #${Number(c.venta_id)}` : "Saldo inicial";
        return `<tr>
          <td><strong>${esc(c.cliente_nombre)}</strong><br><span style="color:var(--muted);font-size:.72rem;">Cliente #${Number(c.cliente_numero)}</span></td>
          <td>${titulo}</td>
          <td>${esc(c.proximo_vencimiento || "—")}</td>
          <td class="numeric-cell">$${fmtMoney(c.total)}</td>
          <td class="numeric-cell">$${fmtMoney(abonado)}</td>
          <td class="numeric-cell" style="font-weight:700;color:${saldo > 0 ? "var(--danger)" : "var(--success)"};">${saldo > 0 ? `$${fmtMoney(saldo)}` : "Pagada"}</td>
          <td class="cartera-account-details">
            <div class="cartera-compact-summary">
              <span>${cuotas.length} ${cuotas.length === 1 ? "cuota" : "cuotas"} · $${fmtMoney(totalCuotas)}</span>
              <span class="muted">${abonos.length} ${abonos.length === 1 ? "abono registrado" : "abonos registrados"}</span>
            </div>
            <button class="btn btn-ghost btn-sm cartera-open-drawer" type="button"
                    data-account-id="${Number(c.id)}" aria-haspopup="dialog"
                    aria-controls="carteraDrawerOverlay"
                    onclick="abrirDrawerCarteraAdmin(${Number(c.id)},this)">Ver detalle</button>
          </td>
          <td>
            <button class="btn btn-primary btn-sm cartera-abono-open" type="button"
                    data-factura-id="${Number(c.id)}"
                    data-cliente="${esc(c.cliente_nombre)}"
                    data-origen="${esc(titulo)}"
                    data-pendiente="${saldo}"
                    aria-label="Abonar a ${esc(c.cliente_nombre)}"
                    aria-haspopup="dialog" aria-controls="carteraAbonoOverlay"
                    onclick="abrirModalAbonoCarteraAdmin(this)" ${saldo <= 0 ? "disabled" : ""}>Abonar</button>
          </td>
        </tr>`;
    }).join("") || `<tr><td colspan="8" style="text-align:center;padding:18px;color:var(--muted);">No hay cuentas que coincidan con el filtro</td></tr>`;
    if (_carteraDrawerCuentaId !== null) {
        const cuenta = _carteraCuentas.find(item => Number(item.id) === _carteraDrawerCuentaId);
        if (cuenta) renderCarteraDrawerAdmin(cuenta);
        else cerrarDrawerCarteraAdmin();
    }
}

function renderCarteraDrawerAdmin(cuenta) {
    const saldo = Number(cuenta.saldo_pendiente);
    const total = Number(cuenta.total);
    const abonado = total - saldo;
    const cuotas = Array.isArray(cuenta.cuotas) ? cuenta.cuotas : [];
    const abonos = Array.isArray(cuenta.abonos) ? cuenta.abonos.slice().reverse() : [];
    const seguimientos = Array.isArray(cuenta.seguimientos) ? cuenta.seguimientos : [];
    const hoy = hoyCarteraISO();
    const origen = cuenta.origen === "venta"
        ? `Factura #${Number(cuenta.venta_id)}`
        : "Saldo inicial";
    const documento = cuenta.cliente_documento
        ? `Documento: ${cuenta.cliente_documento}`
        : "Documento: No registrado";

    document.getElementById("carteraDrawerTitle").textContent = cuenta.cliente_nombre;
    document.getElementById("carteraDrawerMeta").textContent =
        `${documento} · Cliente #${Number(cuenta.cliente_numero)} · ${origen} · Vence: ${cuenta.proximo_vencimiento || "Sin vencimientos pendientes"}`;

    const listaCuotas = cuotas.length ? cuotas.map(cuota => {
        const monto = Number(cuota.monto) || 0;
        const pagado = Number(cuota.abonado) || 0;
        const pendiente = Math.max(0, monto - pagado);
        const estado = pendiente <= 0.009
            ? { texto: "Pagada", clase: "is-paid" }
            : cuota.fecha_iso < hoy
                ? { texto: "Vencida", clase: "is-overdue" }
                : { texto: "Pendiente", clase: "is-pending" };
        return `<div class="cartera-drawer-row">
          <div class="cartera-drawer-row-main">
            <div class="cartera-drawer-row-title">Cuota ${Number(cuota.numero)} · $${fmtMoney(monto)}</div>
            <div class="cartera-drawer-row-meta">Vence ${esc(cuota.vencimiento)} · Abonado $${fmtMoney(pagado)} · Pendiente $${fmtMoney(pendiente)}</div>
          </div>
          <span class="cartera-drawer-status ${estado.clase}">${estado.texto}</span>
        </div>`;
    }).join("") : `<div class="cartera-drawer-empty">Esta cuenta no tiene cuotas.</div>`;

    const listaAbonos = abonos.length ? abonos.map(abono => {
        const desglose = [
            ["Efectivo", abono.monto_efectivo],
            ["Tarjeta", abono.monto_tarjeta],
            ["Transferencia", abono.monto_transferencia],
        ].filter(([, monto]) => Number(monto) > 0)
            .map(([medio, monto]) => `${medio} $${fmtMoney(monto)}`).join(" + ");
        const metodo = ({
            efectivo: "Efectivo",
            tarjeta: "Tarjeta",
            transferencia: "Transferencia",
            mixto: "Mixto",
        })[abono.metodo_pago] || abono.metodo_pago || "—";
        const reversado = abono.revertido
            ? `<div class="cartera-drawer-reversed">Reversado ${esc(abono.reversion_fecha || "")} por ${esc(abono.reversion_usuario || "Admin")}${abono.motivo_reversion ? ` · ${esc(abono.motivo_reversion)}` : ""}</div>`
            : `<button class="btn btn-danger btn-sm" type="button" onclick="reversarAbonoAdmin(${Number(cuenta.id)},${Number(abono.id)})">Reversar</button>`;
        const soporte = abono.tiene_comprobante
            ? `<button class="btn btn-ghost btn-sm" type="button" onclick="verComprobanteAbonoAdmin(${Number(cuenta.id)},${Number(abono.id)})">Ver comprobante</button>`
            : "";
        return `<article class="cartera-drawer-payment">
          <div class="cartera-drawer-payment-top">
            <div>
              <div class="cartera-drawer-payment-title">${esc(abono.fecha)} · ${esc(abono.usuario || "—")} · ${esc(metodo)}</div>
              ${metodo === "Mixto" ? `<div class="cartera-drawer-payment-meta">${esc(desglose || "Desglose no disponible")}</div>` : ""}
            </div>
            <strong class="cartera-drawer-payment-amount">$${fmtMoney(abono.monto)}</strong>
          </div>
          <div class="cartera-drawer-payment-actions">
            <div class="cartera-drawer-payment-links">
              <button class="btn btn-ghost btn-sm" type="button" onclick="verReciboAbonoAdmin(${Number(cuenta.id)},${Number(abono.id)})">Recibo</button>
              ${soporte}
            </div>
            <div class="cartera-drawer-reverse">${reversado}</div>
          </div>
        </article>`;
    }).join("") : `<div class="cartera-drawer-empty">Aún no hay abonos registrados.</div>`;

    const listaSeguimientos = seguimientos.length ? seguimientos.map(seguimiento => `
      <article class="cartera-drawer-row">
        <div class="cartera-drawer-row-main">
          <div class="cartera-drawer-row-title">${esc(etiquetaResultadoSeguimiento(seguimiento.resultado))} · ${esc(seguimiento.fecha)} · ${esc(seguimiento.usuario || "—")}</div>
          <div class="cartera-drawer-row-meta">
            ${esc(etiquetaCanalSeguimiento(seguimiento.canal))}
            ${seguimiento.telefono ? ` · ${esc(seguimiento.telefono)}` : ""}
            ${seguimiento.proxima_fecha ? ` · Próximo contacto: ${esc(seguimiento.proxima_fecha)}` : ""}
            ${seguimiento.notas ? `<div class="cartera-drawer-followup-notes">${esc(seguimiento.notas)}</div>` : ""}
          </div>
        </div>
      </article>`).join("") : `<div class="cartera-drawer-empty">Sin seguimientos registrados.</div>`;

    document.getElementById("carteraDrawerContent").innerHTML = `
      <div class="cartera-drawer-kpis" aria-label="Resumen de saldos">
        <div class="cartera-drawer-kpi"><span class="cartera-drawer-kpi-label">Saldo inicial</span><strong class="cartera-drawer-kpi-value">$${fmtMoney(total)}</strong></div>
        <div class="cartera-drawer-kpi"><span class="cartera-drawer-kpi-label">Abonado</span><strong class="cartera-drawer-kpi-value">$${fmtMoney(abonado)}</strong></div>
        <div class="cartera-drawer-kpi"><span class="cartera-drawer-kpi-label">Saldo pendiente</span><strong class="cartera-drawer-kpi-value">$${fmtMoney(saldo)}</strong></div>
      </div>
      <section class="cartera-drawer-section" aria-labelledby="carteraDrawerCuotasTitle">
        <div class="cartera-drawer-section-header">
          <div><h3 id="carteraDrawerCuotasTitle" class="cartera-drawer-section-title">Cuotas</h3><span class="cartera-drawer-count">${cuotas.length} ${cuotas.length === 1 ? "cuota" : "cuotas"}</span></div>
          ${saldo > 0 ? `<button class="btn btn-ghost btn-sm" type="button" onclick="editarCuotasAdmin(${Number(cuenta.id)})">Editar cuotas</button>` : ""}
        </div>
        <div class="cartera-drawer-list">${listaCuotas}</div>
      </section>
      <section class="cartera-drawer-section" aria-labelledby="carteraDrawerAbonosTitle">
        <div class="cartera-drawer-section-header">
          <div><h3 id="carteraDrawerAbonosTitle" class="cartera-drawer-section-title">Abonos realizados</h3><span class="cartera-drawer-count">${abonos.length} ${abonos.length === 1 ? "abono" : "abonos"}</span></div>
        </div>
        <div class="cartera-drawer-list">${listaAbonos}</div>
      </section>
      <section class="cartera-drawer-section" aria-labelledby="carteraDrawerSeguimientosTitle">
        <div class="cartera-drawer-section-header">
          <div><h3 id="carteraDrawerSeguimientosTitle" class="cartera-drawer-section-title">Seguimiento</h3><span class="cartera-drawer-count">${seguimientos.length} ${seguimientos.length === 1 ? "registro" : "registros"}</span></div>
          <button class="btn btn-primary btn-sm" type="button" onclick="abrirSeguimientoAdmin(${Number(cuenta.id)})">Registrar contacto</button>
        </div>
        <div class="cartera-drawer-list">${listaSeguimientos}</div>
      </section>`;
}

function abrirDrawerCarteraAdmin(cuentaId, disparador) {
    const cuenta = _carteraCuentas.find(item => Number(item.id) === cuentaId);
    if (!cuenta) return;
    _carteraDrawerCuentaId = cuentaId;
    _carteraDrawerTrigger = disparador || document.activeElement;
    renderCarteraDrawerAdmin(cuenta);
    const overlay = document.getElementById("carteraDrawerOverlay");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("cartera-drawer-open");
    requestAnimationFrame(() => {
        overlay.classList.add("is-open");
        overlay.querySelector(".cartera-drawer-close").focus();
    });
}

function cerrarDrawerCarteraAdmin() {
    const overlay = document.getElementById("carteraDrawerOverlay");
    if (!overlay || !_carteraDrawerCuentaId) return;
    const cuentaId = _carteraDrawerCuentaId;
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("cartera-drawer-open");
    const disparador = _carteraDrawerTrigger?.isConnected
        ? _carteraDrawerTrigger
        : document.querySelector(`[data-account-id="${cuentaId}"]`);
    _carteraDrawerCuentaId = null;
    _carteraDrawerTrigger = null;
    disparador?.focus();
}

function filtrarCarteraAdmin() {
    renderCarteraListas();
}

function saldoCuotasHasta(cuenta, fecha, estricto) {
    return (cuenta.cuotas || []).reduce((total, cuota) => {
        const vence = cuota.fecha_iso;
        const corresponde = estricto ? vence < fecha : vence <= fecha;
        return total + (corresponde ? Math.max(0, Number(cuota.monto) - Number(cuota.abonado)) : 0);
    }, 0);
}

function saldoCuotasEntre(cuenta, desde, hasta) {
    return (cuenta.cuotas || []).reduce((total, cuota) => {
        const resta = Math.max(0, Number(cuota.monto) - Number(cuota.abonado));
        return total + (cuota.fecha_iso >= desde && cuota.fecha_iso <= hasta ? resta : 0);
    }, 0);
}

function antiguedadCartera(cuentas, hoy) {
    const grupos = [
        { etiqueta: "1–30 días", maxDias: 30, saldo: 0, cuotas: 0 },
        { etiqueta: "31–60 días", maxDias: 60, saldo: 0, cuotas: 0 },
        { etiqueta: "61–90 días", maxDias: 90, saldo: 0, cuotas: 0 },
        { etiqueta: "Más de 90 días", maxDias: Infinity, saldo: 0, cuotas: 0 },
    ];
    const hoyFecha = Date.parse(`${hoy}T00:00:00Z`);

    cuentas.forEach(cuenta => {
        (cuenta.cuotas || []).forEach(cuota => {
            const pendiente = Math.max(0, Number(cuota.monto) - Number(cuota.abonado));
            if (!pendiente || !cuota.fecha_iso || cuota.fecha_iso >= hoy) return;
            const [anio, mes, dia] = cuota.fecha_iso.split("-").map(Number);
            const vencimiento = Date.UTC(anio, mes - 1, dia);
            const diasVencida = Math.round((hoyFecha - vencimiento) / 86400000);
            const grupo = grupos.find(item => diasVencida <= item.maxDias);
            if (grupo) {
                grupo.saldo += pendiente;
                grupo.cuotas += 1;
            }
        });
    });

    return grupos;
}

function exportarCarteraAdmin() {
    const filas = _carteraCuentas.map(cuenta => [
        cuenta.cliente_nombre,
        cuenta.cliente_numero,
        cuenta.cliente_telefono || "",
        cuenta.origen === "venta" ? "Venta a crédito" : "Saldo anterior",
        cuenta.venta_id ? `Factura ${cuenta.venta_id}` : "",
        cuenta.fecha || "",
        Number(cuenta.total).toFixed(2),
        (Number(cuenta.total) - Number(cuenta.saldo_pendiente)).toFixed(2),
        Number(cuenta.saldo_pendiente).toFixed(2),
        cuenta.proximo_vencimiento || "",
        cuenta.descripcion || "",
    ]);
    descargarCsvCartera("cartera", [
        "cliente", "numero_cliente", "telefono", "origen", "factura", "fecha", "saldo_inicial",
        "abonado", "pendiente", "proximo_vencimiento", "descripcion",
    ], filas);
}

function exportarAbonosCarteraAdmin() {
    const filas = _carteraCuentas.flatMap(cuenta =>
        (cuenta.abonos || []).map(abono => [
            abono.id,
            cuenta.cliente_nombre,
            cuenta.cliente_numero,
            cuenta.origen === "venta" ? "Venta a crédito" : "Saldo anterior",
            cuenta.venta_id ? `Factura ${cuenta.venta_id}` : "",
            abono.fecha,
            abono.usuario || "",
            Number(abono.monto).toFixed(2),
            abono.metodo_pago,
            Number(abono.monto_efectivo || 0).toFixed(2),
            Number(abono.monto_tarjeta || 0).toFixed(2),
            Number(abono.monto_transferencia || 0).toFixed(2),
            abono.revertido ? "Reversado" : "Vigente",
            abono.motivo_reversion || "",
            abono.reversion_fecha || "",
            abono.reversion_usuario || "",
        ])
    );
    if (!filas.length) {
        toast("No hay abonos para exportar", "warning");
        return;
    }
    descargarCsvCartera("abonos-cartera", [
        "abono_id", "cliente", "numero_cliente", "origen", "factura",
        "fecha", "recibido_por", "monto", "metodo_pago", "monto_efectivo",
        "monto_tarjeta", "monto_transferencia", "estado", "motivo_reversion",
        "fecha_reversion", "reversado_por",
    ], filas);
}

function descargarCsvCartera(nombre, encabezados, filas) {
    const celda = valor => {
        let texto = String(valor ?? "");
        if (/^[\s\u0000-\u001f]*[=+\-@]/.test(texto)) texto = `'${texto}`;
        return `"${texto.replace(/"/g, '""')}"`;
    };
    const contenido = "\uFEFF" + [encabezados, ...filas]
        .map(fila => fila.map(celda).join(";"))
        .join("\r\n");
    const url = URL.createObjectURL(new Blob([contenido], { type: "text/csv;charset=utf-8" }));
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = `${nombre}-${hoyCarteraISO()}.csv`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function hoyCarteraISO() {
    return fechaLocalAdmin(new Date());
}

function fechaLocalAdmin(fecha) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, "0");
    const dia = String(fecha.getDate()).padStart(2, "0");
    return `${anio}-${mes}-${dia}`;
}

function abrirModalSaldoCarteraAdmin() {
    _carteraModalOrigen = document.activeElement;
    document.getElementById("formCarteraAnteriorAdmin").reset();
    document.getElementById("modalSaldoCarteraOverlay").classList.remove("hidden");
    document.getElementById("carteraNombreAdmin").focus();
}

function abrirModalImportarCarteraAdmin() {
    _carteraModalOrigen = document.activeElement;
    document.getElementById("formImportarCarteraAdmin").reset();
    const resultado = document.getElementById("carteraImportResultado");
    resultado.textContent = "";
    resultado.style.color = "";
    document.getElementById("modalImportarCarteraOverlay").classList.remove("hidden");
    document.getElementById("carteraArchivoAdmin").focus();
}

function cerrarModalCarteraAdmin(modalId) {
    document.getElementById(modalId)?.classList.add("hidden");
    if (_carteraModalOrigen?.isConnected) _carteraModalOrigen.focus();
    _carteraModalOrigen = null;
}

async function registrarCarteraAnteriorAdmin(event) {
    event.preventDefault();
    const body = {
        cliente: {
            nombre: document.getElementById("carteraNombreAdmin").value.trim(),
            numero_cliente: document.getElementById("carteraNumeroAdmin").value.trim() || null,
        },
        saldo: Number(document.getElementById("carteraSaldoAdmin").value),
        fecha_vencimiento: document.getElementById("carteraVencimientoAdmin").value,
        descripcion: document.getElementById("carteraDescripcionAdmin").value.trim(),
    };
    try {
        const respuesta = await api("POST", "/cartera/anterior", body);
        toast(`Saldo anterior registrado · cliente #${respuesta.numero_cliente}`, "success");
        cerrarModalCarteraAdmin("modalSaldoCarteraOverlay");
        await renderCartera();
        document.getElementById("carteraRegistrarSaldoBtn")?.focus();
    } catch (e) {
        toast(e.message, "error");
    }
}

function abrirModalAbonoCarteraAdmin(boton) {
    const cuentaId = Number(boton.dataset.facturaId);
    const cuenta = _carteraCuentas.find(item => Number(item.id) === cuentaId);
    const saldoPendiente = Number(boton.dataset.pendiente);
    if (!cuenta || !Number.isFinite(saldoPendiente) || saldoPendiente <= 0) return;

    _carteraAbonoCuentaId = cuentaId;
    _carteraAbonoSaldo = saldoPendiente;
    _carteraAbonoTrigger = boton;
    document.getElementById("carteraAbonoForm").reset();
    document.getElementById("carteraAbonoError").textContent = "";
    document.getElementById("carteraAbonoCliente").textContent = boton.dataset.cliente || cuenta.cliente_nombre;
    const documento = cuenta.cliente_documento
        ? `Documento: ${cuenta.cliente_documento}`
        : `Cliente #${Number(cuenta.cliente_numero)}`;
    document.getElementById("carteraAbonoContexto").textContent =
        `${documento} · ${boton.dataset.origen || "Cuenta de cartera"}`;
    document.getElementById("carteraAbonoSaldo").textContent = `$${fmtMoney(saldoPendiente)}`;
    const monto = document.getElementById("carteraAbonoMonto");
    monto.max = String(saldoPendiente);
    actualizarNombreComprobanteAbonoAdmin();
    document.getElementById("carteraAbonoOverlay").classList.remove("hidden");
    monto.focus();
}

function cerrarModalAbonoCarteraAdmin(restaurarFoco = true) {
    const overlay = document.getElementById("carteraAbonoOverlay");
    if (!overlay || _carteraAbonoCuentaId === null) return;
    const cuentaId = _carteraAbonoCuentaId;
    overlay.classList.add("hidden");
    document.getElementById("carteraAbonoForm").reset();
    document.getElementById("carteraAbonoError").textContent = "";
    actualizarNombreComprobanteAbonoAdmin();
    _carteraAbonoCuentaId = null;
    _carteraAbonoSaldo = null;
    const disparador = _carteraAbonoTrigger?.isConnected
        ? _carteraAbonoTrigger
        : document.querySelector(`[data-factura-id="${cuentaId}"]`);
    _carteraAbonoTrigger = null;
    if (restaurarFoco) disparador?.focus();
}

function llenarSaldoPendienteAbonoAdmin() {
    if (!_carteraAbonoSaldo) return;
    const monto = document.getElementById("carteraAbonoMonto");
    monto.value = _carteraAbonoSaldo.toFixed(2);
    monto.focus();
}

function actualizarNombreComprobanteAbonoAdmin() {
    const archivo = document.getElementById("carteraAbonoComprobante").files[0];
    const metodo = document.getElementById("carteraAbonoMetodo").value;
    document.getElementById("carteraAbonoArchivoNombre").textContent =
        archivo ? archivo.name : (metodo === "transferencia" ? "Soporte transferencia" : "Soporte opcional");
}

async function registrarAbonoAdmin(event) {
    event.preventDefault();
    const cuentaId = _carteraAbonoCuentaId;
    const saldoPendiente = Number(_carteraAbonoSaldo);
    const montoInput = document.getElementById("carteraAbonoMonto");
    const error = document.getElementById("carteraAbonoError");
    const boton = document.getElementById("carteraAbonoConfirmar");
    const valor = Number(montoInput.value);
    const centavos = Math.round(valor * 100);

    if (cuentaId === null || !Number.isFinite(saldoPendiente) || saldoPendiente <= 0) {
        error.textContent = "No se encontró una cuenta con saldo pendiente.";
        return;
    }
    if (!Number.isFinite(valor) || centavos <= 0) {
        error.textContent = "Ingresa un monto mayor que cero.";
        montoInput.focus();
        return;
    }
    if (centavos > Math.round(saldoPendiente * 100)) {
        error.textContent = `El abono no puede superar el saldo pendiente de $${fmtMoney(saldoPendiente)}.`;
        montoInput.focus();
        return;
    }

    const formulario = new FormData();
    formulario.append("monto", (centavos / 100).toFixed(2));
    formulario.append("metodo_pago", document.getElementById("carteraAbonoMetodo").value);
    const comprobante = document.getElementById("carteraAbonoComprobante").files[0];
    if (comprobante) formulario.append("comprobante", comprobante);
    error.textContent = "";
    boton.disabled = true;
    try {
        const data = await api("POST", `/cartera/${cuentaId}/abonos`, formulario);
        cerrarModalAbonoCarteraAdmin(false);
        toast(`Abono registrado · Saldo: $${fmtMoney(data.saldo_pendiente)}`, "success");
        await renderCartera();
        document.querySelector(`[data-factura-id="${cuentaId}"]`)?.focus();
        await verReciboAbonoAdmin(cuentaId, data.abono_id);
    } catch (e) {
        error.textContent = e.message;
        toast(e.message, "error");
    } finally {
        if (boton.isConnected) boton.disabled = false;
    }
}

async function reversarAbonoAdmin(cuentaId, abonoId) {
    if (!confirm("El abono se conservará en el historial y su monto volverá al saldo pendiente. ¿Continuar?")) return;
    const motivo = prompt("Motivo del reverso (obligatorio, mínimo 5 caracteres):");
    if (motivo === null) return;
    try {
        await api("POST", `/cartera/${cuentaId}/abonos/${abonoId}/reversar`, { motivo });
        toast("Abono reversado; el historial conserva el registro original", "success");
        await renderCartera();
    } catch (e) {
        toast(e.message, "error");
    }
}

function abrirSeguimientoAdmin(cuentaId) {
    const cuenta = _carteraCuentas.find(item => Number(item.id) === cuentaId);
    if (!cuenta) return;
    _carteraCuentaSeguimiento = cuentaId;
    document.getElementById("seguimientoCuentaTitulo").textContent =
        `Registrar contacto — ${cuenta.cliente_nombre}`;
    document.getElementById("seguimientoCarteraForm").reset();
    document.getElementById("seguimientoTelefono").value = cuenta.cliente_telefono || "";
    document.getElementById("seguimientoCarteraOverlay").classList.remove("hidden");
}

async function guardarSeguimientoCarteraAdmin(event) {
    event.preventDefault();
    if (!_carteraCuentaSeguimiento) return;
    const body = {
        resultado: document.getElementById("seguimientoResultado").value,
        canal: document.getElementById("seguimientoCanal").value,
        notas: document.getElementById("seguimientoNotas").value.trim(),
        proxima_fecha: document.getElementById("seguimientoProximaFecha").value,
        telefono: document.getElementById("seguimientoTelefono").value.trim(),
    };
    try {
        await api("POST", `/cartera/${_carteraCuentaSeguimiento}/seguimientos`, body);
        document.getElementById("seguimientoCarteraOverlay").classList.add("hidden");
        toast("Seguimiento registrado", "success");
        await renderCartera();
    } catch (e) {
        toast(e.message, "error");
    }
}

function etiquetaResultadoSeguimiento(resultado) {
    return ({
        contactado: "Contactado",
        promesa_pago: "Prometió pagar",
        sin_compromiso: "Sin compromiso",
        no_responde: "No responde",
        numero_incorrecto: "Número incorrecto",
    })[resultado] || resultado;
}

function etiquetaCanalSeguimiento(canal) {
    return ({ llamada: "Llamada", whatsapp: "WhatsApp", presencial: "Presencial", otro: "Otro" })[canal] || canal;
}

async function importarCarteraAdmin(event) {
    event.preventDefault();
    const archivo = document.getElementById("carteraArchivoAdmin").files[0];
    if (!archivo) return;
    const resultado = document.getElementById("carteraImportResultado");
    resultado.textContent = "Validando e importando archivo…";
    const formulario = new FormData();
    formulario.append("archivo", archivo);
    try {
        const response = await fetch(`${API}/cartera/importar`, {
            method: "POST",
            headers: { Authorization: `Bearer ${_token}` },
            body: formulario,
        });
        const data = await response.json();
        if (!response.ok) {
            const detalles = (data.errores || []).map(e => `Fila ${e.fila}: ${e.error}`).join(" · ");
            throw new Error([data.error, detalles].filter(Boolean).join(" — "));
        }
        const aviso = data.vencimientos_asignados
            ? ` ${data.vencimientos_asignados} fila(s) quedaron con vencimiento a 30 días.`
            : "";
        toast(`${data.message}.${aviso}`, "success");
        cerrarModalCarteraAdmin("modalImportarCarteraOverlay");
        await renderCartera();
        document.getElementById("carteraImportarBtn")?.focus();
    } catch (e) {
        resultado.textContent = e.message;
        resultado.style.color = "var(--danger)";
        toast(e.message, "error");
    }
}

async function descargarPlantillaCarteraAdmin() {
    try {
        const response = await fetch(`${API}/cartera/plantilla`, {
            headers: { Authorization: `Bearer ${_token}` },
        });
        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || "No se pudo descargar la plantilla");
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement("a");
        enlace.href = url;
        enlace.download = "plantilla_cartera.csv";
        enlace.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
        toast(e.message, "error");
    }
}

async function editarCuotasAdmin(cuentaId) {
    const cuenta = _carteraCuentas.find(c => Number(c.id) === cuentaId);
    if (!cuenta) return;
    _carteraCuentaEditar = cuentaId;
    document.getElementById("cuotasEditarTitulo").textContent = `Editar cuotas — ${cuenta.cliente_nombre}`;
    const contenedor = document.getElementById("cuotasEditorAdmin");
    contenedor.innerHTML = (cuenta.cuotas || []).map(q => filaCuotaEditorAdmin(q)).join("");
    actualizarResumenCuotasAdmin();
    document.getElementById("modalCuotasOverlay").classList.remove("hidden");
}

function filaCuotaEditorAdmin(cuota = {}) {
    const abonado = Number(cuota.abonado || 0);
    const fecha = cuota.fecha_iso || fechaLocalAdmin(new Date(Date.now() + 30 * 86400000));
    const fila = document.createElement("div");
    fila.className = "form-row cuota-editor-row";
    fila.dataset.id = cuota.id || "";
    fila.dataset.abonado = String(abonado);
    fila.style.marginBottom = "8px";
    fila.innerHTML = `
      <label><span class="form-label">Monto (abonado: $${fmtMoney(abonado)})</span>
        <input class="inp cuota-editor-monto" type="number" min="${Math.max(0.01, abonado)}" step="0.01" value="${cuota.monto || ""}" required oninput="actualizarResumenCuotasAdmin()">
      </label>
      <div style="display:flex;gap:6px;align-items:end;">
        <label style="flex:1;"><span class="form-label">Vencimiento</span>
          <input class="inp cuota-editor-fecha" type="date" value="${fecha}" required>
        </label>
        ${abonado === 0 ? `<button class="btn btn-danger btn-sm" type="button" aria-label="Eliminar cuota" onclick="this.closest('.cuota-editor-row').remove();actualizarResumenCuotasAdmin()">Quitar</button>` : ""}
      </div>`;
    return fila.outerHTML;
}

function agregarCuotaEditorAdmin() {
    document.getElementById("cuotasEditorAdmin").insertAdjacentHTML("beforeend", filaCuotaEditorAdmin());
    actualizarResumenCuotasAdmin();
}

function actualizarResumenCuotasAdmin() {
    const cuenta = _carteraCuentas.find(c => Number(c.id) === _carteraCuentaEditar);
    if (!cuenta) return;
    const filas = [...document.querySelectorAll("#cuotasEditorAdmin .cuota-editor-row")];
    const asignado = filas.reduce((sum, fila) => {
        const monto = Number(fila.querySelector(".cuota-editor-monto").value) || 0;
        return sum + Math.max(0, monto - Number(fila.dataset.abonado));
    }, 0);
    const saldo = Number(cuenta.saldo_pendiente);
    const resumen = document.getElementById("cuotasEditorResumen");
    resumen.textContent = `Saldo pendiente: $${fmtMoney(saldo)} · Saldo asignado a cuotas: $${fmtMoney(asignado)}`;
    resumen.style.color = Math.abs(asignado - saldo) < 0.01 ? "var(--success)" : "var(--danger)";
}

async function guardarCuotasAdmin(event) {
    event.preventDefault();
    const cuotas = [...document.querySelectorAll("#cuotasEditorAdmin .cuota-editor-row")].map(fila => ({
        id: fila.dataset.id || null,
        monto: Number(fila.querySelector(".cuota-editor-monto").value),
        fecha_vencimiento: fila.querySelector(".cuota-editor-fecha").value,
    }));
    try {
        await api("PUT", `/cartera/${_carteraCuentaEditar}/cuotas`, { cuotas });
        cerrarDocumentoAdmin("modalCuotasOverlay");
        toast("Plan de cuotas actualizado sin cambiar el saldo", "success");
        await renderCartera();
    } catch (e) {
        toast(e.message, "error");
    }
}

async function verReciboAbonoAdmin(cuentaId, abonoId) {
    try {
        const { abono } = await api("GET", `/cartera/${cuentaId}/abonos/${abonoId}`);
        const origen = abono.origen === "venta" ? `Factura #${Number(abono.venta_id)}` : "Cartera anterior";
        const desglose = [
            ["Efectivo", abono.monto_efectivo],
            ["Tarjeta", abono.monto_tarjeta],
            ["Transferencia", abono.monto_transferencia],
        ].filter(([, monto]) => Number(monto) > 0)
            .map(([medio, monto]) => `${medio}: $${fmtMoney(monto)}`).join(" · ");
        document.getElementById("reciboAbonoContenido").innerHTML = `
          <div class="print-document" style="font-family:Arial,sans-serif;color:#111;">
            <h2 style="text-align:center;margin:0 0 4px;">COMPROBANTE DE ABONO</h2>
            <p style="text-align:center;margin:0 0 18px;">Recibo #${Number(abono.abono_id)}</p>
            <p><strong>Cliente:</strong> ${esc(abono.cliente_nombre)}</p>
            <p><strong>Número de cliente:</strong> ${Number(abono.cliente_numero)}</p>
            <p><strong>Cuenta:</strong> ${origen}</p>
            <p><strong>Fecha:</strong> ${esc(abono.fecha)}</p>
            <p><strong>Recibido por:</strong> ${esc(abono.cajero)}</p>
            <hr>
            <p><strong>Abono:</strong> $${fmtMoney(abono.monto)}</p>
            <p><strong>Medio de pago:</strong> ${esc(abono.metodo_pago)}</p>
            ${abono.metodo_pago === "mixto" && desglose ? `<p><strong>Desglose:</strong> ${esc(desglose)}</p>` : ""}
            <p><strong>Saldo anterior:</strong> $${fmtMoney(abono.saldo_antes)}</p>
            <p><strong>Saldo después del abono:</strong> $${fmtMoney(abono.saldo_despues)}</p>
            ${abono.revertido ? `<p style="color:#b91c1c;"><strong>REVERSADO:</strong> ${esc(abono.motivo_reversion)} · ${esc(abono.fecha_reversion)} · ${esc(abono.usuario_reversion)}</p>` : ""}
            ${abono.notas ? `<p><strong>Nota:</strong> ${esc(abono.notas)}</p>` : ""}
            <p style="text-align:center;margin-top:24px;">Gracias por su pago</p>
          </div>`;
        document.getElementById("modalReciboAbonoOverlay").classList.remove("hidden");
    } catch (e) {
        toast(e.message, "error");
    }
}

async function verComprobanteAbonoAdmin(cuentaId, abonoId) {
    const ventana = window.open("about:blank", "_blank");
    if (ventana) ventana.opener = null;
    try {
        const respuesta = await fetch(`${API}/cartera/${cuentaId}/abonos/${abonoId}/comprobante`, {
            headers: { Authorization: `Bearer ${_token}` },
        });
        if (respuesta.status === 401) {
            if (ventana) ventana.close();
            toast("Sesión expirada, inicia sesión nuevamente", "error");
            setTimeout(() => doLogout(true), 1500);
            return;
        }
        if (!respuesta.ok) {
            const error = await respuesta.json();
            throw new Error(error.error || `Error ${respuesta.status}`);
        }
        const url = URL.createObjectURL(await respuesta.blob());
        if (ventana) {
            ventana.location.replace(url);
        } else {
            const enlace = document.createElement("a");
            enlace.href = url;
            const tipo = respuesta.headers.get("Content-Type")?.split(";")[0];
            const extension = {
                "application/pdf": ".pdf",
                "image/png": ".png",
                "image/jpeg": ".jpg",
                "image/webp": ".webp",
            }[tipo] || "";
            enlace.download = `comprobante-abono-${abonoId}${extension}`;
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
        }
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
        if (ventana) ventana.close();
        toast(e.message, "error");
    }
}

function verEstadoCuentaAdmin(clienteId) {
    const cuentas = _carteraCuentas.filter(c => Number(c.cliente_id) === clienteId);
    if (!cuentas.length) return;
    const cliente = cuentas[0];
    const saldo = cuentas.reduce((sum, c) => sum + Number(c.saldo_pendiente), 0);
    const inicial = cuentas.reduce((sum, c) => sum + Number(c.total), 0);
    const abonado = inicial - saldo;
    document.getElementById("estadoCuentaContenido").innerHTML = `
      <div class="print-document" style="font-family:Arial,sans-serif;color:#111;">
        <h2 style="margin:0 0 4px;">ESTADO DE CUENTA</h2>
        <p><strong>Cliente:</strong> ${esc(cliente.cliente_nombre)} · <strong>Número:</strong> ${Number(cliente.cliente_numero)}</p>
        <p><strong>Fecha de consulta:</strong> ${hoyCarteraISO()}</p>
        <div style="display:flex;gap:24px;border-top:1px solid #aaa;border-bottom:1px solid #aaa;padding:8px 0;">
          <span>Saldo inicial: <strong>$${fmtMoney(inicial)}</strong></span>
          <span>Abonado: <strong>$${fmtMoney(abonado)}</strong></span>
          <span>Pendiente: <strong>$${fmtMoney(saldo)}</strong></span>
        </div>
        ${cuentas.map(c => `
          <section style="margin-top:14px;border-bottom:1px solid #ddd;padding-bottom:8px;">
            <strong>${c.origen === "venta" ? `Factura #${Number(c.venta_id)}` : "Cartera anterior"}</strong>
            <span> · Total $${fmtMoney(c.total)} · Abonado $${fmtMoney(Number(c.total) - Number(c.saldo_pendiente))} · Pendiente $${fmtMoney(c.saldo_pendiente)}</span>
            ${c.descripcion ? `<div>${esc(c.descripcion)}</div>` : ""}
            <div style="font-size:.82rem;margin-top:5px;">Cuotas: ${(c.cuotas || []).map(q => `#${Number(q.numero)} vence ${esc(q.vencimiento)}: $${fmtMoney(q.monto)} (abonado $${fmtMoney(q.abonado)})`).join(" · ") || "Sin cuotas"}</div>
            <div style="font-size:.82rem;margin-top:4px;">Abonos: ${(c.abonos || []).map(a => `${esc(a.fecha)} $${fmtMoney(a.monto)} (${esc(a.metodo_pago)})`).join(" · ") || "Sin abonos"}</div>
          </section>`).join("")}
      </div>`;
    document.getElementById("modalEstadoCuentaOverlay").classList.remove("hidden");
}

function cerrarDocumentoAdmin(overlayId) {
    const overlay = document.getElementById(overlayId);
    overlay.classList.add("hidden");
    overlay.classList.remove("print-document-overlay");
    document.body.classList.remove("printing-document");
}

function imprimirDocumentoAdmin(overlayId, tituloDocumento = null) {
    const tituloAnterior = document.title;
    document.getElementById(overlayId).classList.add("print-document-overlay");
    document.body.classList.add("printing-document");
    if (tituloDocumento) document.title = tituloDocumento;
    window.addEventListener("afterprint", () => {
        document.getElementById(overlayId).classList.remove("print-document-overlay");
        document.body.classList.remove("printing-document");
        document.title = tituloAnterior;
    }, { once: true });
    window.print();
}

// ═══════════════════════════════════════════════════════════════
// CLIENTES
// ═══════════════════════════════════════════════════════════════

async function renderClientes() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando clientes…");

    try {
        const respuesta = await api("GET", "/clientes");
        if (!Array.isArray(respuesta.clientes)) throw new Error("Respuesta inválida al cargar clientes");
        _clientes = respuesta.clientes;
        main.innerHTML = `
        <div>
          <div class="page-title">👥 Clientes</div>
          <div class="page-subtitle">${_clientes.length} cliente(s) registrado(s)</div>
        </div>
        <div class="table-wrap">
          <div class="table-toolbar">
            <input class="inp" id="clientesBuscarAdmin" placeholder="Buscar por nombre, número de cliente o teléfono…"
                   oninput="filtrarClientesAdmin(this.value)" style="max-width:340px;">
            <button class="btn btn-success btn-sm" onclick="abrirModalClienteAdmin()">+ Nuevo cliente</button>
          </div>
          <div id="clientesInfoAdmin" style="padding:0 12px 8px;color:var(--muted);font-size:.78rem;"></div>
          <table>
            <thead><tr>
              <th>N° cliente</th><th>Nombre</th><th>Teléfono</th>
              <th>Cuentas pendientes</th><th>Saldo pendiente</th><th>Acciones</th>
            </tr></thead>
            <tbody id="clientesTablaBody"></tbody>
          </table>
        </div>`;
        filtrarClientesAdmin("");
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function filtrarClientesAdmin(consulta) {
    const termino = String(consulta || "").trim().toLocaleLowerCase();
    const clientes = _clientes.filter(cliente =>
        [cliente.numero_cliente, cliente.nombre, cliente.telefono]
            .some(valor => String(valor || "").toLocaleLowerCase().includes(termino))
    );
    const tbody = document.getElementById("clientesTablaBody");
    const info = document.getElementById("clientesInfoAdmin");
    if (!tbody || !info) return;
    info.textContent = `${clientes.length} de ${_clientes.length} cliente(s)`;
    tbody.innerHTML = clientes.length ? clientes.map(cliente => `
      <tr>
        <td style="color:var(--muted);">${Number(cliente.numero_cliente)}</td>
        <td><strong>${esc(cliente.nombre)}</strong></td>
        <td>${cliente.telefono ? esc(cliente.telefono) : "—"}</td>
        <td>${Number(cliente.cuentas_pendientes || 0)} / ${Number(cliente.cuentas || 0)}</td>
        <td><strong>$${fmtMoney(cliente.saldo_pendiente)}</strong></td>
        <td>
          <div class="td-actions">
            <button class="btn btn-ghost btn-sm" onclick="abrirModalClienteAdmin(${Number(cliente.id)})" title="Editar">✏️</button>
            ${Number(cliente.cuentas) ? `<button class="btn btn-ghost btn-sm" onclick="abrirEstadoCuentaClienteAdmin(${Number(cliente.id)})" title="Ver estado de cuenta">📄</button>` : ""}
          </div>
        </td>
      </tr>`).join("") : `<tr><td colspan="6">${emptyState(termino ? "No se encontraron clientes" : "Aún no hay clientes registrados")}</td></tr>`;
}

function abrirModalClienteAdmin(id = null) {
    const form = document.getElementById("formClienteAdmin");
    form.reset();
    document.getElementById("clienteIdAdmin").value = "";
    const titulo = document.getElementById("modalClienteTitulo");
    if (id !== null) {
        const cliente = _clientes.find(item => Number(item.id) === Number(id));
        if (!cliente) return;
        titulo.textContent = "Editar cliente";
        document.getElementById("clienteIdAdmin").value = cliente.id;
        document.getElementById("clienteNombreAdmin").value = cliente.nombre;
        document.getElementById("clienteNumeroAsignadoAdmin").textContent = `Número asignado: ${Number(cliente.numero_cliente)}`;
        document.getElementById("clienteNumeroAsignadoAdmin").classList.remove("hidden");
        document.getElementById("clienteTelefonoAdmin").value = cliente.telefono || "";
    } else {
        titulo.textContent = "Nuevo cliente";
        document.getElementById("clienteNumeroAsignadoAdmin").classList.add("hidden");
    }
    document.getElementById("modalClienteOverlay").classList.remove("hidden");
    document.getElementById("clienteNombreAdmin").focus();
}

function cerrarModalClienteAdmin() {
    document.getElementById("modalClienteOverlay").classList.add("hidden");
}

async function guardarClienteAdmin(event) {
    event.preventDefault();
    const id = document.getElementById("clienteIdAdmin").value;
    const boton = document.getElementById("btnGuardarClienteAdmin");
    const payload = {
        nombre: document.getElementById("clienteNombreAdmin").value.trim(),
        telefono: document.getElementById("clienteTelefonoAdmin").value.trim(),
    };
    boton.disabled = true;
    try {
        const respuesta = await api(id ? "PUT" : "POST", id ? `/clientes/${id}` : "/clientes", payload);
        toast(
            id ? "Cliente actualizado" : `Cliente creado · número asignado ${respuesta.numero_cliente}`,
            "success",
        );
        cerrarModalClienteAdmin();
        await renderClientes();
    } catch (e) {
        toast(e.message, "error");
    } finally {
        boton.disabled = false;
    }
}

async function abrirEstadoCuentaClienteAdmin(clienteId) {
    try {
        const respuesta = await api("GET", "/cartera");
        if (!Array.isArray(respuesta.cuentas)) throw new Error("Respuesta inválida al cargar la cartera");
        _carteraCuentas = respuesta.cuentas;
        verEstadoCuentaAdmin(Number(clienteId));
    } catch (e) {
        toast(e.message, "error");
    }
}

// ═══════════════════════════════════════════════════════════════
// USUARIOS
// ═══════════════════════════════════════════════════════════════

async function renderUsuarios() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando usuarios…");

    try {
        _usuarios = await api("GET", "/usuarios");

        main.innerHTML = `
        <div>
          <div class="page-title">👤 Usuarios del sistema</div>
          <div class="page-subtitle">${_usuarios.length} usuario(s) registrado(s)</div>
        </div>

        <div class="table-wrap">
          <div class="table-toolbar">
            <span class="table-toolbar-title"></span>
            <button class="btn btn-success btn-sm" onclick="abrirModalUsuario()">+ Nuevo usuario</button>
          </div>
          <table>
            <thead><tr>
              <th>#</th><th>Nombre</th><th>Usuario</th><th>Rol</th>
              <th>Estado</th><th>Creado</th><th>Acciones</th>
            </tr></thead>
            <tbody>
              ${_usuarios.map(u => `
              <tr>
                <td style="color:var(--muted);">${u.id}</td>
                <td><strong>${u.nombre}</strong></td>
                <td style="font-family:monospace;font-size:.8rem;">${u.usuario}</td>
                <td><span class="badge ${u.rol==='admin' ? 'badge-blue' : 'badge-gray'}">${u.rol}</span></td>
                <td><span class="badge ${u.activo ? 'badge-green' : 'badge-red'}">${u.activo ? 'Activo' : 'Inactivo'}</span></td>
                <td style="color:var(--muted);font-size:.75rem;">${u.creado_en}</td>
                <td>
                  <div class="td-actions">
                    <button class="btn btn-ghost btn-sm" onclick="abrirModalUsuario(${u.id})" title="Editar">✏️</button>
                    ${u.id !== _usuario.id ? `
                    <button class="btn btn-ghost btn-sm" onclick="confirmarAccion(
                      '${u.activo ? 'Desactivar' : 'Reactivar'} usuario',
                      '¿${u.activo ? 'Desactivar' : 'Reactivar'} al usuario <strong>${esc(u.nombre)}</strong>?',
                      () => toggleUsuario(${u.id}, ${u.activo})
                    )" title="${u.activo ? 'Desactivar' : 'Reactivar'}">
                      ${u.activo ? '🗑️' : '♻️'}
                    </button>` : ''}
                  </div>
                </td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function abrirModalUsuario(id = null) {
    document.getElementById("formUsuario").reset();
    document.getElementById("usuId").value = "";

    const titulo  = document.getElementById("modalUsuarioTitulo");
    const pinHelp = document.getElementById("pinHelp");

    if (id) {
        const u = _usuarios.find(u => u.id === id);
        if (!u) return;
        titulo.textContent              = "Editar usuario";
        pinHelp.textContent             = "(dejar vacío para no cambiar)";
        document.getElementById("usuId").value      = u.id;
        document.getElementById("usuNombre").value  = u.nombre;
        document.getElementById("usuUsuario").value = u.usuario;
        document.getElementById("usuRol").value     = u.rol;
        document.getElementById("usuPin").required  = false;
    } else {
        titulo.textContent             = "Nuevo usuario";
        pinHelp.textContent            = "(requerido)";
        document.getElementById("usuPin").required = true;
    }
    document.getElementById("modalUsuarioOverlay").classList.remove("hidden");
    document.getElementById("usuNombre").focus();
}

function cerrarModalUsuario() {
    document.getElementById("modalUsuarioOverlay").classList.add("hidden");
}

async function guardarUsuario(e) {
    e.preventDefault();
    const id  = document.getElementById("usuId").value;
    const pin = document.getElementById("usuPin").value.trim();

    const payload = {
        nombre:  document.getElementById("usuNombre").value.trim(),
        usuario: document.getElementById("usuUsuario").value.trim(),
        rol:     document.getElementById("usuRol").value,
    };
    if (pin) payload.pin = pin;

    try {
        if (id) {
            await api("PUT", `/usuarios/${id}`, payload);
            toast("Usuario actualizado", "success");
        } else {
            if (!pin) { toast("El PIN es requerido para nuevos usuarios", "error"); return; }
            payload.pin = pin;
            await api("POST", "/usuarios", payload);
            toast("Usuario creado", "success");
        }
        cerrarModalUsuario();
        renderUsuarios();
    } catch (er) {
        toast(er.message, "error");
    }
}

async function toggleUsuario(id, activo) {
    try {
        if (activo) {
            await api("DELETE", `/usuarios/${id}`);
            toast("Usuario desactivado", "warning");
        } else {
            await api("PUT", `/usuarios/${id}`, { activo: true });
            toast("Usuario reactivado", "success");
        }
        renderUsuarios();
    } catch (e) {
        toast(e.message, "error");
    }
}

// ═══════════════════════════════════════════════════════════════
// CIERRES DE CAJA
// ═══════════════════════════════════════════════════════════════

async function renderCierres() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando cierres…");

    try {
        const cierres = await api("GET", "/cierres-caja");

        main.innerHTML = `
        <div>
          <div class="page-title">🏦 Cierres de Caja</div>
          <div class="page-subtitle">${cierres.length} cierre(s) registrado(s)</div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>#</th><th>Fecha</th><th>Cajero</th><th>Transacciones</th>
              <th>Efectivo</th><th>Tarjeta</th><th>Transfer.</th><th>Total general</th>
            </tr></thead>
            <tbody>
              ${cierres.length ? cierres.map(c => `
              <tr>
                <td style="color:var(--muted);">${c.id}</td>
                <td style="font-size:.78rem;">${c.fecha}</td>
                <td>${c.cajero}</td>
                <td style="text-align:center;">${c.total_transacciones}</td>
                <td>$${fmt(c.total_efectivo)}</td>
                <td>$${fmt(c.total_tarjeta)}</td>
                <td>$${fmt(c.total_transferencia)}</td>
                <td style="font-weight:800;color:var(--success);">$${fmt(c.total_general)}</td>
              </tr>`).join("") : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted);">Sin cierres registrados</td></tr>`}
            </tbody>
          </table>
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

// ═══════════════════════════════════════════════════════════════
// MODAL CONFIRMACIÓN GENÉRICA
// ═══════════════════════════════════════════════════════════════

let _confirmCallback = null;

function confirmarAccion(titulo, mensaje, callback) {
    document.getElementById("confirmTitulo").textContent  = titulo;
    document.getElementById("confirmMensaje").innerHTML   = mensaje;
    _confirmCallback = callback;
    document.getElementById("confirmOverlay").classList.remove("hidden");
    document.getElementById("btnConfirmOk").focus();
}

function cerrarConfirm() {
    document.getElementById("confirmOverlay").classList.add("hidden");
    _confirmCallback = null;
}

document.getElementById("btnConfirmOk")?.addEventListener("click", () => {
    cerrarConfirm();
    if (_confirmCallback) _confirmCallback();
});

// ═══════════════════════════════════════════════════════════════
// API HELPER
// ═══════════════════════════════════════════════════════════════

async function api(method, path, body = null) {
    const opts = {
        method,
        headers: { Authorization: `Bearer ${_token}` },
    };
    if (body instanceof FormData) {
        opts.body = body;
    } else if (body) {
        opts.headers["Content-Type"] = "application/json";
        opts.body = JSON.stringify(body);
    }
    const r    = await fetch(`${API}${path}`, opts);
    const data = await r.json();
    if (r.status === 401) {
        toast("Sesión expirada, inicia sesión nuevamente", "error");
        setTimeout(() => doLogout(true), 1500);
        throw new Error("No autorizado");
    }
    if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
    return data;
}

// ═══════════════════════════════════════════════════════════════
// UTILIDADES
// ═══════════════════════════════════════════════════════════════

function fmt(n) {
    return Number(n || 0).toLocaleString("es-CO", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function fmtMoney(n) {
    return Number(n || 0).toLocaleString("es-CO", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function esc(s) {
    return String(s || "").replace(/[&<>"']/g, c =>
        ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function fechaHoy() {
    return new Date().toLocaleDateString("es-CO", { weekday:"long", year:"numeric", month:"long", day:"numeric" });
}

function spinner(msg = "") {
    return `<div style="display:flex;align-items:center;gap:12px;padding:40px;color:var(--muted);">
              <span class="spin" style="font-size:1.4rem;">⚙️</span> ${msg}
            </div>`;
}

function emptyState(msg) {
    return `<div style="color:var(--muted);text-align:center;padding:20px;font-size:.82rem;">${msg}</div>`;
}

function errorState(msg) {
    return `<div style="color:var(--danger);padding:20px;">Error: ${msg}</div>`;
}

function toast(msg, tipo = "success") {
    const icons = { success: "✅", error: "❌", warning: "⚠️" };
    const el    = document.createElement("div");
    el.className = `toast-msg ${tipo}`;
    el.innerHTML = `<span>${icons[tipo] || "ℹ️"}</span><span>${msg}</span>`;
    document.getElementById("toastContainer").appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

function _actualizarDatalistCategorias(cats) {
    const dl = document.getElementById("catList");
    if (!dl) return;
    dl.innerHTML = cats.map(c => `<option value="${esc(c)}">`).join("");
}

// Escape cierra modales y el drawer de cartera.
document.addEventListener("keydown", e => {
    const drawerAbierto = document.getElementById("carteraDrawerOverlay")?.classList.contains("is-open");
    const adminDialogs = ["modalCotizacionPresupuestoOverlay", "carteraAbonoOverlay", "modalSaldoCarteraOverlay", "modalImportarCarteraOverlay"];
    const abierta = adminDialogs
        .map(id => document.getElementById(id))
        .find(modal => modal && !modal.classList.contains("hidden"));
    if (e.key === "Escape") {
        if (abierta?.id === "modalCotizacionPresupuestoOverlay") {
            cerrarCotizacionPresupuestoAdmin();
            return;
        }
        if (abierta?.id === "carteraAbonoOverlay") {
            cerrarModalAbonoCarteraAdmin();
            return;
        }
        if (drawerAbierto && !document.querySelector(".overlay:not(.hidden)")) {
            cerrarDrawerCarteraAdmin();
            return;
        }
        if (abierta) cerrarModalCarteraAdmin(abierta.id);
        else ["modalProductoOverlay","modalClienteOverlay","modalUsuarioOverlay","confirmOverlay","modalVentaOverlay"]
            .forEach(id => document.getElementById(id)?.classList.add("hidden"));
        return;
    }
    if (e.key !== "Tab" || !abierta) return;
    const controles = [...abierta.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(control => control.getClientRects().length > 0);
    if (!controles.length) return;
    const primero = controles[0];
    const ultimo = controles[controles.length - 1];
    if (e.shiftKey && document.activeElement === primero) {
        e.preventDefault();
        ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primero.focus();
    }
});

// También necesitamos agregar el endpoint /ventas/historial en pos.py para el módulo de ventas
// Por ahora redirige a ventas/hoy — en el próximo paso añadiremos paginación con rango de fechas.

// ── isoHoy: fecha actual en formato YYYY-MM-DD ────────────────
function isoHoy() {
    return new Date().toISOString().split("T")[0];
}

// ── renderVentas con filtros de fecha (reemplaza la versión placeholder) ──
// JS evalúa la última declaración de función — esta sobreescribe la anterior.
async function renderVentas(desde, hasta) {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando ventas…");

    if (!desde) desde = isoHoy();
    if (!hasta) hasta = isoHoy();

    try {
        const data = await api("GET", `/ventas/historial?desde=${desde}&hasta=${hasta}&per_page=100`);
        _ventas = data.ventas || [];
        const { resumen } = data;

        main.innerHTML =
            `<div>
              <div class="page-title">💰 Historial de ventas</div>
              <div class="page-subtitle">${_ventas.length} de ${resumen.total_ventas} venta(s)</div>
            </div>

            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:6px;font-size:.8rem;">
                <label style="color:var(--muted);">Desde</label>
                <input class="inp" style="width:150px;" type="date" id="ventaDesde" value="${desde}"
                       onchange="renderVentas(this.value,document.getElementById('ventaHasta').value)">
              </div>
              <div style="display:flex;align-items:center;gap:6px;font-size:.8rem;">
                <label style="color:var(--muted);">Hasta</label>
                <input class="inp" style="width:150px;" type="date" id="ventaHasta" value="${hasta}"
                       onchange="renderVentas(document.getElementById('ventaDesde').value,this.value)">
              </div>
              <button class="btn btn-ghost btn-sm"
                      onclick="renderVentas('${isoHoy()}','${isoHoy()}')">Hoy</button>
            </div>

            <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
              <div class="kpi-card accent">
                <div class="kpi-val">$${fmt(resumen.total_general)}</div>
                <div class="kpi-lbl">Total período</div>
              </div>
              <div class="kpi-card">
                <div class="kpi-val">${resumen.total_ventas}</div>
                <div class="kpi-lbl">Transacciones</div>
              </div>
              <div class="kpi-card">
                <div class="kpi-val">$${fmt(resumen.total_detal)}</div>
                <div class="kpi-lbl">Detal</div>
              </div>
              <div class="kpi-card yellow">
                <div class="kpi-val">$${fmt(resumen.total_mayoreo)}</div>
                <div class="kpi-lbl">Mayoreo</div>
              </div>
            </div>

            <div class="table-wrap">
              <div style="overflow-x:auto;">
              <table>
                <thead><tr>
                  <th>#</th><th>Fecha</th><th>Hora</th><th>Cajero</th>
                  <th>Tipo</th><th>Método</th><th>Total</th><th>Estado</th><th>Acciones</th>
                </tr></thead>
                <tbody id="ventasTbody"></tbody>
              </table>
              </div>
            </div>`;

        // Llenar tbody separado para evitar problemas con backticks anidados
        const tbody = document.getElementById("ventasTbody");
        if (!_ventas.length) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--muted);">Sin ventas en este período</td></tr>`;
        } else {
            tbody.innerHTML = _ventas.map(v => {
                const badgeTipo = v.tipo_venta === "mayoreo" ? "badge-yellow" : "badge-blue";
                const badgeEst  = v.anulada ? "badge-red" : "badge-green";
                const estTxt    = v.anulada ? "Anulada" : "Activa";
                const btnAnular = !v.anulada
                    ? `<button class="btn btn-ghost btn-sm" data-anular="${v.id}" title="Anular">❌</button>`
                    : "";
                return `<tr>
                  <td style="color:var(--muted);font-weight:700;">#${v.id}</td>
                  <td style="font-size:.78rem;">${v.fecha}</td>
                  <td style="font-size:.78rem;">${v.hora}</td>
                  <td>${v.cajero}</td>
                  <td><span class="badge ${badgeTipo}">${v.tipo_venta}</span></td>
                  <td style="font-size:.78rem;">${v.tipo_pago === "credito" ? "Crédito" : v.metodo_pago}</td>
                  <td style="font-weight:700;color:var(--success);">$${fmt(v.total)}</td>
                  <td><span class="badge ${badgeEst}">${estTxt}</span></td>
                  <td>
                    <div class="td-actions">
                      <button class="btn btn-ghost btn-sm" data-detalle="${v.id}" title="Ver detalle">🔍</button>
                      ${btnAnular}
                    </div>
                  </td>
                </tr>`;
            }).join("");

            // Event delegation para botones de la tabla
            tbody.addEventListener("click", (e) => {
                const btnD = e.target.closest("[data-detalle]");
                const btnA = e.target.closest("[data-anular]");
                if (btnD) verDetalleVenta(parseInt(btnD.dataset.detalle));
                if (btnA) {
                    const id = parseInt(btnA.dataset.anular);
                    confirmarAccion(
                        "Anular venta",
                        `¿Anular la venta <strong>#${id}</strong>? El stock será revertido.`,
                        () => anularVenta(id)
                    );
                }
            }, { once: true });
        }
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}
