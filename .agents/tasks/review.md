# Soporte multi-bodega en módulo de inventario

La implementación agrega la tabla `inventario_bodegas` como fuente de verdad del stock por ubicación, mantiene `stock_actual` en `productos` como campo denormalizado para compatibilidad con el POS de cajeros, e introduce una vista de tarjetas por bodega en el frontend. Los cambios abarcan dos commits: `295f52c` (feature) y `fbaa191` (fix de filtros).

**Watch for:**
- El campo `bodegas` que se adjunta a cada producto en `GET /api/pos/productos` hace una segunda consulta con `ANY(%s)` sobre todos los IDs del resultado — sin paginación, esto puede crecer indefinidamente. (confirmed)
- El filtro de bodega en `aplicarFiltros` compara `b.bodega_id === bid` usando `===` (identidad de tipo). `b.bodega_id` llega como entero desde el JSON de Python; `bid = Number(bodegaId)` también es número. El filtro funciona hoy, pero si psycopg2 alguna vez devuelve ese campo como string la comparación silenciosamente devuelve cero resultados. (likely)

**Verdict**: APPROVED

---

## High-level view

El backend enriquece la respuesta de `GET /api/pos/productos` con un campo `bodegas` (array de bodega/stock) y `stock_total` mediante una segunda query batch después de obtener los productos filtrados. El endpoint POS de búsqueda por código de barras (ruta separada) no fue tocado y sigue devolviendo `stock_actual` sin el campo `bodegas`, lo que es correcto para los cajeros.

El nuevo endpoint `GET /bodegas-inventario` agrega métricas (referencias con stock, unidades totales, valor inventario) usando `LEFT JOIN` con la tabla de costos filtrada a productos activos. El valor calculado con `SUM(ib.stock * p.costo)` puede subestimar cuando hay registros en `inventario_bodegas` para productos inactivos — solo los activos se incluyen gracias al filtro `p.activo = TRUE` en el JOIN.

El UPSERT en `PUT /inventario/<id>/bodega` escribe en `inventario_bodegas` y luego recalcula `stock_actual` en `productos` con un subquery de suma. Esto mantiene la coherencia del campo denormalizado. El `crear_producto` acepta `bodega_id` opcional, validándolo contra bodegas activas, y hace fallback a la bodega principal.

En el frontend, la separación entre carga (fetch al servidor) y filtrado (en memoria) quedó clara: `renderInventario` hace el fetch; `aplicarFiltros` trabaja sobre `_productos`. El fix del segundo commit corrigió un bug donde el toggle "Solo activos" no volvía a hacer fetch al servidor — ahora detecta si el valor cambió y llama `renderInventario` si es necesario. El `Promise.allSettled` permite que la vista de bodegas falle silenciosamente sin romper la tabla de productos.

---

<details>
<summary>Issues (4)</summary>

1. **Segunda query sin límite en listar_productos** — `GET /api/pos/productos` hace un segundo query `ANY(%s)` con todos los IDs del resultado. Sin paginación, con catálogos grandes esto envía un array masivo a PostgreSQL en cada carga. Agregar paginación o mover el JOIN al query principal eliminaría la segunda vuelta.

2. **Comparación de tipo en filtro bodega** — `b.bodega_id === bid` en `aplicarFiltros` asume que el campo llega como entero desde el JSON. Es correcto con psycopg2 hoy. Cambiar a `Number(b.bodega_id) === bid` hace la comparación defensiva ante cambios futuros de serializer.

3. **valor_inventario excluye productos inactivos** — `total_unidades` incluye stock de productos inactivos pero `valor_inventario` los excluye (el JOIN filtra `p.activo = TRUE`). Las dos métricas en las tarjetas de bodega quedan inconsistentes entre sí si hay productos discontinuados con stock real. Decidir si excluir o incluir y aplicar el mismo filtro a ambas columnas.

4. **Modal de nuevo producto sin bodega disponible** — Si `/bodegas-inventario` falló y `_bodegas` está vacío, el `<select>` aparece vacío y la creación termina en error 400 sin explicación contextual al usuario. Agregar un mensaje en el modal cuando no hay bodegas cargadas.

</details>

---

<details>
<summary>Detalles</summary>

## Segunda query batch en listar_productos

Después de obtener el listado de productos, si la lista no está vacía se abre una segunda conexión (`db2 = get_db()`) y se ejecuta un query con `WHERE ib.producto_id = ANY(%s)`. Dado que `get_db()` devuelve la misma conexión almacenada en `g`, `db2` es la misma conexión que `db` — no hay problema de doble conexión. El riesgo real es de escala: sin paginación, una búsqueda sin filtros en un catálogo de 5 000 productos envía un array de 5 000 enteros al motor. El query en sí es correcto (JOIN entre `inventario_bodegas` y `bodegas`, filtrado por `ANY`), pero el diseño en dos pasadas se volvería ineficiente antes de lo esperado. Mover el enrichment al query principal con un `LEFT JOIN` agrupado eliminaría la segunda vuelta.

## Filtro de bodega en frontend — riesgo de tipo

En `aplicarFiltros`, el filtro de bodega hace:

```js
const bid = Number(bodegaId);  // bodegaId viene del <select> como string
lista = lista.filter(p =>
    (p.bodegas || []).some(b => b.bodega_id === bid && b.stock > 0)
);
```

`bodegaId` del `<select>` es un string; `Number()` lo convierte a entero. `b.bodega_id` llega del JSON de Python como entero nativo, así que `===` funciona. El riesgo es que si en algún momento el serializer devuelve ese campo como string (cambio de cursor, wrapper), el filtro deja de funcionar sin error visible — devuelve lista vacía silenciosamente. `Number(b.bodega_id) === bid` en ambos lados sería más robusto.

## Valor de inventario en tarjetas de bodega

```sql
COALESCE(SUM(ib.stock * p.costo), 0)  AS valor_inventario
FROM   bodegas b
LEFT JOIN inventario_bodegas ib ON ib.bodega_id = b.id
LEFT JOIN productos p  ON p.id = ib.producto_id AND p.activo = TRUE
```

El filtro `p.activo = TRUE` está en el JOIN condition, no en un WHERE, por lo que filas de `inventario_bodegas` sin producto activo producen `p.costo = NULL` y no suman. El stock físico de esas unidades sigue existiendo en bodega pero el valor calculado las ignora. Para total_unidades tampoco se excluyen (el COUNT y el SUM de stock están sobre `ib`, no sobre `p`), así que `total_unidades` y `valor_inventario` pueden quedar inconsistentes entre sí si hay productos inactivos con stock.

## Modales — campo #prodBodega

El campo se añade con `class="hidden"` por defecto y se muestra solo para productos nuevos. Si `_bodegas` está vacío porque `/bodegas-inventario` falló, el `<select>` queda vacío y `guardarProducto` enviará `bodega_id: NaN` al backend. El servidor rechaza `int(NaN)` y devuelve 400 — el error llega como toast, no es silencioso, pero el usuario queda sin opción de bodega sin explicación clara. Mostrar un aviso en el modal cuando `_bodegas` está vacío mejoraría la experiencia.

</details>

---

<details>
<summary>Archivos modificados</summary>

| Archivo | Cambio |
|---|---|
| `app/routes/pos.py` | Enriquecimiento de `GET /productos` con bodegas; nuevo `GET /bodegas-inventario`; nuevo `PUT /inventario/<id>/bodega`; `POST /productos` con `bodega_id` opcional |
| `static/admin/inventory.js` | Columna Bodega en tabla; filtro `#invBodegaFiltro`; alternancia Vista Tabla / Vista Bodegas; `renderVistaBodegas`; `filtrarPorBodega`; `aplicarFiltros`; fix `_invSoloActivosCargado`; `Promise.allSettled` |
| `templates/admin/_inventory_modals.html` | Campo `#prodBodegaGrupo` / `#prodBodega` en modal de nuevo producto |

Diff completo: `git diff HEAD~2 HEAD`

</details>
