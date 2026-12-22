// ═══════════════════════════════════════════════════════════════
// PRESUPUESTOS
// ═══════════════════════════════════════════════════════════════

let _presupuestoProductos = [];
let _presupuestoClientes = [];

async function renderPresupuestos() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando presupuestos…");
    try {
        await cargarCatPresupuestos();
        const data = await api("GET", "/presupuestos?per_page=100");
        pintarPresupuestos(data);
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

async function cargarCatPresupuestos() {
    const [productos, clientes] = await Promise.all([
        api("GET", "/productos?activo=1"),
        api("GET", "/clientes"),
    ]);
    _presupuestoProductos = productos.productos || productos || [];
    _presupuestoClientes = clientes.clientes || clientes || [];
}

async function buscarPresupuestos() {
    const estado = document.getElementById("presupuestoFiltroEstado")?.value || "";
    const buscar = document.getElementById("presupuestoBuscar")?.value.trim() || "";
    const params = new URLSearchParams({ per_page: "100" });
    if (estado) params.set("estado", estado);
    if (buscar) params.set("buscar", buscar);
    try {
        const data = await api("GET", `/presupuestos?${params}`);
        pintarPresupuestos(data);
    } catch (e) {
        toast(e.message, "error");
    }
}

function pintarPresupuestos(data) {
    const main = document.getElementById("mainContent");
    const rows = (data.presupuestos || []).map(p => {
        const estadoClase = {
            borrador: "badge-blue",
            aprobado: "badge-green",
            rechazado: "badge-red",
            vencido: "badge-yellow",
            convertido: "badge-green",
            anulado: "badge-red",
        }[p.estado] || "badge-blue";
        const puedeEditar = p.estado === "borrador";
        const puedeAprobar = p.estado === "borrador";
        const puedeConvertir = p.estado === "aprobado";
        return `<tr>
          <td style="font-weight:750;">${esc(p.numero)}</td>
          <td>${esc(p.cliente_nombre || "Sin identificar")}</td>
          <td>${p.creado_en ? esc(String(p.creado_en).replace("T"," ").slice(0,16)) : "—"}</td>
          <td>${p.vigencia_hasta ? esc(p.vigencia_hasta) : "Sin límite"}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:750;">$${fmt(p.total)}</td>
          <td><span class="badge ${estadoClase}">${esc(p.estado)}</span></td>
          <td>
            <div class="td-actions">
              <button class="btn btn-ghost btn-sm" type="button" aria-label="Ver cotización PDF" onclick="abrirCotizacionPresupuestoAdmin(${Number(p.id)})">Cotización</button>
              <button class="btn btn-ghost btn-sm" type="button" onclick="abrirDetallePresupuesto(${Number(p.id)})">Ver</button>
              ${puedeEditar ? `<button class="btn btn-ghost btn-sm" type="button" onclick="abrirModalPresupuesto(${Number(p.id)})">Editar</button>` : ""}
              ${puedeAprobar ? `<button class="btn btn-primary btn-sm" type="button" onclick="cambiarEstadoPresupuesto(${Number(p.id)},'aprobado')">Aprobar</button>` : ""}
              ${puedeConvertir ? `<button class="btn btn-primary btn-sm" type="button" onclick="abrirConvertirPresupuesto(${Number(p.id)},${Number(p.total)},${Number(p.cliente_id) || 0})">Convertir</button>` : ""}
              ${p.estado === "borrador" ? `<button class="btn btn-ghost btn-sm" type="button" onclick="cambiarEstadoPresupuesto(${Number(p.id)},'rechazado')">Rechazar</button>` : ""}
            </div>
          </td>
        </tr>`;
    }).join("");

    main.innerHTML = `
      <div>
        <div class="page-title">🧾 Presupuestos</div>
        <div class="page-subtitle">Cotizaciones, vigencia y conversión a venta</div>
      </div>
      <div class="table-wrap">
        <div class="table-toolbar">
          <span class="table-toolbar-title">Listado</span>
          <input id="presupuestoBuscar" class="inp" style="max-width:260px;" placeholder="Número, cliente o N° de cliente" value="${esc(document.getElementById("presupuestoBuscar")?.value || "")}" oninput="buscarPresupuestos()">
          <select id="presupuestoFiltroEstado" class="inp" style="width:auto;" onchange="buscarPresupuestos()">
            <option value="">Todos los estados</option>
            ${["borrador","aprobado","rechazado","vencido","convertido","anulado"].map(estado =>
                `<option value="${estado}" ${document.getElementById("presupuestoFiltroEstado")?.value === estado ? "selected" : ""}>${estado[0].toUpperCase()+estado.slice(1)}</option>`
            ).join("")}
          </select>
          <button class="btn btn-primary btn-sm" type="button" onclick="abrirModalPresupuesto()">+ Nuevo presupuesto</button>
        </div>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>Presupuesto</th><th>Cliente</th><th>Creado</th><th>Vigencia</th><th style="text-align:right;">Total</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>${rows || `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--muted);">No hay presupuestos</td></tr>`}</tbody>
          </table>
        </div>
      </div>`;
}

function fechaCotizacionPresupuesto(valor) {
    if (!valor) return "—";
    const texto = String(valor);
    const fecha = new Date(/^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T12:00:00` : texto);
    return Number.isNaN(fecha.getTime())
        ? texto
        : fecha.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" });
}

async function abrirCotizacionPresupuestoAdmin(presupuestoId) {
    try {
        const data = await api("GET", `/presupuestos/${presupuestoId}`);
        const presupuesto = data.presupuesto;
        const items = data.items || [];
        const numero = presupuesto.numero || `P-${Number(presupuestoId)}`;
        const filas = items.map(item => `
          <tr>
            <td><strong>${esc(item.nombre_snapshot)}</strong>
              ${item.codigo_snapshot ? `<span class="presupuesto-quote-item-code">Código: ${esc(item.codigo_snapshot)}</span>` : ""}
            </td>
            <td class="numeric">${Number(item.cantidad)}</td>
            <td class="numeric">$${fmtMoney(item.precio_unitario)}</td>
            <td class="numeric">$${fmtMoney(item.descuento_linea)}</td>
            <td class="numeric"><strong>$${fmtMoney(item.subtotal)}</strong></td>
          </tr>`).join("");
        const contenido = document.getElementById("presupuestoCotizacionContenido");
        contenido.dataset.numero = String(numero);
        contenido.innerHTML = `
          <article class="print-document presupuesto-quote-document">
            <header class="presupuesto-quote-header">
              <div class="presupuesto-quote-brand">ORVIX POS<small>COTIZACIONES</small></div>
              <div class="presupuesto-quote-title">
                <h1>COTIZACIÓN</h1>
                <strong>${esc(numero)}</strong>
              </div>
            </header>
            <div class="presupuesto-quote-meta">
              <div><span>Fecha de emisión</span><strong>${esc(fechaCotizacionPresupuesto(presupuesto.creado_en))}</strong></div>
              <div><span>Vigencia hasta</span><strong>${esc(fechaCotizacionPresupuesto(presupuesto.vigencia_hasta))}</strong></div>
              <div><span>Tipo de venta</span><strong>${presupuesto.tipo_venta === "mayoreo" ? "Mayoreo" : "Detal"}</strong></div>
            </div>
            <section class="presupuesto-quote-client">
              <span>Preparada para</span>
              <strong>${esc(presupuesto.cliente_nombre || "Cliente sin identificar")}</strong>
              <div class="presupuesto-quote-client-details">
                ${presupuesto.cliente_numero ? `Cliente #${Number(presupuesto.cliente_numero)}` : ""}
                ${presupuesto.cliente_telefono ? ` · Tel. ${esc(presupuesto.cliente_telefono)}` : ""}
                ${presupuesto.creado_por ? ` · Atendido por ${esc(presupuesto.creado_por)}` : ""}
              </div>
            </section>
            <table class="presupuesto-quote-table">
              <thead><tr><th>Producto</th><th class="numeric">Cant.</th><th class="numeric">Precio unitario</th><th class="numeric">Desc.</th><th class="numeric">Subtotal</th></tr></thead>
              <tbody>${filas || `<tr><td colspan="5">Sin productos</td></tr>`}</tbody>
            </table>
            <div class="presupuesto-quote-totals">
              <div class="presupuesto-quote-total-row"><span>Subtotal</span><strong>$${fmtMoney(presupuesto.subtotal)}</strong></div>
              <div class="presupuesto-quote-total-row"><span>Descuento global</span><strong>− $${fmtMoney(presupuesto.descuento)}</strong></div>
              <div class="presupuesto-quote-total-row presupuesto-quote-total-final"><span>Total cotizado</span><strong>$${fmtMoney(presupuesto.total)}</strong></div>
            </div>
            ${presupuesto.notas ? `<section class="presupuesto-quote-notes"><strong>Notas</strong><div>${esc(presupuesto.notas)}</div></section>` : ""}
            <p class="presupuesto-quote-terms">
              La disponibilidad de inventario se confirma al convertir la cotización en venta. Esta cotización no reserva existencias.
            </p>
          </article>`;
        document.getElementById("modalCotizacionPresupuestoOverlay").classList.remove("hidden");
        document.getElementById("btnImprimirCotizacionPresupuesto").focus();
    } catch (e) {
        toast(e.message, "error");
    }
}

function cerrarCotizacionPresupuestoAdmin() {
    cerrarDocumentoAdmin("modalCotizacionPresupuestoOverlay");
}

function imprimirCotizacionPresupuestoAdmin() {
    const numero = document.getElementById("presupuestoCotizacionContenido").dataset.numero || "cotizacion";
    const nombreArchivo = `Cotizacion-${numero}`.replace(/[^a-zA-Z0-9_-]+/g, "-");
    imprimirDocumentoAdmin("modalCotizacionPresupuestoOverlay", nombreArchivo);
}

function opcionesProductosPresupuesto() {
    return _presupuestoProductos.map(producto => {
        const stock = Math.max(0, Number(producto.stock_actual) || 0);
        const unidad = producto.unidad || "und";
        const disponibilidad = stock > 0 ? `${stock} ${unidad}` : "Sin stock";
        const codigo = producto.codigo_barras ? ` · ${esc(producto.codigo_barras)}` : "";
        return `<option value="${Number(producto.id)}">${esc(producto.nombre)} (${esc(disponibilidad)})${codigo}</option>`;
    }).join("");
}

async function abrirModalPresupuesto(presupuestoId = null) {
    const productoOptions = opcionesProductosPresupuesto();
    const clienteSelect = document.getElementById("presupuestoCliente");
    clienteSelect.innerHTML = `<option value="">Cliente sin identificar</option>` +
        _presupuestoClientes.map(c => `<option value="${Number(c.id)}">${esc(c.nombre)} · Cliente #${Number(c.numero_cliente)}</option>`).join("");
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("modalPresupuestoTitulo").textContent = presupuestoId ? "Editar presupuesto" : "Nuevo presupuesto";
    document.getElementById("formPresupuesto").reset();
    document.getElementById("presupuestoId").value = presupuestoId ? String(presupuestoId) : "";
    document.getElementById("presupuestoLineas").innerHTML = "";
    document.getElementById("presupuestoLineas").dataset.options = productoOptions;

    if (presupuestoId) {
        try {
            const data = await api("GET", `/presupuestos/${presupuestoId}`);
            const p = data.presupuesto;
            clienteSelect.value = p.cliente_id ? String(p.cliente_id) : "";
            document.getElementById("presupuestoTipo").value = p.tipo_venta;
            document.getElementById("presupuestoVigencia").value = p.vigencia_hasta || "";
            document.getElementById("presupuestoDescuento").value = p.descuento;
            document.getElementById("presupuestoNotas").value = p.notas || "";
            data.items.forEach(item => agregarLineaPresupuesto({
                producto_id: item.producto_id,
                cantidad: item.cantidad,
                descuento: item.descuento_linea,
            }));
            calcularTotalPresupuesto();
        } catch (e) {
            toast(e.message, "error");
            return;
        }
    } else {
        agregarLineaPresupuesto();
    }
    document.getElementById("modalPresupuestoOverlay").classList.remove("hidden");
    document.getElementById("presupuestoCliente").focus();
}

function cerrarModalPresupuesto() {
    document.getElementById("modalPresupuestoOverlay").classList.add("hidden");
}

function agregarLineaPresupuesto(datos = null) {
    const contenedor = document.getElementById("presupuestoLineas");
    const options = contenedor.dataset.options || opcionesProductosPresupuesto();
    const linea = document.createElement("div");
    linea.className = "presupuesto-linea presupuesto-line-grid";
    linea.innerHTML = `
      <select class="inp presupuesto-producto" aria-label="Producto" onchange="calcularTotalPresupuesto()">
        <option value="">Selecciona un producto</option>${options}
      </select>
      <span class="presupuesto-stock-status is-unselected" role="status">Selecciona producto</span>
      <input class="inp presupuesto-cantidad" type="number" min="1" step="1" value="${datos?.cantidad || 1}" aria-label="Cantidad" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-unit-price" aria-label="Precio unitario">—</span>
      <input class="inp presupuesto-descuento" type="number" min="0" step="0.01" value="${datos?.descuento || 0}" aria-label="Descuento de línea" oninput="calcularTotalPresupuesto()">
      <span class="presupuesto-line-subtotal" aria-label="Subtotal de línea">$0</span>
      <button class="btn btn-ghost btn-sm presupuesto-remove-line" type="button" aria-label="Eliminar línea" title="Eliminar línea" onclick="this.parentElement.remove();calcularTotalPresupuesto()">✕</button>`;
    contenedor.appendChild(linea);
    if (datos?.producto_id) linea.querySelector(".presupuesto-producto").value = String(datos.producto_id);
    calcularTotalPresupuesto();
}

function calcularTotalPresupuesto() {
    const tipo = document.getElementById("presupuestoTipo").value;
    const lineas = [...document.querySelectorAll("#presupuestoLineas .presupuesto-linea")];
    const cantidadesPorProducto = new Map();
    lineas.forEach(linea => {
        const productoId = Number(linea.querySelector(".presupuesto-producto").value);
        const cantidad = Math.max(0, Number(linea.querySelector(".presupuesto-cantidad").value || 0));
        if (productoId > 0) {
            cantidadesPorProducto.set(productoId, (cantidadesPorProducto.get(productoId) || 0) + cantidad);
        }
    });
    let subtotal = 0;
    lineas.forEach(linea => {
        const productoId = Number(linea.querySelector(".presupuesto-producto").value);
        const cantidad = Math.max(0, Number(linea.querySelector(".presupuesto-cantidad").value || 0));
        const descuentoLinea = Math.max(0, Number(linea.querySelector(".presupuesto-descuento").value || 0));
        const producto = _presupuestoProductos.find(p => Number(p.id) === productoId);
        const estadoStock = linea.querySelector(".presupuesto-stock-status");
        const precioElement = linea.querySelector(".presupuesto-unit-price");
        const subtotalElement = linea.querySelector(".presupuesto-line-subtotal");
        if (!producto) {
            estadoStock.className = "presupuesto-stock-status is-unselected";
            estadoStock.textContent = "Selecciona producto";
            precioElement.textContent = "—";
            subtotalElement.textContent = "$0";
            return;
        }
        const stock = Math.max(0, Number(producto.stock_actual) || 0);
        const unidad = producto.unidad || "und";
        const cantidadProducto = cantidadesPorProducto.get(productoId) || cantidad;
        if (stock <= 0) {
            estadoStock.className = "presupuesto-stock-status is-empty";
            estadoStock.textContent = `Sin stock (0 ${unidad})`;
        } else if (cantidadProducto > stock) {
            estadoStock.className = "presupuesto-stock-status is-insufficient";
            estadoStock.textContent = `Stock insuficiente (disp: ${stock} ${unidad}; solicitado: ${cantidadProducto})`;
        } else {
            estadoStock.className = "presupuesto-stock-status is-available";
            estadoStock.textContent = `En stock (${stock} ${unidad})`;
        }
        const mayor = tipo === "mayoreo" && cantidadProducto >= Number(producto.cantidad_minima_mayoreo);
        const precio = mayor ? Number(producto.precio_mayoreo) : Number(producto.precio_detal);
        const subtotalLinea = Math.max(0, precio * cantidad - descuentoLinea);
        precioElement.textContent = `$${fmtMoney(precio)}`;
        subtotalElement.textContent = `$${fmtMoney(subtotalLinea)}`;
        subtotal += subtotalLinea;
    });
    const descuento = Math.max(0, Number(document.getElementById("presupuestoDescuento").value || 0));
    document.getElementById("presupuestoSubtotal").textContent = `$${fmtMoney(subtotal)}`;
    document.getElementById("presupuestoDescuentoResumen").textContent = `$${fmtMoney(descuento)}`;
    document.getElementById("presupuestoTotal").textContent = `$${fmtMoney(Math.max(0, subtotal - descuento))}`;
}

async function guardarPresupuesto(event) {
    event.preventDefault();
    const id = document.getElementById("presupuestoId").value;
    const items = [...document.querySelectorAll("#presupuestoLineas .presupuesto-linea")].map(linea => ({
        producto_id: Number(linea.querySelector(".presupuesto-producto").value),
        cantidad: Number(linea.querySelector(".presupuesto-cantidad").value),
        descuento: Number(linea.querySelector(".presupuesto-descuento").value || 0),
    })).filter(item => item.producto_id > 0);
    if (!items.length) {
        toast("Agrega al menos un producto", "error");
        return;
    }
    const body = {
        cliente_id: document.getElementById("presupuestoCliente").value || null,
        tipo_venta: document.getElementById("presupuestoTipo").value,
        vigencia_hasta: document.getElementById("presupuestoVigencia").value || null,
        descuento: Number(document.getElementById("presupuestoDescuento").value || 0),
        notas: document.getElementById("presupuestoNotas").value.trim(),
        items,
    };
    const btn = document.getElementById("presupuestoGuardarBtn");
    btn.disabled = true;
    try {
        const respuesta = await api(id ? "PUT" : "POST", id ? `/presupuestos/${id}` : "/presupuestos", body);
        const presupuestoGuardadoId = Number(id || respuesta.presupuesto_id);
        toast(id ? "Presupuesto actualizado" : "Presupuesto creado", "success");
        cerrarModalPresupuesto();
        await renderPresupuestos();
        if (presupuestoGuardadoId > 0) await abrirCotizacionPresupuestoAdmin(presupuestoGuardadoId);
    } catch (e) {
        toast(e.message, "error");
    } finally {
        btn.disabled = false;
    }
}

async function cambiarEstadoPresupuesto(id, estado) {
    if (estado === "aprobado" && !confirm("¿Aprobar este presupuesto?")) return;
    if (estado === "rechazado" && !confirm("¿Rechazar este presupuesto?")) return;
    try {
        await api("PATCH", `/presupuestos/${id}/estado`, { estado });
        toast(`Presupuesto marcado como ${estado}`, "success");
        await renderPresupuestos();
    } catch (e) {
        toast(e.message, "error");
    }
}

async function abrirDetallePresupuesto(id) {
    try {
        const data = await api("GET", `/presupuestos/${id}`);
        const p = data.presupuesto;
        const items = data.items.map(i =>
            `<div class="ticket-linea"><span class="ticket-desc">${esc(i.nombre_snapshot)} × ${Number(i.cantidad)}<br><small>$${fmt(i.precio_unitario)} c/u</small></span><span class="ticket-monto">$${fmt(i.subtotal)}</span></div>`
        ).join("");
        document.getElementById("modalVentaTitulo").textContent = `Presupuesto ${p.numero}`;
        document.getElementById("modalVentaContenido").innerHTML = `
          <div style="font-size:.78rem;color:var(--muted);margin-bottom:12px;">
            Cliente: ${esc(p.cliente_nombre || "Sin identificar")} · Estado: ${esc(p.estado)} · Vigencia: ${esc(p.vigencia_hasta || "Sin límite")}
          </div>
          ${items || "<p style='color:var(--muted);'>Sin productos</p>"}
          <div class="ticket-total"><span>Descuento</span><span>$${fmt(p.descuento)}</span></div>
          <div class="ticket-total"><span>TOTAL</span><span>$${fmt(p.total)}</span></div>
          ${p.notas ? `<p style="font-size:.78rem;color:var(--muted);margin-top:12px;"><strong>Notas:</strong> ${esc(p.notas)}</p>` : ""}
        `;
        document.getElementById("modalVentaOverlay").classList.remove("hidden");
    } catch (e) {
        toast(e.message, "error");
    }
}

function abrirConvertirPresupuesto(id, total, clienteId = 0) {
    document.getElementById("presupuestoConvertirId").value = String(id);
    document.getElementById("presupuestoConvertirClienteId").value = String(clienteId || "");
    document.getElementById("presupuestoConvertirResumen").textContent = `Total del presupuesto: $${fmt(total)}. Se verificará el inventario antes de generar la venta.`;
    document.getElementById("presupuestoRecibido").value = "";
    document.getElementById("presupuestoTipoPago").value = "contado";
    document.getElementById("presupuestoMetodo").value = "efectivo";
    document.getElementById("presupuestoCreditoNumeroCliente").value = "";
    document.getElementById("presupuestoCreditoNombre").value = "";
    document.getElementById("presupuestoCreditoTelefono").value = "";
    document.getElementById("presupuestoAbonoInicial").value = "0";
    const cliente = _presupuestoClientes.find(item => Number(item.id) === Number(clienteId));
    document.getElementById("presupuestoClienteOpciones").classList.toggle("hidden", !clienteId);
    document.getElementById("presupuestoClienteExistente").textContent = clienteId
        ? `Usar el cliente del presupuesto: #${clienteId} · ${cliente?.nombre || "cliente del presupuesto"}`
        : "";
    const modoPresupuesto = document.querySelector('input[name="presupuestoClienteModo"][value="presupuesto"]');
    if (modoPresupuesto) modoPresupuesto.checked = true;
    cambiarClienteConversionPresupuesto();
    const cuotas = document.getElementById("presupuestoCuotasConversion");
    cuotas.innerHTML = "";
    cuotas.dataset.total = String(total);
    document.getElementById("presupuestoCuotasConversionAviso").textContent = "";
    cambiarTipoPagoConversionPresupuesto();
    document.getElementById("modalConvertirPresupuestoOverlay").classList.remove("hidden");
    document.getElementById("presupuestoTipoPago").focus();
}

function usaClientePresupuestoEnConversion() {
    const clienteId = document.getElementById("presupuestoConvertirClienteId").value;
    const modo = document.querySelector('input[name="presupuestoClienteModo"]:checked')?.value;
    return Boolean(clienteId) && modo !== "otro";
}

function cambiarClienteConversionPresupuesto() {
    document.getElementById("presupuestoClienteNuevo")
        .classList.toggle("hidden", usaClientePresupuestoEnConversion());
}

function cambiarTipoPagoConversionPresupuesto() {
    const credito = document.getElementById("presupuestoTipoPago").value === "credito";
    document.getElementById("presupuestoContadoSection").classList.toggle("hidden", credito);
    document.getElementById("presupuestoCreditoSection").classList.toggle("hidden", !credito);
    if (credito && !document.getElementById("presupuestoCuotasConversion").children.length) {
        agregarCuotaConversionPresupuesto();
    }
}

function fechaCuotaConversionPresupuesto(dias) {
    const fecha = new Date();
    fecha.setDate(fecha.getDate() + dias);
    return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}-${String(fecha.getDate()).padStart(2, "0")}`;
}

function agregarCuotaConversionPresupuesto() {
    const contenedor = document.getElementById("presupuestoCuotasConversion");
    const numero = contenedor.children.length + 1;
    const linea = document.createElement("div");
    linea.style.cssText = "display:grid;grid-template-columns:1fr 1fr auto;gap:6px;";
    linea.innerHTML = `
      <input class="inp presupuesto-conversion-cuota-monto" type="number" min="0.01" step="0.01"
             placeholder="Monto cuota ${numero}" data-auto="${numero === 1 ? "true" : "false"}"
             oninput="this.dataset.auto='false';actualizarCuotasConversionPresupuesto()">
      <input class="inp presupuesto-conversion-cuota-fecha" type="date" value="${fechaCuotaConversionPresupuesto(30 * numero)}">
      <button class="btn btn-ghost btn-sm" type="button" aria-label="Quitar cuota"
              onclick="this.parentElement.remove();actualizarCuotasConversionPresupuesto()">✕</button>`;
    contenedor.appendChild(linea);
    actualizarCuotasConversionPresupuesto();
}

function actualizarCuotasConversionPresupuesto() {
    const contenedor = document.getElementById("presupuestoCuotasConversion");
    if (!contenedor) return;
    const total = Number(contenedor.dataset.total || 0);
    const abono = Math.max(0, Number(document.getElementById("presupuestoAbonoInicial").value || 0));
    const saldo = Math.max(0, total - abono);
    const montos = [...contenedor.querySelectorAll(".presupuesto-conversion-cuota-monto")];
    const montoAutomatico = montos.find(input => input.dataset.auto === "true");
    if (montoAutomatico) {
        const otrasCuotas = montos
            .filter(input => input !== montoAutomatico)
            .reduce((suma, input) => suma + (Number(input.value) || 0), 0);
        montoAutomatico.value = Math.max(0, saldo - otrasCuotas).toFixed(2);
    }
    const asignado = montos.reduce((suma, input) => suma + (Number(input.value) || 0), 0);
    document.getElementById("presupuestoCuotasConversionAviso").textContent =
        `Saldo pendiente: $${fmtMoney(saldo)} · Asignado a cuotas: $${fmtMoney(asignado)}`;
}

function cerrarConvertirPresupuesto() {
    document.getElementById("modalConvertirPresupuestoOverlay").classList.add("hidden");
}

async function confirmarConversionPresupuesto() {
    const id = Number(document.getElementById("presupuestoConvertirId").value);
    const tipoPago = document.getElementById("presupuestoTipoPago").value;
    const metodo = document.getElementById("presupuestoMetodo").value;
    const recibido = Number(document.getElementById("presupuestoRecibido").value || 0);
    const body = {
        tipo_pago: tipoPago,
        metodo_pago: metodo,
        monto_recibido: recibido,
    };
    if (tipoPago === "credito") {
        body.abono_inicial = Number(document.getElementById("presupuestoAbonoInicial").value || 0);
        body.usar_cliente_presupuesto = usaClientePresupuestoEnConversion();
        if (!body.usar_cliente_presupuesto) {
            body.cliente = {
                numero_cliente: document.getElementById("presupuestoCreditoNumeroCliente").value || null,
                nombre: document.getElementById("presupuestoCreditoNombre").value.trim(),
                telefono: document.getElementById("presupuestoCreditoTelefono").value.trim(),
            };
            if (!body.cliente.nombre || !body.cliente.telefono) {
                toast("Ingresa el nombre y teléfono del cliente para el crédito", "error");
                return;
            }
        }
        body.cuotas = [...document.querySelectorAll("#presupuestoCuotasConversion > div")].map(linea => ({
            monto: Number(linea.querySelector(".presupuesto-conversion-cuota-monto").value || 0),
            fecha_vencimiento: linea.querySelector(".presupuesto-conversion-cuota-fecha").value,
        }));
    }
    try {
        const data = await api("POST", `/presupuestos/${id}/convertir`, body);
        cerrarConvertirPresupuesto();
        const saldo = Number(data.saldo_pendiente || 0);
        toast(
            `Presupuesto convertido a venta #${data.venta_id}${tipoPago === "credito" ? ` · Saldo: $${fmtMoney(saldo)}` : ""}`,
            "success",
        );
        await renderPresupuestos();
    } catch (e) {
        toast(e.message, "error");
    }
}

