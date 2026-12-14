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

