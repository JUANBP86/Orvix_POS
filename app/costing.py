from decimal import Decimal, InvalidOperation, ROUND_HALF_UP


_COST_QUANTUM = Decimal("0.0001")
_MONEY_QUANTUM = Decimal("0.01")


class CostingError(ValueError):
    pass


def validar_costo_tasa(costo_cny, tasa_cambio_cop):
    try:
        costo = Decimal(str(costo_cny)).quantize(_COST_QUANTUM, rounding=ROUND_HALF_UP)
        tasa = Decimal(str(tasa_cambio_cop)).quantize(_COST_QUANTUM, rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError):
        raise CostingError("El costo CNY y la tasa COP/CNY deben ser numéricos")
    if not costo.is_finite() or costo <= 0:
        raise CostingError("El costo unitario en CNY debe ser mayor que cero")
    if not tasa.is_finite() or tasa <= 0:
        raise CostingError("La tasa debe indicar cuántos COP vale 1 CNY")
    return costo, tasa


def registrar_lote(
    cur,
    producto_id,
    bodega_id,
    cantidad,
    costo_unitario_cny,
    tasa_cambio_cop,
    usuario_id,
    referencia=None,
    actualizar_costo_producto=True,
):
    cantidad = int(cantidad)
    if cantidad <= 0:
        raise CostingError("La cantidad del lote debe ser mayor que cero")
    costo, tasa = validar_costo_tasa(costo_unitario_cny, tasa_cambio_cop)
    costo_cop = (costo * tasa).quantize(_COST_QUANTUM, rounding=ROUND_HALF_UP)
    cur.execute(
        """INSERT INTO lotes_inventario
           (producto_id, bodega_id, cantidad_inicial, cantidad_disponible,
            costo_unitario_cny, tasa_cambio_cop, costo_unitario_cop,
            referencia, creado_por)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            producto_id, bodega_id, cantidad, cantidad, costo, tasa,
            costo_cop, referencia, usuario_id,
        ),
    )
    lote_id = cur.fetchone()["id"]
    if actualizar_costo_producto:
        cur.execute(
            """UPDATE productos SET costo=%s, tasa_cambio_cop=%s,
               actualizado_en=NOW() WHERE id=%s""",
            (costo, tasa, producto_id),
        )
    return lote_id


def costear_stock_sin_lote(cur, producto_id, costo_cny, tasa_cambio_cop, usuario_id):
    cur.execute(
        """SELECT id, bodega_id, stock
           FROM inventario_bodegas
           WHERE producto_id=%s AND stock>0
           ORDER BY bodega_id
           FOR UPDATE""",
        (producto_id,),
    )
    existencias = cur.fetchall()
    faltantes = []
    for existencia in existencias:
        cur.execute(
            """SELECT COALESCE(SUM(cantidad_disponible),0) AS cantidad
               FROM lotes_inventario
               WHERE producto_id=%s AND bodega_id=%s""",
            (producto_id, existencia["bodega_id"]),
        )
        costeado = int(cur.fetchone()["cantidad"])
        if costeado > int(existencia["stock"]):
            raise CostingError("Los lotes valorizados superan el stock registrado en una bodega")
        faltantes.append((existencia["bodega_id"], int(existencia["stock"]) - costeado))

    cantidad_faltante = sum(cantidad for _, cantidad in faltantes)
    if not cantidad_faltante:
        return 0
    costo, tasa = validar_costo_tasa(costo_cny, tasa_cambio_cop)
    for bodega_id, cantidad in faltantes:
        if cantidad:
            registrar_lote(
                cur, producto_id, bodega_id, cantidad, costo, tasa, usuario_id,
                referencia="Valorización de inventario inicial",
                actualizar_costo_producto=False,
            )
    return cantidad_faltante


def planear_consumo_fifo(cur, producto_id, bodega_id, cantidad, permitir_parcial=False):
    cantidad = int(cantidad)
    if cantidad <= 0:
        raise CostingError("La cantidad a costear debe ser mayor que cero")
    cur.execute(
        """SELECT id, cantidad_disponible, costo_unitario_cny,
                  tasa_cambio_cop, costo_unitario_cop
           FROM lotes_inventario
           WHERE producto_id=%s AND bodega_id=%s AND cantidad_disponible>0
           ORDER BY creado_en, id
           FOR UPDATE""",
        (producto_id, bodega_id),
    )
    lotes = cur.fetchall()
    restante = cantidad
    plan = []
    for lote in lotes:
        tomado = min(restante, int(lote["cantidad_disponible"]))
        if tomado:
            plan.append({
                "lote_id": lote["id"],
                "cantidad": tomado,
                "costo_unitario_cny": lote["costo_unitario_cny"],
                "tasa_cambio_cop": lote["tasa_cambio_cop"],
                "costo_unitario_cop": lote["costo_unitario_cop"],
            })
            restante -= tomado
        if restante == 0:
            break
    if restante and not permitir_parcial:
        valorizado = cantidad - restante
        raise CostingError(
            f"Solo hay {valorizado} unidad(es) con costo FIFO registrado; "
            "valora el stock inicial antes de vender"
        )
    return plan


def aplicar_consumo_fifo(cur, plan, detalle_venta_id=None):
    costo_total = Decimal("0")
    for consumo in plan:
        cantidad = consumo["cantidad"]
        cur.execute(
            """UPDATE lotes_inventario
               SET cantidad_disponible=cantidad_disponible-%s
               WHERE id=%s AND cantidad_disponible >= %s""",
            (cantidad, consumo["lote_id"], cantidad),
        )
        if cur.rowcount != 1:
            raise CostingError("El lote cambió durante la operación; vuelve a intentarlo")
        costo_total += Decimal(str(consumo["costo_unitario_cop"])) * cantidad
        if detalle_venta_id is not None:
            cur.execute(
                """INSERT INTO detalle_venta_lotes
                   (detalle_venta_id, lote_id, cantidad, costo_unitario_cny,
                    tasa_cambio_cop, costo_unitario_cop)
                   VALUES (%s,%s,%s,%s,%s,%s)""",
                (
                    detalle_venta_id, consumo["lote_id"], cantidad,
                    consumo["costo_unitario_cny"], consumo["tasa_cambio_cop"],
                    consumo["costo_unitario_cop"],
                ),
            )
    costo_total = costo_total.quantize(_MONEY_QUANTUM, rounding=ROUND_HALF_UP)
    if detalle_venta_id is not None:
        cur.execute(
            "UPDATE detalle_ventas SET costo_total_cop=%s WHERE id=%s",
            (costo_total, detalle_venta_id),
        )
    return costo_total


def trasladar_lotes_fifo(cur, producto_id, bodega_origen_id, bodega_destino_id, cantidad, usuario_id):
    plan = planear_consumo_fifo(
        cur, producto_id, bodega_origen_id, cantidad,
    )
    for consumo in plan:
        cur.execute(
            """SELECT cantidad_disponible, costo_unitario_cny, tasa_cambio_cop,
                      costo_unitario_cop, referencia, creado_en
               FROM lotes_inventario WHERE id=%s FOR UPDATE""",
            (consumo["lote_id"],),
        )
        lote = cur.fetchone()
        cantidad_movida = consumo["cantidad"]
        if cantidad_movida == int(lote["cantidad_disponible"]):
            cur.execute(
                "UPDATE lotes_inventario SET bodega_id=%s WHERE id=%s",
                (bodega_destino_id, consumo["lote_id"]),
            )
        else:
            cur.execute(
                """UPDATE lotes_inventario
                   SET cantidad_disponible=cantidad_disponible-%s WHERE id=%s""",
                (cantidad_movida, consumo["lote_id"]),
            )
            cur.execute(
                """INSERT INTO lotes_inventario
                   (producto_id, bodega_id, cantidad_inicial, cantidad_disponible,
                    costo_unitario_cny, tasa_cambio_cop, costo_unitario_cop,
                    referencia, creado_por, creado_en)
                   SELECT producto_id, %s, %s, %s, costo_unitario_cny,
                          tasa_cambio_cop, costo_unitario_cop, referencia, %s, creado_en
                   FROM lotes_inventario WHERE id=%s""",
                (
                    bodega_destino_id, cantidad_movida, cantidad_movida,
                    usuario_id, consumo["lote_id"],
                ),
            )


def restaurar_lotes_venta(cur, detalle_venta_id, bodega_id, usuario_id, referencia):
    cur.execute(
        """SELECT l.producto_id, a.cantidad, a.costo_unitario_cny, a.tasa_cambio_cop
           FROM detalle_venta_lotes a
           JOIN lotes_inventario l ON l.id=a.lote_id
           WHERE a.detalle_venta_id=%s
           ORDER BY a.id""",
        (detalle_venta_id,),
    )
    for consumo in cur.fetchall():
        registrar_lote(
            cur,
            consumo["producto_id"],
            bodega_id,
            consumo["cantidad"],
            consumo["costo_unitario_cny"],
            consumo["tasa_cambio_cop"],
            usuario_id,
            referencia=referencia,
            actualizar_costo_producto=False,
        )
