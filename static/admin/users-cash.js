// ═══════════════════════════════════════════════════════════════
// USUARIOS
// ═══════════════════════════════════════════════════════════════

async function renderUsuarios() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando usuarios…");

    try {
        _usuarios = await api("GET", "/usuarios");

        main.innerHTML = `
        <div>
          <div class="page-title">👤 Usuarios del sistema</div>
          <div class="page-subtitle">${_usuarios.length} usuario(s) registrado(s)</div>
        </div>

        <div class="table-wrap">
          <div class="table-toolbar">
            <span class="table-toolbar-title"></span>
            <button class="btn btn-success btn-sm" onclick="abrirModalUsuario()">+ Nuevo usuario</button>
          </div>
          <table>
            <thead><tr>
              <th>#</th><th>Nombre</th><th>Usuario</th><th>Rol</th>
              <th>Estado</th><th>Creado</th><th>Acciones</th>
            </tr></thead>
            <tbody>
              ${_usuarios.map(u => `
              <tr>
                <td style="color:var(--muted);">${u.id}</td>
                <td><strong>${u.nombre}</strong></td>
                <td style="font-family:monospace;font-size:.8rem;">${u.usuario}</td>
                <td><span class="badge ${u.rol==='admin' ? 'badge-blue' : 'badge-gray'}">${u.rol}</span></td>
                <td><span class="badge ${u.activo ? 'badge-green' : 'badge-red'}">${u.activo ? 'Activo' : 'Inactivo'}</span></td>
                <td style="color:var(--muted);font-size:.75rem;">${u.creado_en}</td>
                <td>
                  <div class="td-actions">
                    <button class="btn btn-ghost btn-sm" onclick="abrirModalUsuario(${u.id})" title="Editar">✏️</button>
                    ${u.id !== _usuario.id ? `
                    <button class="btn btn-ghost btn-sm" onclick="confirmarAccion(
                      '${u.activo ? 'Desactivar' : 'Reactivar'} usuario',
                      '¿${u.activo ? 'Desactivar' : 'Reactivar'} al usuario <strong>${esc(u.nombre)}</strong>?',
                      () => toggleUsuario(${u.id}, ${u.activo})
                    )" title="${u.activo ? 'Desactivar' : 'Reactivar'}">
                      ${u.activo ? '🗑️' : '♻️'}
                    </button>` : ''}
                  </div>
                </td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

function abrirModalUsuario(id = null) {
    document.getElementById("formUsuario").reset();
    document.getElementById("usuId").value = "";

    const titulo  = document.getElementById("modalUsuarioTitulo");
    const pinHelp = document.getElementById("pinHelp");

    if (id) {
        const u = _usuarios.find(u => u.id === id);
        if (!u) return;
        titulo.textContent              = "Editar usuario";
        pinHelp.textContent             = "(dejar vacío para no cambiar)";
        document.getElementById("usuId").value      = u.id;
        document.getElementById("usuNombre").value  = u.nombre;
        document.getElementById("usuUsuario").value = u.usuario;
        document.getElementById("usuRol").value     = u.rol;
        document.getElementById("usuPin").required  = false;
    } else {
        titulo.textContent             = "Nuevo usuario";
        pinHelp.textContent            = "(requerido)";
        document.getElementById("usuPin").required = true;
    }
    document.getElementById("modalUsuarioOverlay").classList.remove("hidden");
    document.getElementById("usuNombre").focus();
}

function cerrarModalUsuario() {
    document.getElementById("modalUsuarioOverlay").classList.add("hidden");
}

async function guardarUsuario(e) {
    e.preventDefault();
    const id  = document.getElementById("usuId").value;
    const pin = document.getElementById("usuPin").value.trim();

    const payload = {
        nombre:  document.getElementById("usuNombre").value.trim(),
        usuario: document.getElementById("usuUsuario").value.trim(),
        rol:     document.getElementById("usuRol").value,
    };
    if (pin) payload.pin = pin;

    try {
        if (id) {
            await api("PUT", `/usuarios/${id}`, payload);
            toast("Usuario actualizado", "success");
        } else {
            if (!pin) { toast("El PIN es requerido para nuevos usuarios", "error"); return; }
            payload.pin = pin;
            await api("POST", "/usuarios", payload);
            toast("Usuario creado", "success");
        }
        cerrarModalUsuario();
        renderUsuarios();
    } catch (er) {
        toast(er.message, "error");
    }
}

async function toggleUsuario(id, activo) {
    try {
        if (activo) {
            await api("DELETE", `/usuarios/${id}`);
            toast("Usuario desactivado", "warning");
        } else {
            await api("PUT", `/usuarios/${id}`, { activo: true });
            toast("Usuario reactivado", "success");
        }
        renderUsuarios();
    } catch (e) {
        toast(e.message, "error");
    }
}

// ═══════════════════════════════════════════════════════════════
// CIERRES DE CAJA
// ═══════════════════════════════════════════════════════════════

async function renderCierres() {
    const main = document.getElementById("mainContent");
    main.innerHTML = spinner("Cargando cierres…");

    try {
        const cierres = await api("GET", "/cierres-caja");

        main.innerHTML = `
        <div>
          <div class="page-title">🏦 Cierres de Caja</div>
          <div class="page-subtitle">${cierres.length} cierre(s) registrado(s)</div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>#</th><th>Fecha</th><th>Cajero</th><th>Transacciones</th>
              <th>Efectivo</th><th>Tarjeta</th><th>Transfer.</th><th>Total general</th>
            </tr></thead>
            <tbody>
              ${cierres.length ? cierres.map(c => `
              <tr>
                <td style="color:var(--muted);">${c.id}</td>
                <td style="font-size:.78rem;">${c.fecha}</td>
                <td>${c.cajero}</td>
                <td style="text-align:center;">${c.total_transacciones}</td>
                <td>$${fmt(c.total_efectivo)}</td>
                <td>$${fmt(c.total_tarjeta)}</td>
                <td>$${fmt(c.total_transferencia)}</td>
                <td style="font-weight:800;color:var(--success);">$${fmt(c.total_general)}</td>
              </tr>`).join("") : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted);">Sin cierres registrados</td></tr>`}
            </tbody>
          </table>
        </div>`;
    } catch (e) {
        main.innerHTML = errorState(e.message);
    }
}

