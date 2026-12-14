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

