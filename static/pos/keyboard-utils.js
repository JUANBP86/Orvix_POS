// ═══════════════════════════════════════════════════════════════
// ATAJOS DE TECLADO GLOBALES
// ═══════════════════════════════════════════════════════════════

function onKeyDown(e) {
    const posVisible = !document.getElementById("posScreen").classList.contains("hidden");
    const loginVisible = !document.getElementById("loginScreen").classList.contains("hidden");

    // Login: Enter para confirmar
    if (loginVisible && e.key === "Enter") { doLogin(); return; }

    if (!posVisible) return;

    // Escape cierra modales abiertos
    if (e.key === "Escape") {
        cerrarModalCierre();
        const ticketAbierto = !document.getElementById("ticketOverlay").classList.contains("hidden");
        if (ticketAbierto) cerrarTicket();
        document.getElementById("resumenOverlay")?.classList.add("hidden");
        const presupuestoAbierto = !document.getElementById("presupuestoPosOverlay").classList.contains("hidden");
        if (presupuestoAbierto) cerrarPresupuestoPos();
        const historialAbierto = !document.getElementById("historialRecibosOverlay").classList.contains("hidden");
        if (historialAbierto) cerrarHistorialRecibos();
        else if (!ticketAbierto) focusScanner();
        return;
    }

    // F2 → cobrar
    if (e.key === "F2" && carrito.length) { cobrar(); return; }

    // Si el foco está en un input/textarea no hacemos nada más
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    // Cualquier caracter alfanumérico redirige al scanner input
    if (e.key.length === 1) focusScanner();
}

// ═══════════════════════════════════════════════════════════════
// UTILIDADES
// ═══════════════════════════════════════════════════════════════

function fmt(n) {
    return Number(n || 0).toLocaleString("es-CO", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    });
}

function esc(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function fmtMoney(n) {
    return Number(n || 0).toLocaleString("es-CO", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

/** Formato para el ticket impreso: 2.046.000,00 */
function fmtTicket(n) {
    return Number(n || 0).toLocaleString("es-CO", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }) + " $";
}

function toast(msg, tipo = "success") {
    const c  = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className  = `toast-msg ${tipo}`;
    const icon = tipo === "success"
        ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px;flex-shrink:0"><path d="M20 6L9 17l-5-5"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px;flex-shrink:0"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12" y2="16"/></svg>`;
    el.innerHTML = `${icon}<span>${msg}</span>`;
    c.appendChild(el);
    setTimeout(() => el.remove(), 3200);
}
