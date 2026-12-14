// ═══════════════════════════════════════════════════════════════
// VENTAS
// ═══════════════════════════════════════════════════════════════

function etiquetaMetodoVentaAdmin(metodo) {
    return ({
        efectivo: "Efectivo",
        transferencia: "Transferencia",
        mixto: "Mixto",
    })[metodo] || "—";
}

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
                <td>${v.tipo_pago === 'credito' ? 'Crédito' : etiquetaMetodoVentaAdmin(v.metodo_pago)}</td>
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
          <span>💳 ${venta.tipo_pago === 'credito' ? 'A crédito' : `Contado · ${etiquetaMetodoVentaAdmin(venta.metodo_pago)}`}</span>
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
                  <td style="font-size:.78rem;">${v.tipo_pago === "credito" ? "Crédito" : etiquetaMetodoVentaAdmin(v.metodo_pago)}</td>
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
