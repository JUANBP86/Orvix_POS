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

