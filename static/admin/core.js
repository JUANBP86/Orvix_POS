// ═══════════════════════════════════════════════════════════════
// admin.js — Backoffice ORVIX POS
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
    } else {
        document.getElementById("loginUsuario").focus();
    }
});

// ═══════════════════════════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════════════════════════

function toggleLoginPin() {
    const pin = document.getElementById("loginPin");
    const boton = document.getElementById("toggleLoginPin");
    const visible = pin.type === "password";
    pin.type = visible ? "text" : "password";
    boton.textContent = visible ? "Ocultar" : "Ver";
    boton.setAttribute("aria-label", visible ? "Ocultar PIN" : "Mostrar PIN");
    boton.setAttribute("aria-pressed", String(visible));
}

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

