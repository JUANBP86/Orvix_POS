// ═══════════════════════════════════════════════════════════════
// pos.js — Lógica del POS (tienda de ropa)
// ═══════════════════════════════════════════════════════════════

// ── API base ──────────────────────────────────────────────────
const API = window.location.protocol === "file:"
    ? (localStorage.getItem("pos_api") || "http://localhost:5050/api/pos")
    : window.location.origin + "/api/pos";

// ── Estado global ─────────────────────────────────────────────
let token      = localStorage.getItem("pos_token")   || null;
let usuario    = JSON.parse(localStorage.getItem("pos_usuario") || "null");
let carrito    = [];          // [{ producto_id, nombre, talla, color, precio_detal, precio_mayoreo,
                              //    cantidad_minima_mayoreo, precio_aplicado, cantidad, subtotal }]
let tipoventa  = "detal";     // "detal" | "mayoreo"
let tipoPago   = "contado";   // "contado" | "credito"
let metodoPago = "efectivo";
let clienteNumeroConsultado = "";
let clienteDatosAutocompletados = null;
let scanBuffer = "";          // buffer del scanner HID
let scanTimer  = null;
let cierreEnProceso = false;
let logoutEnProceso = false;
let cierreElementoEnfocado = null;
let paginaHistorialRecibos = 1;
const recibosPorPagina = 50;
let historialRecibosTrigger = null;
let ticketEsCopia = false;
let ticketOrigenCopia = null;

// ── Init ──────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
    document.getElementById("topbarActions")?.addEventListener("click", manejarAccionHeader);
    document.getElementById("historialRecibosOverlay")?.addEventListener("keydown", mantenerFocoHistorialRecibos);
    document.getElementById("btnConfirmarCierre")?.addEventListener("click", confirmarCierre);
    document.getElementById("cierreOverlay")?.addEventListener("click", event => {
        if (event.target === event.currentTarget) cerrarModalCierre();
    });
    document.getElementById("btnCerrarModalCierre")?.addEventListener("click", cerrarModalCierre);
    document.getElementById("btnCancelarCierre")?.addEventListener("click", cerrarModalCierre);
    if (token && usuario) {
        mostrarPOS();
    } else {
        document.getElementById("loginUsuario").focus();
    }
    // Captura global de teclas: scanner HID + atajos
    document.addEventListener("keydown", onKeyDown);
    agregarCuota();
});

function manejarAccionHeader(event) {
    const boton = event.target.closest("button[data-action]");
    if (!boton) return;

    switch (boton.dataset.action) {
        case "summary":
            verResumen();
            break;
        case "receipt-history":
            abrirHistorialRecibos();
            break;
        case "presupuesto":
            abrirPresupuestosPos();
            break;
        case "open-drawer":
            abrirCaja();
            break;
        case "backoffice":
            abrirBackoffice();
            break;
        case "close-register":
            mostrarCierre();
            break;
        case "logout":
            logout();
            break;
    }
}

// ═══════════════════════════════════════════════════════════════
// LOGIN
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

    if (!usr || !pin) { err.textContent = "Usuario y PIN son requeridos"; return; }

    const btn = document.getElementById("btnLogin");
    btn.disabled = true;
    btn.innerHTML = '<svg class="spin" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px;display:inline-block;vertical-align:middle;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Verificando...';

    try {
        const r = await fetch(`${API}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ usuario: usr, pin }),
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Credenciales incorrectas");

        token   = data.token;
        usuario = data.usuario;
        localStorage.setItem("pos_token",   token);
        localStorage.setItem("pos_usuario", JSON.stringify(usuario));
        mostrarPOS();
    } catch (e) {
        err.textContent = e.message;
        document.getElementById("loginPin").value = "";
        document.getElementById("loginPin").focus();
    } finally {
        btn.disabled = false;
        btn.innerHTML = "Ingresar";
    }
}

async function logout(forzar = false) {
    if (logoutEnProceso) return;
    if (!forzar && !confirm("¿Cerrar sesión?")) return;
    logoutEnProceso = true;
    const tokenParaRevocar = token;
    token = null; usuario = null; carrito = [];
    localStorage.removeItem("pos_token");
    localStorage.removeItem("pos_usuario");
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_usuario");
    document.getElementById("posScreen").classList.add("hidden");
    document.getElementById("loginScreen").classList.remove("hidden");
    document.getElementById("resumenOverlay").classList.add("hidden");
    document.getElementById("historialRecibosOverlay").classList.add("hidden");
    document.getElementById("cierreOverlay").classList.add("hidden");
    document.getElementById("cierreNotas").value = "";
    cierreEnProceso = false;
    cierreElementoEnfocado = null;
    document.getElementById("loginUsuario").value = "";
    document.getElementById("loginPin").value = "";
    document.getElementById("loginError").textContent = "";
    document.getElementById("loginUsuario").focus();
    if (tokenParaRevocar) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
            const respuesta = await fetch(`${API}/logout`, {
                method: "POST",
                headers: { Authorization: `Bearer ${tokenParaRevocar}` },
                signal: controller.signal,
            });
            if (!respuesta.ok && respuesta.status !== 401) {
                toast("Sesión cerrada en este navegador, pero no se pudo revocar en el servidor.", "warning");
            }
        } catch {
            toast("Sesión cerrada en este navegador, pero no se pudo revocar en el servidor.", "warning");
        } finally {
            clearTimeout(timeout);
        }
    }
    logoutEnProceso = false;
}

// ═══════════════════════════════════════════════════════════════
// POS PRINCIPAL
// ═══════════════════════════════════════════════════════════════

async function mostrarPOS() {
    document.getElementById("loginScreen").classList.add("hidden");
    document.getElementById("posScreen").classList.remove("hidden");
    document.getElementById("userNombre").textContent = usuario.nombre;
    const etiquetaRol = usuario.rol === "admin" ? "Administrador" : "Cajero";
    const userRole = document.getElementById("userRol");
    userRole.textContent = etiquetaRol;
    const nombreNormalizado = usuario.nombre.trim().toLocaleLowerCase();
    userRole.hidden = usuario.rol === "admin"
        ? ["admin", "administrador"].includes(nombreNormalizado)
        : nombreNormalizado === "cajero";
    document.getElementById("backofficeBtn").classList.toggle("hidden", usuario.rol !== "admin");

    renderCarrito();
    await cargarCatalogo();
    setTimeout(() => focusScanner(), 300);
}

function abrirBackoffice() {
    if (!usuario || usuario.rol !== "admin" || !token) return;
    localStorage.setItem("admin_token", token);
    localStorage.setItem("admin_usuario", JSON.stringify(usuario));
    window.location.href = "/admin";
}

async function enviarComandoCaja(permitirSeleccion = false) {
    if (!navigator.usb) {
        throw new Error("WebUSB no está disponible. Abra el POS en Chrome o Edge desde localhost o una dirección HTTPS.");
    }

    let impresora = (await navigator.usb.getDevices()).find(d =>
        d.configuration?.interfaces?.some(i =>
            i.alternates?.some(a => a.interfaceClass === 7)
        )
    );

    if (!impresora && permitirSeleccion) {
        impresora = await navigator.usb.requestDevice({
            filters: [{ classCode: 7 }],
        });
    }
    if (!impresora) {
        throw new Error("No hay una impresora USB autorizada. Use «Abrir cajón» y seleccione una impresora compatible.");
    }

    if (!impresora.opened) {
        await impresora.open();
    }
    if (!impresora.configuration) {
        await impresora.selectConfiguration(1);
    }

    let endpoint = null;
    let interfaceNumber = null;
    for (const iface of impresora.configuration.interfaces) {
        for (const alternate of iface.alternates) {
            if (alternate.interfaceClass === 7) {
                const salida = alternate.endpoints.find(e =>
                    e.direction === "out" && e.type === "bulk"
                );
                if (salida) {
                    endpoint = salida.endpointNumber;
                    interfaceNumber = iface.interfaceNumber;
                    break;
                }
            }
        }
        if (endpoint !== null) break;
    }
    if (endpoint === null || interfaceNumber === null) {
        throw new Error("No se encontró una salida USB compatible");
    }

    await impresora.claimInterface(interfaceNumber);
    try {
        const comando = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
        const resultado = await impresora.transferOut(endpoint, comando);
        if (resultado.status !== "ok") {
            throw new Error("La impresora rechazó la orden");
        }
    } finally {
        await impresora.releaseInterface(interfaceNumber);
    }
}

async function abrirCaja() {
    try {
        await enviarComandoCaja(true);
        toast("Pulso USB enviado al cajón. Esto no abre un turno ni registra saldo inicial.", "success");
    } catch (e) {
        if (e.name === "NotFoundError") {
            toast("No seleccionaste una impresora USB; no se envió ninguna orden.", "warning");
            return;
        }
        if (e.name === "SecurityError") {
            toast("El navegador bloqueó el acceso USB. Permite el dispositivo y usa Chrome/Edge en localhost o HTTPS.", "error");
            return;
        }
        toast(e.message || "No fue posible abrir la caja", "error");
    }
}

