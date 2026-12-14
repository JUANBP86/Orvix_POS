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
          <div class="kpi-card green"><div class="kpi-val">$${fmt(data.utilidad)}</div><div class="kpi-lbl">Utilidad estimada</div></div>
          <div class="kpi-card"><div class="kpi-val">${fmtMoney(data.margen)}%</div><div class="kpi-lbl">Margen estimado</div></div>
          <div class="kpi-card"><div class="kpi-val">$${fmt(r.credito)}</div><div class="kpi-lbl">Ventas a crédito</div></div>
        </div>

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
            [esc(c.categoria), c.ventas, c.unidades, `$${fmt(c.total)}`, `$${fmt(c.utilidad)}`
          ]))}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
          ${tablaReporte("🏆 Más vendidos", ["Producto","Referencia","Unidades","Total","Utilidad"], data.mas_vendidos.map(p =>
            [esc(p.nombre), esc(p.referencia || "—"), p.unidades, `$${fmt(p.total)}`, `$${fmt(p.utilidad)}`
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

