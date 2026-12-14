// ═══════════════════════════════════════════════════════════════
// RESUMEN DEL DÍA
// ═══════════════════════════════════════════════════════════════

async function verResumen() {
    const overlay = document.getElementById("resumenOverlay");
    const cont    = document.getElementById("resumenContenido");
    cont.innerHTML = "<p style='color:#6b7280;text-align:center;padding:20px'>Cargando...</p>";
    overlay.classList.remove("hidden");

    try {
        const r = await fetch(`${API}/ventas/hoy`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) { logout(true); return; }
        const { resumen, ultimas, top_productos } = await r.json();

        cont.innerHTML = `
        <!-- KPIs -->
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-val">${resumen.total_ventas}</div>
                <div class="kpi-lbl">Ventas</div>
            </div>
            <div class="kpi-card accent">
                <div class="kpi-val">$${fmt(resumen.total_general)}</div>
                <div class="kpi-lbl">Recaudado hoy</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-val">$${fmt(resumen.total_detal)}</div>
                <div class="kpi-lbl">Detal</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-val">$${fmt(resumen.total_mayoreo)}</div>
                <div class="kpi-lbl">Mayoreo</div>
            </div>
        </div>

        <!-- Métodos de pago -->
        <div class="resumen-section">
            <div class="resumen-fila"><span>💵 Efectivo</span><strong>$${fmt(resumen.efectivo)}</strong></div>
            <div class="resumen-fila"><span>💳 Tarjeta</span><strong>$${fmt(resumen.tarjeta)}</strong></div>
            <div class="resumen-fila"><span>📱 Transferencia</span><strong>$${fmt(resumen.transferencia)}</strong></div>
        </div>

        <!-- Top productos -->
        ${top_productos.length ? `
        <div class="resumen-titulo">Top productos hoy</div>
        <div class="resumen-section">
            ${top_productos.map(p => `
            <div class="resumen-fila">
                <span>${p.nombre}</span>
                <span><strong>${p.unidades} uds</strong> · $${fmt(p.total)}</span>
            </div>`).join("")}
        </div>` : ""}

        <!-- Últimas ventas -->
        <div class="resumen-titulo">Últimas ventas</div>
        <div class="resumen-section">
            ${ultimas.length ? ultimas.map(v => `
            <div class="resumen-fila">
                <span>#${v.id} · ${v.hora} <span class="badge-tipo">${v.tipo_venta}</span> ${v.tipo_pago === "credito" ? `<span class="badge-tipo">crédito</span>` : ""}</span>
                <strong style="color:#22c55e">$${fmt(v.total)}</strong>
            </div>`).join("") : `<div style="color:#6b7280;text-align:center;padding:12px">Sin ventas hoy</div>`}
        </div>`;
    } catch (e) {
        cont.innerHTML = `<p style="color:#ef4444">Error: ${e.message}</p>`;
    }
}

// ═══════════════════════════════════════════════════════════════
// CIERRE DE CAJA
// ═══════════════════════════════════════════════════════════════

async function mostrarCierre() {
    const overlay = document.getElementById("cierreOverlay");
    const cont    = document.getElementById("cierreResumen");
    const boton   = document.getElementById("btnConfirmarCierre");
    if (cierreEnProceso) return;
    cierreElementoEnfocado = document.activeElement;
    cont.innerHTML = "<p style='color:#6b7280;text-align:center;padding:12px'>Cargando...</p>";
    document.getElementById("cierreNotas").value = "";
    document.getElementById("cierreAlcance").textContent =
        `Este resumen corresponde a ${usuario.nombre}. Solo incluye sus ventas de contado y abonos registrados hoy; no representa una apertura de turno.`;
    boton.disabled = true;
    overlay.classList.remove("hidden");

    try {
        const r = await fetch(`${API}/cierre-caja/resumen`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) {
            logout(true);
            return;
        }
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo cargar el resumen de cierre");
        const { resumen } = data;
        cont.innerHTML = `
        <div class="resumen-section" style="font-size:0.82rem">
            <div class="resumen-fila"><span>Operaciones contabilizadas</span><strong>${resumen.total_transacciones}</strong></div>
            <div class="resumen-fila"><span>💵 Efectivo</span><span>$${fmt(resumen.total_efectivo)}</span></div>
            <div class="resumen-fila"><span>💳 Tarjeta</span><span>$${fmt(resumen.total_tarjeta)}</span></div>
            <div class="resumen-fila"><span>📱 Transferencia</span><span>$${fmt(resumen.total_transferencia)}</span></div>
            <div class="resumen-fila" style="font-weight:800;font-size:1rem;padding-top:8px;border-top:1px solid #e2e8f0">
                <span>Total a registrar</span>
                <span style="color:#22c55e">$${fmt(resumen.total_general)}</span>
            </div>
        </div>`;
        document.getElementById("cierreNotas").focus();
    } catch (e) {
        cont.innerHTML = `<p style="color:#ef4444">Error: ${e.message}</p>`;
    } finally {
        if (!cierreEnProceso && document.getElementById("cierreOverlay").classList.contains("hidden") === false) {
            boton.disabled = false;
        }
    }
}

function cerrarModalCierre() {
    if (cierreEnProceso) return;
    document.getElementById("cierreOverlay").classList.add("hidden");
    if (cierreElementoEnfocado?.isConnected) cierreElementoEnfocado.focus();
    cierreElementoEnfocado = null;
}

async function confirmarCierre() {
    if (cierreEnProceso) return;
    cierreEnProceso = true;
    const boton = document.getElementById("btnConfirmarCierre");
    boton.disabled = true;
    boton.textContent = "Registrando cierre…";
    const notas = document.getElementById("cierreNotas").value.trim();
    try {
        const r = await fetch(`${API}/cierre-caja`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ notas }),
        });
        if (r.status === 401) {
            logout(true);
            return;
        }
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo registrar el cierre");
        document.getElementById("cierreOverlay").classList.add("hidden");
        toast(`Cierre #${data.cierre_id} registrado para ${usuario.nombre}. Cerrando sesión…`, "success");
        logout(true);
    } catch (e) {
        toast("Error en cierre: " + e.message, "error");
        cierreEnProceso = false;
        boton.disabled = false;
        boton.textContent = "Registrar cierre y salir";
    }
}

