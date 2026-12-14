// ═══════════════════════════════════════════════════════════════
// CLIENTES
// ═══════════════════════════════════════════════════════════════

async function renderClientes() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando clientes…");

    try {
        const respuesta = await api("GET", "/clientes");
        if (!Array.isArray(respuesta.clientes)) throw new Error("Respuesta inválida al cargar clientes");
        _clientes = respuesta.clientes;
        main.innerHTML = `
        <div>
          <div class="page-title">👥 Clientes</div>
          <div class="page-subtitle">${_clientes.length} cliente(s) registrado(s)</div>
        </div>
        <div class="table-wrap">
          <div class="table-toolbar">
            <input class="inp" id="clientesBuscarAdmin" placeholder="Buscar por nombre, número de cliente o teléfono…"
                   oninput="filtrarClientesAdmin(this.value)" style="max-width:340px;">
            <button class="btn btn-success btn-sm" onclick="abrirModalClienteAdmin()">+ Nuevo cliente</button>
          </div>
          <div id="clientesInfoAdmin" style="padding:0 12px 8px;color:var(--muted);font-size:.78rem;"></div>
          <table>
            <thead><tr>
              <th>N° cliente</th><th>Nombre</th><th>Teléfono</th>
              <th>Cuentas pendientes</th><th>Saldo pendiente</th><th>Acciones</th>
            </tr></thead>
            <tbody id="clientesTablaBody"></tbody>
          </table>
        </div>`;
        filtrarClientesAdmin("");
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function filtrarClientesAdmin(consulta) {
    const termino = String(consulta || "").trim().toLocaleLowerCase();
    const clientes = _clientes.filter(cliente =>
        [cliente.numero_cliente, cliente.nombre, cliente.telefono]
            .some(valor => String(valor || "").toLocaleLowerCase().includes(termino))
    );
    const tbody = document.getElementById("clientesTablaBody");
    const info = document.getElementById("clientesInfoAdmin");
    if (!tbody || !info) return;
    info.textContent = `${clientes.length} de ${_clientes.length} cliente(s)`;
    tbody.innerHTML = clientes.length ? clientes.map(cliente => `
      <tr>
        <td style="color:var(--muted);">${Number(cliente.numero_cliente)}</td>
        <td><strong>${esc(cliente.nombre)}</strong></td>
        <td>${cliente.telefono ? esc(cliente.telefono) : "—"}</td>
        <td>${Number(cliente.cuentas_pendientes || 0)} / ${Number(cliente.cuentas || 0)}</td>
        <td><strong>$${fmtMoney(cliente.saldo_pendiente)}</strong></td>
        <td>
          <div class="td-actions">
            <button class="btn btn-ghost btn-sm" onclick="abrirModalClienteAdmin(${Number(cliente.id)})" title="Editar">✏️</button>
            ${Number(cliente.cuentas) ? `<button class="btn btn-ghost btn-sm" onclick="abrirEstadoCuentaClienteAdmin(${Number(cliente.id)})" title="Ver estado de cuenta">📄</button>` : ""}
          </div>
        </td>
      </tr>`).join("") : `<tr><td colspan="6">${emptyState(termino ? "No se encontraron clientes" : "Aún no hay clientes registrados")}</td></tr>`;
}

function abrirModalClienteAdmin(id = null) {
    const form = document.getElementById("formClienteAdmin");
    form.reset();
    document.getElementById("clienteIdAdmin").value = "";
    const titulo = document.getElementById("modalClienteTitulo");
    if (id !== null) {
        const cliente = _clientes.find(item => Number(item.id) === Number(id));
        if (!cliente) return;
        titulo.textContent = "Editar cliente";
        document.getElementById("clienteIdAdmin").value = cliente.id;
        document.getElementById("clienteNombreAdmin").value = cliente.nombre;
        document.getElementById("clienteNumeroAsignadoAdmin").textContent = `Número asignado: ${Number(cliente.numero_cliente)}`;
        document.getElementById("clienteNumeroAsignadoAdmin").classList.remove("hidden");
        document.getElementById("clienteTelefonoAdmin").value = cliente.telefono || "";
    } else {
        titulo.textContent = "Nuevo cliente";
        document.getElementById("clienteNumeroAsignadoAdmin").classList.add("hidden");
    }
    document.getElementById("modalClienteOverlay").classList.remove("hidden");
    document.getElementById("clienteNombreAdmin").focus();
}

function cerrarModalClienteAdmin() {
    document.getElementById("modalClienteOverlay").classList.add("hidden");
}

async function guardarClienteAdmin(event) {
    event.preventDefault();
    const id = document.getElementById("clienteIdAdmin").value;
    const boton = document.getElementById("btnGuardarClienteAdmin");
    const payload = {
        nombre: document.getElementById("clienteNombreAdmin").value.trim(),
        telefono: document.getElementById("clienteTelefonoAdmin").value.trim(),
    };
    boton.disabled = true;
    try {
        const respuesta = await api(id ? "PUT" : "POST", id ? `/clientes/${id}` : "/clientes", payload);
        toast(
            id ? "Cliente actualizado" : `Cliente creado · número asignado ${respuesta.numero_cliente}`,
            "success",
        );
        cerrarModalClienteAdmin();
        await renderClientes();
    } catch (e) {
        toast(e.message, "error");
    } finally {
        boton.disabled = false;
    }
}

async function abrirEstadoCuentaClienteAdmin(clienteId) {
    try {
        const respuesta = await api("GET", "/cartera");
        if (!Array.isArray(respuesta.cuentas)) throw new Error("Respuesta inválida al cargar la cartera");
        _carteraCuentas = respuesta.cuentas;
        verEstadoCuentaAdmin(Number(clienteId));
    } catch (e) {
        toast(e.message, "error");
    }
}

