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

    const stockVenta = stockVentaProducto(prod);
    if (existente) {
        const nuevaCantidad = existente.cantidad + 1;
        existente.stock_actual = stockVenta;
        if (nuevaCantidad > stockVenta) {
            toast(`Stock máximo en ${bodegaVentaNombre(prod)}: ${stockVenta} uds`, "error");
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
            stock_actual:           stockVenta,   // stock vendible (bodega principal)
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
        const talla = item.talla ? `<span class="item-talla">${escapeHtml(item.talla)}${item.color ? " · " + escapeHtml(item.color) : ""}</span>` : "";

        return `
        <div class="carrito-item">
            <div class="item-info">
                <div class="item-nombre">${escapeHtml(item.nombre)} ${talla}</div>
                <div class="item-precio-info">
                    ${etiqueta}
                    <span class="item-precio-unit">$${escapeHtml(fmt(item.precio_aplicado))} c/u</span>
                    ${tipoventa === "mayoreo" && item.cantidad < item.cantidad_minima_mayoreo
                        ? `<span class="item-hint">Mayoreo desde ${Number(item.cantidad_minima_mayoreo)} uds</span>`
                        : ""}
                </div>
            </div>
            <div class="qty-controls">
                <button class="qty-btn del" onclick="cambiarCantidad(${Number(item.producto_id)}, -1)">−</button>
                <span class="qty-val">${Number(item.cantidad)}</span>
                <button class="qty-btn" onclick="cambiarCantidad(${Number(item.producto_id)}, 1)">+</button>
                <button class="qty-btn del" onclick="quitarItem(${Number(item.producto_id)})" title="Quitar">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:11px;height:11px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                </button>
            </div>
            <div class="item-subtotal">$${escapeHtml(fmt(item.subtotal))}</div>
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

