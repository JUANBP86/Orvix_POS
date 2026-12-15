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
        const metodo = ({
            efectivo: "Efectivo",
            transferencia: "Transferencia",
            mixto: "Mixto",
        })[venta.metodo_pago] || "—";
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
            const nombre   = escapeHtml(i.nombre.toUpperCase());
            return `<div style="margin-bottom:4px;">
                <div style="display:flex;justify-content:space-between;">
                    <span>${escapeHtml(String(i.cantidad))}x${escapeHtml(precio)} ${nombre}</span>
                    <span style="white-space:nowrap;margin-left:6px;">${escapeHtml(suma)}</span>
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

