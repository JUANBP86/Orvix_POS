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
    const callback = _confirmCallback;
    cerrarConfirm();
    if (callback) callback();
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

