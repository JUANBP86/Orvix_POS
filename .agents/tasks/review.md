# Combobox de producto integrado en líneas de presupuesto

El cambio reemplaza el `<select class="presupuesto-producto">` de cada línea de presupuesto por la estructura de combobox (input visible + hidden + lista + botón limpiar), extiende `crearCombobox` para soportar referencias directas a elementos DOM además de IDs, e introduce `formatDisplay` para controlar el texto visible en el input tras una selección.

**Watch for:** (confirmed) El botón `×` del combobox de cliente llama `selectItem("", "Cliente sin identificar")` con la etiqueta hardcodeada en lugar de usar el label dinámico de la lista — no es bloqueante pero produce inconsistencia si esa etiqueta cambia. (confirmed) El comment al pie del archivo ("FUTURO: crearCombobox puede reutilizarse…") describe exactamente el trabajo que ya fue implementado arriba; es código muerto que confunde.

**Verdict**: APPROVED

---

## High-level view

`crearCombobox` acepta tanto `inputEl`/`hiddenEl`/`listEl`/`clearEl` (referencias directas) como `inputId`/`hiddenId`/`listId`/`clearId` (IDs por string), con resolución por `||`. El combobox de cliente sigue usando la variante de IDs y no fue modificado.

Cada línea generada por `agregarLineaPresupuesto` construye la estructura HTML del combobox directamente en el `innerHTML`, obtiene referencias mediante `querySelector` sobre el `wrap`, e inicializa el combobox con `inputEl`/`hiddenEl` etc. La inicialización ocurre después de `appendChild` al contenedor, por lo que el nodo está en el DOM antes de que `crearCombobox` lo reciba.

El `formatDisplay: (id, label) => label` del combobox de producto hace que el input muestre solo el nombre tras seleccionar. El combobox de cliente no pasa `formatDisplay`, por lo que sigue mostrando `#id · Nombre`. `restoreLastValid` usa `config.formatDisplay` tanto para reconstruir el texto de validación como para restaurar el valor visible.

`calcularTotalPresupuesto` y `guardarPresupuesto` leen `.presupuesto-producto` como selector de clase, que en la nueva estructura corresponde al `<input type="hidden" class="presupuesto-producto">`. Ambas funciones leen `.value` sobre ese elemento, lo cual sigue siendo correcto.

El botón eliminar usa `this.closest('.presupuesto-linea')`, que sube correctamente a través del div del combobox hasta el contenedor de línea.

El preselect al editar busca el producto en `_presupuestoProductos` por `id` y pasa `productoEncontrado.nombre` a `cb.preselect`. Si el producto no se encuentra en el catálogo (fue desactivado), pasa cadena vacía.

---

<details>
<summary>Issues (2)</summary>

1. **Label hardcodeada en botón limpiar** — `clr.addEventListener("click", ...)` llama `selectItem("", "Cliente sin identificar")` con texto fijo. Si el label de la opción vacía cambia en `getItems`, el botón limpiar restaura el texto incorrecto. Cambiar a `selectItem("", "")` o buscar el item de `id === ""` en `getItems()`.

2. **Comentario "FUTURO" obsoleto** — El bloque de comentario al final del archivo describe la implementación de combobox por producto como trabajo pendiente, pero ya está implementado. Eliminarlo evita confusión sobre el estado real del módulo.

</details>

---

<details>
<summary>Detalles</summary>

### Retrocompatibilidad de `crearCombobox`

La función resuelve cada elemento con `config.inputEl || document.getElementById(config.inputId)` para los cuatro nodos. El combobox de cliente pasa `inputId: "presupuestoClienteInput"`, `hiddenId: "presupuestoCliente"`, `listId: "comboboxClienteList"`, `clearId: "presupuestoClienteClear"` — exactamente los IDs que existen en el HTML del modal. No hay cambio de comportamiento para ese componente.

### Inicialización del combobox de producto en cada línea

`agregarLineaPresupuesto` hace `contenedor.appendChild(linea)` antes de llamar `crearCombobox`. Dentro de `crearCombobox`, la función clona `inputEl` con `cloneNode(true)` y lo reemplaza en su padre — esto funciona porque el nodo ya tiene un `parentNode` al estar en el DOM. Si la inicialización ocurriera antes del `appendChild`, `cloneNode` / `replaceChild` fallaría silenciosamente (sin padre). El orden es correcto.

### Selector de clase `.presupuesto-producto`

`calcularTotalPresupuesto` usa `linea.querySelector(".presupuesto-producto").value` y `guardarPresupuesto` hace lo mismo. En la estructura anterior era un `<select class="presupuesto-producto">`; en la nueva es `<input type="hidden" class="presupuesto-producto">`. Ambos exponen `.value`, por lo que las funciones downstream no requirieron modificación. Las clases de búsqueda (`.presupuesto-cantidad`, `.presupuesto-descuento`) tampoco cambiaron.

### Botón limpiar y label hardcodeada

```js
clr.addEventListener("click", e => {
    e.preventDefault();
    selectItem("", "Cliente sin identificar");
    inp.focus();
});
```

Este listener está dentro de `crearCombobox` y es genérico para todos los comboboxes. Para el combobox de producto, llama `selectItem("", "Cliente sin identificar")` como `lastValidLabel`, lo cual es semánticamente incorrecto aunque inocuo porque cuando `id === ""` el input visible queda vacío (`inp.value = ""`). El label erróneo solo importaría si otra parte del código usara `lastValidLabel` directamente, lo cual no ocurre aquí. Es un defecto cosmético / mantenimiento, no bloqueante.

### Preselect con producto no encontrado

```js
const productoEncontrado = (_presupuestoProductos || []).find(p => String(p.id) === String(datos.producto_id));
cb.preselect(String(datos.producto_id), productoEncontrado ? productoEncontrado.nombre : "");
```

Si el producto fue desactivado y no está en `_presupuestoProductos`, `preselect` recibe label vacío. El input visible quedará vacío pero el hidden tendrá el ID, lo que lleva a `calcularTotalPresupuesto` a no encontrar el producto y mostrar "Selecciona producto". El presupuesto seguiría guardándose con ese `producto_id` si el usuario no detecta la línea vacía. Esto es una limitación de cargar solo `activo=1`, no un defecto introducido por este cambio.

### Comentario "FUTURO" obsoleto

El bloque al final del archivo:

```js
// FUTURO: crearCombobox puede reutilizarse para los selectores de producto en las líneas
// del presupuesto. Cada línea generada en agregarLineaPresupuesto() tendría que: …
```

Describe exactamente lo que `agregarLineaPresupuesto` ya implementa. Dejarlo activo induce a pensar que la feature está pendiente.

</details>

---

<details>
<summary>Archivos revisados</summary>

- `static/admin/budgets.js` — implementación completa del combobox de cliente y producto en líneas de presupuesto

</details>
