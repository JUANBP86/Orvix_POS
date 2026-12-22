// ── Catálogo de productos ─────────────────────────────────────

// Escapa caracteres HTML para prevenir XSS en innerHTML
function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

let _catalogoCompleto = [];

// Stock vendible en el POS = stock de la bodega principal (de donde descuenta la venta).
function stockVentaProducto(p) {
    if (p.stock_venta !== undefined && p.stock_venta !== null) return Number(p.stock_venta);
    const principal = (p.bodegas || []).find(b => b.principal);
    return principal ? Number(principal.stock) : 0;
}

function bodegaVentaNombre(p) {
    if (p.bodega_venta) return p.bodega_venta;
    const principal = (p.bodegas || []).find(b => b.principal);
    return principal?.bodega_nombre || "Principal";
}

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
        // La venta descuenta de la bodega principal: solo ese stock se puede vender aquí.
        const stockVenta = stockVentaProducto(p);
        const stockTotal = Number(p.stock_total ?? p.stock_actual ?? 0);
        const sinStock = stockVenta <= 0;
        const otrasBodegas = stockTotal - stockVenta;
        const avisoOtras = otrasBodegas > 0
            ? `<div class="prod-stock" style="color:var(--muted);">+${escapeHtml(String(otrasBodegas))} en otras bodegas</div>`
            : "";
        const talla    = p.talla ? `<div class="prod-talla">Talla ${escapeHtml(p.talla)}${p.color ? ' · ' + escapeHtml(p.color) : ''}</div>` : '';
        return `<div class="prod-card ${sinStock ? 'sin-stock' : ''}"
                     data-barcode="${escapeHtml(p.codigo_barras)}">
            <div class="prod-cat">${escapeHtml(p.categoria || '')}</div>
            <div class="prod-nombre">${escapeHtml(p.nombre)}</div>
            ${talla}
            <div class="prod-precios">
                <span class="prod-precio-detal">$${escapeHtml(fmt(p.precio_detal))}</span>
                <span class="prod-precio-may">Mayoreo $${escapeHtml(fmt(p.precio_mayoreo))} (×${escapeHtml(String(p.cantidad_minima_mayoreo))}+)</span>
            </div>
            <div class="prod-stock">Disponible (${escapeHtml(bodegaVentaNombre(p))}): ${escapeHtml(String(stockVenta))} ${escapeHtml(p.unidad || '')}</div>
            ${avisoOtras}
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
            toast(`${d.error || "Sin stock"}: ${d.producto?.nombre || codigo}`, "error");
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

