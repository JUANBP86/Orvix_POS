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

// ── Catálogo de productos ─────────────────────────────────────
let _catalogoCompleto = [];

async function cargarCatalogo() {
    try {
        const r = await fetch(`${API}/productos`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) { logout(true); return; }
        _catalogoCompleto = await r.json();
        renderCatalogoCategorias();
        renderCatalogo(_catalogoCompleto);
    } catch (e) {
        toast("Error cargando catálogo: " + e.message, "error");
    }
}

function renderCatalogoCategorias() {
    const cats = [...new Set(_catalogoCompleto.map(p => p.categoria).filter(Boolean))].sort();
    const div  = document.getElementById("categorias");
    div.innerHTML = '<button class="cat-btn active" onclick="filtrarCat(\'\',this)">Todos</button>';
    cats.forEach(c => {
        const btn = document.createElement("button");
        btn.className = "cat-btn";
        btn.textContent = c;
        btn.onclick = function() { filtrarCat(c, this); };
        div.appendChild(btn);
    });
}

function filtrarCat(cat, btn) {
    document.querySelectorAll(".cat-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    const q = (document.getElementById("busquedaManual")?.value || "").trim().toLowerCase();
    let lista = cat ? _catalogoCompleto.filter(p => p.categoria === cat) : _catalogoCompleto;
    if (q) lista = lista.filter(p =>
        p.nombre.toLowerCase().includes(q) || (p.codigo_barras || "").includes(q)
    );
    renderCatalogo(lista);
}

function onBusquedaKeydown(e) {
    if (e.key === "Enter") {
        const val = e.target.value.trim();
        if (val) { buscarPorBarcode(val); e.target.value = ""; }
        return;
    }
    // Filtrar catálogo en tiempo real mientras escribe
    const q   = e.target.value.toLowerCase();
    const catBtn = document.querySelector(".cat-btn.active");
    const cat = (catBtn && catBtn.textContent !== "Todos") ? catBtn.textContent : "";
    let lista = cat ? _catalogoCompleto.filter(p => p.categoria === cat) : _catalogoCompleto;
    if (q) lista = lista.filter(p =>
        p.nombre.toLowerCase().includes(q) || (p.codigo_barras || "").includes(q)
    );
    renderCatalogo(lista);
}

function renderCatalogo(lista) {
    const grid = document.getElementById("productosGrid");
    if (!lista.length) {
        grid.innerHTML = '<div style="color:var(--muted);font-size:.82rem;padding:20px;grid-column:1/-1;">Sin resultados.</div>';
        return;
    }
    grid.innerHTML = lista.map(p => {
        const sinStock = p.stock_actual <= 0;
        const talla    = p.talla ? `<div class="prod-talla">Talla ${p.talla}${p.color ? ' · ' + p.color : ''}</div>` : '';
        return `<div class="prod-card ${sinStock ? 'sin-stock' : ''}"
                     data-barcode="${p.codigo_barras}">
            <div class="prod-cat">${p.categoria || ''}</div>
            <div class="prod-nombre">${p.nombre}</div>
            ${talla}
            <div class="prod-precios">
                <span class="prod-precio-detal">$${fmt(p.precio_detal)}</span>
                <span class="prod-precio-may">Mayoreo $${fmt(p.precio_mayoreo)} (×${p.cantidad_minima_mayoreo}+)</span>
            </div>
            <div class="prod-stock">Stock: ${p.stock_actual} ${p.unidad || ''}</div>
        </div>`;
    }).join("");

    // Event delegation seguro — sin onclick inline con strings
    grid.onclick = (e) => {
        const card = e.target.closest(".prod-card");
        if (card && !card.classList.contains("sin-stock")) {
            buscarPorBarcode(card.dataset.barcode);
        }
    };
}

// ═══════════════════════════════════════════════════════════════
// SCANNER HID (pistola de código de barras)
// ═══════════════════════════════════════════════════════════════
// La pistola envía los caracteres del código como keystrokes muy rápidos
// seguidos de Enter. Capturamos con un timer para distinguir del teclado humano.

function focusScanner() {
    const el = document.getElementById("scannerInput");
    if (el) el.focus();
}

function onScannerInput(e) {
    // Disparado por el input oculto cuando el scanner escribe en él
    const val = e.target.value.trim();
    if (!val) return;
    e.target.value = "";
    buscarPorBarcode(val);
}

async function buscarPorBarcode(codigo) {
    if (!codigo) return;
    try {
        const r = await fetch(`${API}/producto/barcode/${encodeURIComponent(codigo)}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) { logout(true); return; }
        if (r.status === 409) {
            const d = await r.json();
            toast(`Sin stock: ${d.producto?.nombre || codigo}`, "error");
            return;
        }
        if (!r.ok) {
            toast("Producto no encontrado: " + codigo, "error");
            return;
        }
        const prod = await r.json();
        agregarAlCarrito(prod);
    } catch (e) {
        toast("Error en scanner: " + e.message, "error");
    } finally {
        focusScanner();
    }
}

// También capturamos Enter en el input de búsqueda manual
function onBusquedaKeydown(e) {
    if (e.key === "Enter") {
        const val = e.target.value.trim();
        if (val) {
            buscarPorBarcode(val);
            e.target.value = "";
        }
    }
}

// ═══════════════════════════════════════════════════════════════
// TIPO DE VENTA
// ═══════════════════════════════════════════════════════════════

function setTipoVenta(tipo, btn) {
    tipoventa = tipo;
    document.querySelectorAll(".tipoventa-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    // Mostrar/ocultar banner informativo
    const banner = document.getElementById("tipoVentaBanner");
    if (banner) banner.style.display = tipo === "mayoreo" ? "block" : "none";
    // Recalcular precios del carrito según el nuevo tipo
    recalcularPreciosCarrito();
    renderCarrito();
}

function precioAplicado(prod, cantidad) {
    /** Devuelve precio_mayoreo si aplica, sino precio_detal */
    if (tipoventa === "mayoreo" && cantidad >= prod.cantidad_minima_mayoreo) {
        return parseFloat(prod.precio_mayoreo);
    }
    return parseFloat(prod.precio_detal);
}

function recalcularPreciosCarrito() {
    carrito = carrito.map(item => {
        const precio = precioAplicado(item, item.cantidad);
        return { ...item, precio_aplicado: precio, subtotal: precio * item.cantidad };
    });
}

// ═══════════════════════════════════════════════════════════════
// CARRITO
// ═══════════════════════════════════════════════════════════════

function agregarAlCarrito(prod) {
    const existente = carrito.find(i => i.producto_id === prod.id);

    if (existente) {
        const nuevaCantidad = existente.cantidad + 1;
        if (nuevaCantidad > prod.stock_actual) {
            toast(`Stock máximo: ${prod.stock_actual} uds`, "error");
            return;
        }
        existente.cantidad = nuevaCantidad;
        existente.precio_aplicado = precioAplicado(existente, nuevaCantidad);
        existente.subtotal = existente.precio_aplicado * nuevaCantidad;
    } else {
        const precio = precioAplicado(prod, 1);
        carrito.push({
            producto_id:            prod.id,
            nombre:                 prod.nombre,
            talla:                  prod.talla   || "",
            color:                  prod.color   || "",
            precio_detal:           parseFloat(prod.precio_detal),
            precio_mayoreo:         parseFloat(prod.precio_mayoreo),
            cantidad_minima_mayoreo: prod.cantidad_minima_mayoreo,
            stock_actual:           prod.stock_actual,
            precio_aplicado:        precio,
            cantidad:               1,
            subtotal:               precio,
        });
    }

    renderCarrito();
    toast(`${prod.nombre}${prod.talla ? " / " + prod.talla : ""} agregado`, "success");
}

function cambiarCantidad(prodId, delta) {
    const idx = carrito.findIndex(i => i.producto_id === prodId);
    if (idx === -1) return;

    const item        = carrito[idx];
    const nuevaCant   = item.cantidad + delta;

    if (nuevaCant <= 0) {
        carrito.splice(idx, 1);
    } else if (nuevaCant > item.stock_actual) {
        toast("Stock máximo alcanzado", "error");
        return;
    } else {
        item.cantidad       = nuevaCant;
        item.precio_aplicado = precioAplicado(item, nuevaCant);
        item.subtotal       = item.precio_aplicado * nuevaCant;
    }
    renderCarrito();
}

function quitarItem(prodId) {
    carrito = carrito.filter(i => i.producto_id !== prodId);
    renderCarrito();
}

function limpiarCarrito() {
    if (!carrito.length) return;
    if (!confirm("¿Limpiar el pedido?")) return;
    carrito = [];
    renderCarrito();
}

function renderCarrito() {
    const empty  = document.getElementById("carritoEmpty");
    const items  = document.getElementById("carritoItems");
    const badge  = document.getElementById("carritoBadge");
    const btnCob = document.getElementById("btnCobrar");
    const totalUds = carrito.reduce((s, i) => s + i.cantidad, 0);

    if (!carrito.length) {
        empty.classList.remove("hidden");
        items.classList.add("hidden");
        badge.classList.add("hidden");
        btnCob.disabled = true;
        actualizarTotales();
        return;
    }

    empty.classList.add("hidden");
    items.classList.remove("hidden");
    badge.classList.remove("hidden");
    badge.textContent = totalUds;
    btnCob.disabled   = false;

    items.innerHTML = carrito.map(item => {
        const esMayoreo = tipoventa === "mayoreo" && item.cantidad >= item.cantidad_minima_mayoreo;
        const etiqueta  = esMayoreo
            ? `<span class="badge-mayoreo">Mayoreo</span>`
            : `<span class="badge-detal">Detal</span>`;
        const talla = item.talla ? `<span class="item-talla">${item.talla}${item.color ? " · " + item.color : ""}</span>` : "";

        return `
        <div class="carrito-item">
            <div class="item-info">
                <div class="item-nombre">${item.nombre} ${talla}</div>
                <div class="item-precio-info">
                    ${etiqueta}
                    <span class="item-precio-unit">$${fmt(item.precio_aplicado)} c/u</span>
                    ${tipoventa === "mayoreo" && item.cantidad < item.cantidad_minima_mayoreo
                        ? `<span class="item-hint">Mayoreo desde ${item.cantidad_minima_mayoreo} uds</span>`
                        : ""}
                </div>
            </div>
            <div class="qty-controls">
                <button class="qty-btn del" onclick="cambiarCantidad(${item.producto_id}, -1)">−</button>
                <span class="qty-val">${item.cantidad}</span>
                <button class="qty-btn" onclick="cambiarCantidad(${item.producto_id}, 1)">+</button>
                <button class="qty-btn del" onclick="quitarItem(${item.producto_id})" title="Quitar">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:11px;height:11px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                </button>
            </div>
            <div class="item-subtotal">$${fmt(item.subtotal)}</div>
        </div>`;
    }).join("");

    actualizarTotales();
}

function actualizarTotales() {
    const subtotal  = carrito.reduce((s, i) => s + i.subtotal, 0);
    const descuento = parseFloat(document.getElementById("descuentoInput")?.value || 0);
    const total     = Math.max(0, subtotal - descuento);

    document.getElementById("subtotalVal").textContent = "$" + fmt(subtotal);
    document.getElementById("totalVal").textContent    = "$" + fmt(total);

    if (metodoPago === "efectivo" && tipoPago === "contado") calcularCambio();
    if (tipoPago === "credito") actualizarCuotas();
}

// ═══════════════════════════════════════════════════════════════
// MÉTODO DE PAGO
// ═══════════════════════════════════════════════════════════════

function setTipoPago(tipo, btn) {
    tipoPago = tipo;
    document.querySelectorAll(".tipo-pago-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    const credito = tipo === "credito";
    document.getElementById("creditoSection").classList.toggle("hidden", !credito);
    document.getElementById("efectivoSection").classList.toggle("hidden", credito || metodoPago !== "efectivo");
    document.querySelector(".carrito-footer")?.classList.toggle("credito-activo", credito);
    if (credito) actualizarCuotas();
    else calcularCambio();
}

function setMetodo(m, btn) {
    metodoPago = m;
    document.querySelectorAll(".metodo-btn:not(.tipo-pago-btn)").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    const sec = document.getElementById("efectivoSection");
    if (m === "efectivo" && tipoPago === "contado") {
        sec.classList.remove("hidden");
        calcularCambio();
    } else {
        sec.classList.add("hidden");
        document.getElementById("cambioRow").classList.add("hidden");
    }
}

function actualizarNumeroClienteCredito() {
    const numero = document.getElementById("clienteNumero").value.trim();
    if (numero === clienteNumeroConsultado) return;

    if (clienteDatosAutocompletados) {
        const nombre = document.getElementById("clienteNombre");
        const telefono = document.getElementById("clienteTelefono");
        if (nombre.value === clienteDatosAutocompletados.nombre) nombre.value = "";
        if (telefono.value === clienteDatosAutocompletados.telefono) telefono.value = "";
    }
    clienteNumeroConsultado = "";
    clienteDatosAutocompletados = null;
    document.getElementById("clienteBusquedaEstado").textContent = "";
}

async function buscarClienteCredito() {
    const campoNumero = document.getElementById("clienteNumero");
    const numero = campoNumero.value.trim();
    const estado = document.getElementById("clienteBusquedaEstado");
    const boton = document.getElementById("btnBuscarCliente");
    if (!numero || !/^\d+$/.test(numero) || Number(numero) <= 0) {
        estado.textContent = "Escribe un número de cliente válido.";
        campoNumero.focus();
        return;
    }

    boton.disabled = true;
    estado.textContent = "Buscando cliente…";
    try {
        const respuesta = await fetch(
            `${API}/clientes/buscar?numero=${encodeURIComponent(numero)}`,
            { headers: { Authorization: `Bearer ${token}` } },
        );
        if (respuesta.status === 401) { logout(true); return; }
        const data = await respuesta.json();
        if (campoNumero.value.trim() !== numero) return;
        if (respuesta.status === 404) {
            campoNumero.value = "";
            clienteNumeroConsultado = "";
            estado.textContent = "No se encontró. Deja el número vacío y se asignará uno nuevo al registrar.";
            return;
        }
        if (!respuesta.ok) throw new Error(data.error || "No se pudo buscar el cliente");
        if (!data.cliente || Number(data.cliente.numero_cliente) !== Number(numero)) {
            throw new Error("Respuesta inválida al buscar el cliente");
        }

        const nombre = document.getElementById("clienteNombre");
        const telefono = document.getElementById("clienteTelefono");
        nombre.value = data.cliente.nombre || "";
        telefono.value = data.cliente.telefono || "";
        clienteNumeroConsultado = numero;
        clienteDatosAutocompletados = { nombre: nombre.value, telefono: telefono.value };
        estado.textContent = `Cliente #${numero} encontrado; datos cargados.`;
    } catch (e) {
        if (campoNumero.value.trim() !== numero) return;
        estado.textContent = "No fue posible consultar el cliente.";
        toast(e.message, "error");
    } finally {
        boton.disabled = false;
    }
}

function agregarCuota() {
    const cont = document.getElementById("cuotasVenta");
    if (!cont) return;
    const numero = cont.children.length + 1;
    const fecha = new Date();
    fecha.setDate(fecha.getDate() + 30 * numero);
    const fechaTexto = fechaLocal(fecha);
    const row = document.createElement("div");
    row.style.cssText = "display:grid;grid-template-columns:1fr 1fr auto;gap:5px;";
    row.innerHTML = `
        <input type="number" min="0.01" step="0.01" class="inp cuota-monto"
               placeholder="Monto cuota ${numero}" data-auto="${numero === 1 ? "true" : "false"}"
               oninput="this.dataset.auto='false';actualizarCuotas()">
        <input type="date" class="inp cuota-fecha" value="${fechaTexto}">
        ${numero > 1 ? `<button type="button" class="btn-close" aria-label="Quitar cuota" onclick="this.parentElement.remove();actualizarCuotas()">✕</button>` : ""}
    `;
    cont.appendChild(row);
    actualizarCuotas();
}

function actualizarCuotas() {
    const cont = document.getElementById("cuotasVenta");
    if (!cont) return;
    const subtotal = carrito.reduce((s, i) => s + i.subtotal, 0);
    const descuento = parseFloat(document.getElementById("descuentoInput")?.value || 0);
    const total = Math.max(0, subtotal - descuento);
    const abono = parseFloat(document.getElementById("abonoInicial")?.value || 0);
    const saldo = Math.max(0, total - abono);
    const montos = [...cont.querySelectorAll(".cuota-monto")];
    if (montos.length === 1 && montos[0].dataset.auto === "true") {
        montos[0].value = saldo.toFixed(2);
    }
    const suma = montos.reduce((s, input) => s + (parseFloat(input.value) || 0), 0);
    const aviso = document.getElementById("cuotasAviso");
    aviso.textContent = `Saldo por cuotas: $${fmtMoney(saldo)} · Asignado: $${fmtMoney(suma)}`;
    aviso.style.color = Math.abs(suma - saldo) < 0.01 ? "var(--success)" : "var(--danger)";
}

function calcularCambio() {
    const recibido  = parseFloat(document.getElementById("efectivoRecibido")?.value || 0);
    const subtotal  = carrito.reduce((s, i) => s + i.subtotal, 0);
    const descuento = parseFloat(document.getElementById("descuentoInput")?.value || 0);
    const total     = Math.max(0, subtotal - descuento);
    const row       = document.getElementById("cambioRow");
    const val       = document.getElementById("cambioVal");
    const lbl       = document.getElementById("cambioLabel");

    if (recibido <= 0) { row.classList.add("hidden"); return; }

    row.classList.remove("hidden");
    if (recibido >= total) {
        lbl.textContent   = "Cambio";
        val.textContent   = "$" + fmt(recibido - total);
        val.className     = "cambio-val ok";
        row.className     = "cambio-row ok";
    } else {
        lbl.textContent   = "Falta";
        val.textContent   = "$" + fmt(total - recibido);
        val.className     = "cambio-val err";
        row.className     = "cambio-row err";
    }
}

// ═══════════════════════════════════════════════════════════════
// COBRAR
// ═══════════════════════════════════════════════════════════════

async function cobrar() {
    if (!carrito.length) return;

    if (tipoPago === "credito") {
        const campoNumero = document.getElementById("clienteNumero");
        const numeroIngresado = campoNumero.value.trim();
        if (numeroIngresado && numeroIngresado !== clienteNumeroConsultado) {
            toast("Busca y confirma el número del cliente antes de continuar.", "error");
            campoNumero.focus();
            return;
        }
        const camposCliente = [
            ["clienteNombre", "Ingresa el nombre del cliente."],
            ["clienteTelefono", "Ingresa el teléfono del cliente."],
        ];
        for (const [id, mensaje] of camposCliente) {
            const campo = document.getElementById(id);
            if (!campo.value.trim()) {
                toast(mensaje, "error");
                campo.focus();
                return;
            }
        }
    }

    const descuento  = parseFloat(document.getElementById("descuentoInput").value || 0);
    const montoRec   = metodoPago === "efectivo"
        ? parseFloat(document.getElementById("efectivoRecibido").value || 0)
        : null;
    const items = carrito.map(i => ({ producto_id: i.producto_id, cantidad: i.cantidad }));
    const cuerpo = {
        tipo_venta: tipoventa,
        tipo_pago: tipoPago,
        metodo_pago: metodoPago,
        monto_recibido: tipoPago === "contado" ? montoRec : null,
        descuento,
        items,
    };
    if (tipoPago === "credito") {
        cuerpo.cliente = {
            numero_cliente: clienteNumeroConsultado ? Number(clienteNumeroConsultado) : null,
            nombre: document.getElementById("clienteNombre").value.trim(),
            telefono: document.getElementById("clienteTelefono").value.trim(),
        };
        cuerpo.abono_inicial = parseFloat(document.getElementById("abonoInicial").value || 0);
        cuerpo.cuotas = [...document.querySelectorAll("#cuotasVenta .cuota-monto")].map((input) => ({
            monto: parseFloat(input.value || 0),
            fecha_vencimiento: input.parentElement.querySelector(".cuota-fecha").value,
        }));
    }

    const btn = document.getElementById("btnCobrar");
    btn.disabled   = true;
    btn.textContent = "Procesando...";

    try {
        const r = await fetch(`${API}/venta`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(cuerpo),
        });
        if (r.status === 401) { logout(true); return; }
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Error al registrar venta");

        const efectivoRecibido = tipoPago === "credito"
            ? parseFloat(document.getElementById("abonoInicial").value || 0)
            : montoRec;
        if (metodoPago === "efectivo" && efectivoRecibido > 0) {
            try {
                await enviarComandoCaja();
            } catch (e) {
                toast(`Venta registrada, pero no se pudo abrir la caja: ${e.message}`, "error");
            }
        }

        await mostrarTicket(data.venta_id, data.cambio);

        // Limpiar estado
        carrito = [];
        document.getElementById("descuentoInput").value    = "0";
        document.getElementById("efectivoRecibido").value  = "";
        document.getElementById("abonoInicial").value      = "0";
        document.getElementById("clienteNombre").value     = "";
        document.getElementById("clienteNumero").value     = "";
        document.getElementById("clienteTelefono").value   = "";
        clienteNumeroConsultado = "";
        clienteDatosAutocompletados = null;
        document.getElementById("clienteBusquedaEstado").textContent = "";
        document.getElementById("cuotasVenta").innerHTML   = "";
        agregarCuota();
        setTipoPago("contado", document.getElementById("tipoPagoContado"));
        renderCarrito();
        document.getElementById("cambioRow").classList.add("hidden");

    } catch (e) {
        toast(e.message, "error");
        btn.disabled   = false;
        btn.textContent = "Cobrar";
    }
}

// ═══════════════════════════════════════════════════════════════
// TICKET / RECIBO
// ═══════════════════════════════════════════════════════════════

async function mostrarTicket(ventaId, cambioVenta = 0, esCopia = false) {
    ticketEsCopia = esCopia;
    if (!esCopia) ticketOrigenCopia = null;
    try {
        const r = await fetch(`${API}/venta/${ventaId}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo cargar el recibo");
        const { venta, items } = data;

        // Número y cabecera
        document.getElementById("ticketNumero").textContent  = ventaId;
        document.getElementById("ticketCajero").textContent  = venta.cajero_nombre;
        document.getElementById("ticketTipo").textContent    = venta.tipo_venta === "mayoreo" ? "Al por mayor" : "Por prenda";
        const metodo = venta.metodo_pago.charAt(0).toUpperCase() + venta.metodo_pago.slice(1);
        document.getElementById("ticketMetodo").textContent = venta.tipo_pago === "credito"
            ? Number(venta.monto_recibido) > 0 ? `Crédito · abono inicial ${metodo}` : "Crédito · sin abono inicial"
            : `Contado · ${metodo}`;
        const clienteRow = document.getElementById("ticketClienteRow");
        clienteRow.style.display = venta.cliente_nombre ? "block" : "none";
        document.getElementById("ticketCliente").textContent = venta.cliente_nombre
            ? `${venta.cliente_nombre} · Cliente #${venta.cliente_numero}` : "";
        const saldoRow = document.getElementById("ticketSaldoRow");
        saldoRow.style.display = venta.tipo_pago === "credito" ? "block" : "none";
        document.getElementById("ticketAbono").textContent = fmtTicket(venta.monto_recibido || 0);
        document.getElementById("ticketSaldo").textContent = fmtTicket(venta.saldo_pendiente || 0);

        // Fecha con formato colombiano: DD-MM-YYYY HH:MM:SS
        document.getElementById("ticketFecha").textContent   = `No: ${ventaId}  ${venta.fecha}`;

        // Líneas de producto — formato: "CAN x PRECIO  DESCRIPCIÓN  SUMA"
        const totalArticulos = items.reduce((s, i) => s + i.cantidad, 0);
        document.getElementById("ticketArtics").textContent  = totalArticulos;

        document.getElementById("ticketLineas").innerHTML = items.map(i => {
            const precio   = fmtTicket(i.precio_unitario);
            const suma     = fmtTicket(i.subtotal);
            const nombre   = i.nombre.toUpperCase();
            return `<div style="margin-bottom:4px;">
                <div style="display:flex;justify-content:space-between;">
                    <span>${i.cantidad}x${precio} ${nombre}</span>
                    <span style="white-space:nowrap;margin-left:6px;">${suma}</span>
                </div>
            </div>`;
        }).join("");

        // Subtotal, descuento, total
        document.getElementById("ticketSubtotal").textContent  = fmtTicket(venta.subtotal);
        document.getElementById("ticketTotal").textContent     = fmtTicket(venta.total);

        const descRow = document.getElementById("ticketDescuentoRow");
        if (venta.descuento > 0) {
            document.getElementById("ticketDescuento").textContent = `-${fmtTicket(venta.descuento)}`;
            descRow.style.display = "flex";
        } else {
            descRow.style.display = "none";
        }

        // Cambio
        const cambioRow = document.getElementById("ticketCambioRow");
        const cambio = cambioVenta === null ? Number(venta.cambio || 0) : Number(cambioVenta || 0);
        if (venta.metodo_pago === "efectivo" && cambio > 0) {
            document.getElementById("ticketCambio").textContent = fmtTicket(cambio);
            cambioRow.style.display = "flex";
        } else {
            cambioRow.style.display = "none";
        }

        document.getElementById("ticketCopiaLabel").style.display = esCopia ? "block" : "none";
        document.getElementById("ticketImprimirBtn").textContent = esCopia ? "🖨️ Reimprimir copia" : "🖨️ Imprimir";
        document.getElementById("ticketCerrarBtn").textContent = esCopia ? "Volver al historial" : "+ Nueva venta";
        document.getElementById("ticketOverlay").classList.remove("hidden");
        document.getElementById("btnCobrar").disabled    = false;
        document.getElementById("btnCobrar").textContent = "Cobrar";
        if (esCopia) document.getElementById("ticketImprimirBtn").focus();

    } catch (e) {
        toast(e.message || "No se pudo cargar el recibo", "error");
        cerrarTicket();
    }
}

function cerrarTicket() {
    document.getElementById("ticketOverlay").classList.add("hidden");
    document.getElementById("ticketAcciones").style.display = "flex";
    const origen = ticketEsCopia ? ticketOrigenCopia : null;
    ticketEsCopia = false;
    ticketOrigenCopia = null;
    if (origen?.isConnected) origen.focus();
    else focusScanner();
}

function fechaLocal(fecha) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, "0");
    const dia = String(fecha.getDate()).padStart(2, "0");
    return `${anio}-${mes}-${dia}`;
}

function imprimirTicket() {
    window.print();
}

function abrirHistorialRecibos() {
    const hoy = fechaLocal(new Date());
    historialRecibosTrigger = document.activeElement;
    const desde = document.getElementById("reciboDesde");
    const hasta = document.getElementById("reciboHasta");
    if (!desde.value) desde.value = hoy;
    if (!hasta.value) hasta.value = hoy;
    document.getElementById("historialRecibosOverlay").classList.remove("hidden");
    document.getElementById("reciboBuscarNumero").focus();
    buscarHistorialRecibos(null, 1);
}

function cerrarHistorialRecibos() {
    document.getElementById("historialRecibosOverlay").classList.add("hidden");
    if (historialRecibosTrigger?.isConnected) historialRecibosTrigger.focus();
    else focusScanner();
    historialRecibosTrigger = null;
}

function mantenerFocoHistorialRecibos(event) {
    if (event.key !== "Tab") return;
    const dialogo = event.currentTarget;
    const controles = [...dialogo.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(control => control.getClientRects().length > 0);
    if (!controles.length) return;
    const primero = controles[0];
    const ultimo = controles[controles.length - 1];
    if (event.shiftKey && document.activeElement === primero) {
        event.preventDefault();
        ultimo.focus();
    } else if (!event.shiftKey && document.activeElement === ultimo) {
        event.preventDefault();
        primero.focus();
    }
}

async function buscarHistorialRecibos(event, pagina = 1) {
    event?.preventDefault();
    const desde = document.getElementById("reciboDesde").value;
    const hasta = document.getElementById("reciboHasta").value;
    const numero = document.getElementById("reciboBuscarNumero").value.trim();
    const estado = document.getElementById("reciboHistorialEstado");
    const tbody = document.getElementById("reciboHistorialFilas");
    const paginaLabel = document.getElementById("reciboHistorialPagina");
    document.getElementById("reciboHistorialAnterior").disabled = true;
    document.getElementById("reciboHistorialSiguiente").disabled = true;
    paginaLabel.textContent = "";
    estado.textContent = "";
    tbody.replaceChildren();

    if (numero && !/^\d+$/.test(numero)) {
        estado.textContent = "Ingresa un número de venta válido.";
        return;
    }
    if (!numero && (!desde || !hasta || desde > hasta)) {
        estado.textContent = "Selecciona un rango de fechas válido.";
        return;
    }

    const parametros = new URLSearchParams({
        page: String(pagina),
        per_page: String(recibosPorPagina),
    });
    if (numero) parametros.set("venta_id", numero);
    else {
        parametros.set("desde", desde);
        parametros.set("hasta", hasta);
    }

    estado.textContent = "Buscando recibos…";
    try {
        const respuesta = await fetch(`${API}/ventas/recibos?${parametros.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await respuesta.json();
        if (respuesta.status === 401) {
            logout(true);
            return;
        }
        if (!respuesta.ok) throw new Error(data.error || "No se pudo consultar el historial");

        data.ventas.forEach(venta => {
            const fila = document.createElement("tr");
            const celdas = [
                `#${venta.id}`,
                `${venta.fecha} ${venta.hora}`,
                venta.cajero,
                venta.tipo_venta === "mayoreo" ? "Mayoreo" : "Detal",
            ];
            celdas.forEach((valor, indice) => {
                const celda = document.createElement("td");
                celda.textContent = valor;
                if (indice === 0) celda.className = "receipt-number";
                fila.appendChild(celda);
            });
            const total = document.createElement("td");
            total.className = "receipt-total";
            total.textContent = `$${fmt(venta.total)}`;
            fila.appendChild(total);

            const accion = document.createElement("td");
            const boton = document.createElement("button");
            boton.type = "button";
            boton.className = "tbtn tbtn-receipts";
            boton.textContent = "Reimprimir copia";
            boton.setAttribute("aria-label", `Reimprimir copia de la venta ${venta.id}`);
            boton.addEventListener("click", () => imprimirCopiaRecibo(venta.id));
            accion.appendChild(boton);
            fila.appendChild(accion);
            tbody.appendChild(fila);
        });

        paginaHistorialRecibos = data.page;
        const totalPaginas = Math.max(1, Math.ceil(data.total / data.per_page));
        estado.textContent = data.total
            ? `${data.total} venta(s) activa(s) encontradas.`
            : "No se encontraron ventas activas con esos datos.";
        paginaLabel.textContent = `Página ${data.page} de ${totalPaginas}`;
        document.getElementById("reciboHistorialAnterior").disabled = data.page <= 1;
        document.getElementById("reciboHistorialSiguiente").disabled = data.page >= totalPaginas;
    } catch (e) {
        estado.textContent = e.message;
    }
}

function cambiarPaginaRecibos(delta) {
    buscarHistorialRecibos(null, paginaHistorialRecibos + delta);
}

function imprimirCopiaRecibo(ventaId) {
    ticketOrigenCopia = document.activeElement;
    mostrarTicket(Number(ventaId), null, true);
}

// ═══════════════════════════════════════════════════════════════
// PRESUPUESTOS (POS)
// ═══════════════════════════════════════════════════════════════

function abrirPresupuestosPos() {
    document.getElementById("presupuestoPosOverlay").classList.remove("hidden");
    volverListadoPresupuestosPos();
    buscarPresupuestosPos();
}

function cerrarPresupuestoPos() {
    document.getElementById("presupuestoPosOverlay").classList.add("hidden");
    focusScanner();
}

function volverListadoPresupuestosPos() {
    document.getElementById("presupuestoPosFormulario").classList.add("hidden");
    document.getElementById("presupuestoPosListado").classList.remove("hidden");
}

async function buscarPresupuestosPos() {
    const buscar = document.getElementById("presupuestoPosBuscar")?.value.trim() || "";
    const estado = document.getElementById("presupuestoPosEstado")?.value || "";
    const params = new URLSearchParams({ per_page: "100" });
    if (buscar) params.set("buscar", buscar);
    if (estado) params.set("estado", estado);
    const estadoTexto = document.getElementById("presupuestoPosEstadoTexto");
    const filas = document.getElementById("presupuestoPosFilas");
    estadoTexto.textContent = "Cargando…";
    filas.innerHTML = "";
    try {
        const r = await fetch(`${API}/presupuestos?${params}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudieron cargar los presupuestos");
        filas.innerHTML = (data.presupuestos || []).map(p => `
          <tr>
            <td class="receipt-number">${esc(p.numero)}</td>
            <td>${esc(p.cliente_nombre || "Sin identificar")}</td>
            <td>${esc(p.vigencia_hasta || "Sin límite")}</td>
            <td class="receipt-total">$${fmt(p.total)}</td>
            <td>${esc(p.estado)}</td>
            <td>
              ${p.estado === "borrador"
                ? `<button class="tbtn tbtn-receipts" type="button" onclick="editarPresupuestoPos(${Number(p.id)})">Editar</button>`
                : `<button class="tbtn tbtn-receipts" type="button" onclick="verPresupuestoPos(${Number(p.id)})">Ver</button>`}
            </td>
          </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:20px;">No hay presupuestos</td></tr>`;
        estadoTexto.textContent = `${data.total} presupuesto(s)`;
    } catch (e) {
        estadoTexto.textContent = e.message;
    }
}

function abrirFormularioPresupuestoPos(presupuestoId = null) {
    document.getElementById("presupuestoPosListado").classList.add("hidden");
    document.getElementById("presupuestoPosFormulario").classList.remove("hidden");
    document.getElementById("presupuestoPosId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("presupuestoPosFormulario").reset();
    document.getElementById("presupuestoPosId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("presupuestoPosLineas").innerHTML = "";
    agregarLineaPresupuestoPos();
    if (presupuestoId) editarPresupuestoPos(presupuestoId);
}

function agregarLineaPresupuestoPos(datos = null) {
    const contenedor = document.getElementById("presupuestoPosLineas");
    const linea = document.createElement("div");
    linea.style.cssText = "display:grid;grid-template-columns:minmax(180px,2fr) 90px 110px auto;gap:8px;align-items:center;";
    linea.innerHTML = `
      <select class="inp presupuesto-pos-producto" onchange="calcularPresupuestoPos()">
        <option value="">Selecciona un producto</option>
        ${_catalogoCompleto.map(p => `<option value="${Number(p.id)}">${esc(p.nombre)} · $${fmt(p.precio_detal)}</option>`).join("")}
      </select>
      <input class="inp presupuesto-pos-cantidad" type="number" min="1" step="1" value="${datos?.cantidad || 1}" oninput="calcularPresupuestoPos()">
      <input class="inp presupuesto-pos-descuento" type="number" min="0" step="0.01" value="${datos?.descuento || 0}" oninput="calcularPresupuestoPos()">
      <button class="btn-limpiar" type="button" style="width:auto;margin:0;" onclick="this.parentElement.remove();calcularPresupuestoPos()">Eliminar</button>`;
    contenedor.appendChild(linea);
    if (datos?.producto_id) linea.querySelector(".presupuesto-pos-producto").value = String(datos.producto_id);
    calcularPresupuestoPos();
}

function calcularPresupuestoPos() {
    const tipo = document.getElementById("presupuestoPosTipo").value;
    let subtotal = 0;
    document.querySelectorAll("#presupuestoPosLineas > div").forEach(linea => {
        const producto = _catalogoCompleto.find(p => Number(p.id) === Number(linea.querySelector(".presupuesto-pos-producto").value));
        if (!producto) return;
        const cantidad = Math.max(0, Number(linea.querySelector(".presupuesto-pos-cantidad").value || 0));
        const descuento = Math.max(0, Number(linea.querySelector(".presupuesto-pos-descuento").value || 0));
        const mayor = tipo === "mayoreo" && cantidad >= Number(producto.cantidad_minima_mayoreo);
        const precio = mayor ? Number(producto.precio_mayoreo) : Number(producto.precio_detal);
        subtotal += Math.max(0, precio * cantidad - descuento);
    });
    const descuento = Math.max(0, Number(document.getElementById("presupuestoPosDescuento").value || 0));
    document.getElementById("presupuestoPosTotal").textContent = `$${fmt(Math.max(0, subtotal - descuento))}`;
}

async function verPresupuestoPos(presupuestoId) {
    try {
        const r = await fetch(`${API}/presupuestos/${presupuestoId}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo cargar el presupuesto");
        const p = data.presupuesto;
        const items = data.items.map(i =>
            `<div class="ticket-linea"><span class="ticket-desc">${esc(i.nombre_snapshot)} × ${i.cantidad}</span><span class="ticket-monto">$${fmt(i.subtotal)}</span></div>`
        ).join("");
        document.getElementById("ticketOverlay").classList.remove("hidden");
        document.getElementById("ticketAcciones").style.display = "none";
        document.getElementById("ticketCopiaLabel").style.display = "none";
        document.getElementById("ticketNumero").textContent = p.numero;
        document.getElementById("ticketCajero").textContent = p.creado_por || "";
        document.getElementById("ticketTipo").textContent = p.tipo_venta === "mayoreo" ? "Mayoreo" : "Por prenda";
        document.getElementById("ticketMetodo").textContent = `Presupuesto · ${p.estado}`;
        document.getElementById("ticketClienteRow").style.display = p.cliente_nombre ? "block" : "none";
        document.getElementById("ticketCliente").textContent = p.cliente_nombre
            ? `${p.cliente_nombre} · Cliente #${p.cliente_numero}` : "";
        document.getElementById("ticketSaldoRow").style.display = "none";
        document.getElementById("ticketLineas").innerHTML = items;
        document.getElementById("ticketSubtotal").textContent = fmt(p.subtotal);
        document.getElementById("ticketTotal").textContent = fmt(p.total);
        document.getElementById("ticketArtics").textContent = data.items.reduce((sum, i) => sum + Number(i.cantidad), 0);
        document.getElementById("ticketDescuentoRow").style.display = Number(p.descuento) > 0 ? "flex" : "none";
        document.getElementById("ticketDescuento").textContent = `-${fmt(p.descuento)}`;
        document.getElementById("ticketCambioRow").style.display = "none";
        document.getElementById("ticketFecha").textContent = `Vigencia: ${p.vigencia_hasta || "Sin límite"}`;
    } catch (e) {
        toast(e.message, "error");
    }
}

async function editarPresupuestoPos(presupuestoId) {
    document.getElementById("presupuestoPosListado").classList.add("hidden");
    document.getElementById("presupuestoPosFormulario").classList.remove("hidden");
    document.getElementById("presupuestoPosId").value = String(presupuestoId);
    document.getElementById("presupuestoPosLineas").innerHTML = "";
    try {
        const r = await fetch(`${API}/presupuestos/${presupuestoId}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo cargar el presupuesto");
        const p = data.presupuesto;
        document.getElementById("presupuestoPosTipo").value = p.tipo_venta;
        document.getElementById("presupuestoPosVigencia").value = p.vigencia_hasta || "";
        document.getElementById("presupuestoPosDescuento").value = p.descuento;
        document.getElementById("presupuestoPosNotas").value = p.notas || "";
        data.items.forEach(item => agregarLineaPresupuestoPos({
            producto_id: item.producto_id,
            cantidad: item.cantidad,
            descuento: item.descuento_linea,
        }));
    } catch (e) {
        toast(e.message, "error");
    }
}

async function guardarPresupuestoPos(event) {
    event.preventDefault();
    const id = document.getElementById("presupuestoPosId").value;
    const items = [...document.querySelectorAll("#presupuestoPosLineas > div")].map(linea => ({
        producto_id: Number(linea.querySelector(".presupuesto-pos-producto").value),
        cantidad: Number(linea.querySelector(".presupuesto-pos-cantidad").value),
        descuento: Number(linea.querySelector(".presupuesto-pos-descuento").value || 0),
    })).filter(item => item.producto_id > 0);
    if (!items.length) {
        toast("Agrega al menos un producto", "error");
        return;
    }
    const body = {
        tipo_venta: document.getElementById("presupuestoPosTipo").value,
        vigencia_hasta: document.getElementById("presupuestoPosVigencia").value || null,
        descuento: Number(document.getElementById("presupuestoPosDescuento").value || 0),
        notas: document.getElementById("presupuestoPosNotas").value.trim(),
        items,
    };
    try {
        const r = await fetch(`${API}/presupuestos${id ? `/${id}` : ""}`, {
            method: id ? "PUT" : "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "No se pudo guardar el presupuesto");
        toast(id ? "Presupuesto actualizado" : "Presupuesto creado", "success");
        volverListadoPresupuestosPos();
        buscarPresupuestosPos();
    } catch (e) {
        toast(e.message, "error");
    }
}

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
