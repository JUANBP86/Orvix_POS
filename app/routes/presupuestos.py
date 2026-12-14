import math
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from flask import Blueprint, jsonify, request

from ..auth import admin_required, login_required
from ..database import get_db
from ..costing import CostingError, aplicar_consumo_fifo, planear_consumo_fifo


presupuestos_bp = Blueprint("presupuestos", __name__)


def _decimal(valor, campo="Valor"):
    try:
        numero = Decimal(str(valor)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except Exception:
        raise ValueError(f"{campo} inválido")
    if not numero.is_finite() or numero < 0:
        raise ValueError(f"{campo} inválido")
    return numero


def _fecha_vigencia(valor):
    if not valor:
        return None
    try:
        return date.fromisoformat(str(valor))
    except ValueError:
        raise ValueError("La vigencia debe tener formato YYYY-MM-DD")


def _precio_producto(producto, tipo_venta, cantidad):
    if tipo_venta == "mayoreo" and cantidad >= int(producto["cantidad_minima_mayoreo"]):
        return Decimal(str(producto["precio_mayoreo"]))
    return Decimal(str(producto["precio_detal"]))


def _generar_numero(cur):
    hoy = date.today().strftime("%Y%m%d")
    cur.execute(
        "SELECT COALESCE(MAX(id), 0) + 1 AS siguiente FROM presupuestos"
    )
    siguiente = cur.fetchone()["siguiente"]
    return f"P-{hoy}-{siguiente:04d}"


def _lineas_presupuesto(cur, tipo_venta, items):
    if not isinstance(items, list) or not items:
        raise ValueError("Agrega al menos un producto")

    acumuladas = {}
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Línea de producto inválida")
        try:
            producto_id = int(item["producto_id"])
            cantidad = int(item["cantidad"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("Producto o cantidad inválida")
        if producto_id <= 0 or cantidad <= 0:
            raise ValueError("Producto o cantidad inválida")
        descuento = _decimal(item.get("descuento", 0), "Descuento de línea")
        registro = acumuladas.setdefault(producto_id, {"cantidad": 0, "descuento": Decimal("0")})
        registro["cantidad"] += cantidad
        registro["descuento"] += descuento

    lineas = []
    subtotal = Decimal("0")
    for producto_id, registro in acumuladas.items():
        cantidad = registro["cantidad"]
        cur.execute(
            """SELECT id, nombre, codigo_barras, precio_detal, precio_mayoreo,
                      cantidad_minima_mayoreo, activo
               FROM productos WHERE id = %s""",
            (producto_id,),
        )
        producto = cur.fetchone()
        if not producto or not producto["activo"]:
            raise ValueError(f"Producto id={producto_id} no existe o está inactivo")
        precio = _precio_producto(producto, tipo_venta, cantidad)
        descuento = registro["descuento"].quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        linea_subtotal = (precio * cantidad - descuento).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if linea_subtotal < 0:
            raise ValueError("El descuento no puede superar el subtotal de la línea")
        lineas.append({
            "producto_id": producto_id,
            "nombre_snapshot": producto["nombre"],
            "codigo_snapshot": producto["codigo_barras"],
            "cantidad": cantidad,
            "precio_unitario": precio,
            "descuento_linea": descuento,
            "subtotal": linea_subtotal,
        })
        subtotal += linea_subtotal
    return lineas, subtotal


def _guardar_lineas(cur, presupuesto_id, lineas):
    cur.execute("DELETE FROM detalle_presupuestos WHERE presupuesto_id = %s", (presupuesto_id,))
    for linea in lineas:
        cur.execute(
            """INSERT INTO detalle_presupuestos
               (presupuesto_id, producto_id, nombre_snapshot, codigo_snapshot,
                cantidad, precio_unitario, descuento_linea, subtotal)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                presupuesto_id, linea["producto_id"], linea["nombre_snapshot"],
                linea["codigo_snapshot"], linea["cantidad"], linea["precio_unitario"],
                linea["descuento_linea"], linea["subtotal"],
            ),
        )


@presupuestos_bp.route("/presupuestos", methods=["GET"])
@login_required
def listar_presupuestos():
    estado = request.args.get("estado", "").strip()
    buscar = request.args.get("buscar", "").strip()
    try:
        page = max(1, int(request.args.get("page", 1)))
        per_page = min(100, max(1, int(request.args.get("per_page", 50))))
    except ValueError:
        return jsonify({"error": "Paginación inválida"}), 400
    offset = (page - 1) * per_page

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """UPDATE presupuestos SET estado = 'vencido', actualizado_en = NOW()
               WHERE vigencia_hasta IS NOT NULL
                 AND vigencia_hasta < (NOW() AT TIME ZONE 'America/Bogota')::date
                 AND estado IN ('borrador','aprobado')"""
        )
        condiciones = []
        parametros = []
        if estado:
            condiciones.append("p.estado = %s")
            parametros.append(estado)
        if buscar:
            condiciones.append("(p.numero ILIKE %s OR COALESCE(c.nombre,'') ILIKE %s OR CAST(c.id AS TEXT) ILIKE %s)")
            patron = f"%{buscar}%"
            parametros.extend([patron, patron, patron])
        if request.user_rol != "admin":
            condiciones.append("p.usuario_id = %s")
            parametros.append(request.user_id)
        where = " AND ".join(condiciones)
        if where:
            where = "WHERE " + where

        cur.execute(
            f"""SELECT COUNT(*) AS total
                FROM presupuestos p
                LEFT JOIN clientes c ON c.id = p.cliente_id
                {where}""",
            parametros,
        )
        total = cur.fetchone()["total"]
        cur.execute(
            f"""SELECT p.*, c.nombre AS cliente_nombre, c.id AS cliente_numero,
                       u.nombre AS creado_por
                FROM presupuestos p
                LEFT JOIN clientes c ON c.id = p.cliente_id
                JOIN usuarios_cajas u ON u.id = p.usuario_id
                {where}
                ORDER BY p.creado_en DESC
                LIMIT %s OFFSET %s""",
            parametros + [per_page, offset],
        )
        presupuestos = cur.fetchall()
    db.commit()
    resultados = []
    for presupuesto in presupuestos:
        dato = dict(presupuesto)
        if dato.get("vigencia_hasta"):
            dato["vigencia_hasta"] = dato["vigencia_hasta"].isoformat()
        if dato.get("creado_en"):
            dato["creado_en"] = dato["creado_en"].isoformat()
        resultados.append(dato)
    return jsonify({
        "presupuestos": resultados,
        "page": page,
        "per_page": per_page,
        "total": total,
    })


@presupuestos_bp.route("/presupuestos", methods=["POST"])
@login_required
def crear_presupuesto():
    datos = request.get_json(silent=True) or {}
    if not isinstance(datos, dict):
        return jsonify({"error": "Datos inválidos"}), 400
    try:
        tipo_venta = datos.get("tipo_venta", "detal")
        if tipo_venta not in ("detal", "mayoreo"):
            raise ValueError("Tipo de venta inválido")
        descuento_global = _decimal(datos.get("descuento", 0), "Descuento")
        vigencia = _fecha_vigencia(datos.get("vigencia_hasta"))
        if vigencia and vigencia < date.today():
            raise ValueError("La vigencia no puede estar en el pasado")
        cliente_id = datos.get("cliente_id")
        if cliente_id not in (None, ""):
            cliente_id = int(cliente_id)
    except (TypeError, ValueError) as error:
        return jsonify({"error": str(error)}), 400

    db = get_db()
    try:
        with db.cursor() as cur:
            lineas, subtotal = _lineas_presupuesto(cur, tipo_venta, datos.get("items"))
            total = max(Decimal("0"), subtotal - descuento_global)
            if cliente_id:
                cur.execute("SELECT id FROM clientes WHERE id = %s", (cliente_id,))
                if not cur.fetchone():
                    raise ValueError("El cliente seleccionado no existe")

            cur.execute(
                """INSERT INTO presupuestos
                   (numero, cliente_id, usuario_id, tipo_venta, subtotal, descuento,
                    total, notas, vigencia_hasta)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id""",
                (
                    _generar_numero(cur), cliente_id, request.user_id, tipo_venta,
                    subtotal, descuento_global, total,
                    str(datos.get("notas") or "").strip() or None, vigencia,
                ),
            )
            presupuesto_id = cur.fetchone()["id"]
            _guardar_lineas(cur, presupuesto_id, lineas)
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    except Exception as error:
        db.rollback()
        return jsonify({"error": "No se pudo crear el presupuesto"}), 500

    return jsonify({"message": "Presupuesto creado", "presupuesto_id": presupuesto_id}), 201


@presupuestos_bp.route("/presupuestos/<int:presupuesto_id>", methods=["GET"])
@login_required
def detalle_presupuesto(presupuesto_id):
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT p.*, c.nombre AS cliente_nombre, c.id AS cliente_numero,
                      c.telefono AS cliente_telefono, u.nombre AS creado_por,
                      a.nombre AS aprobado_por_nombre
               FROM presupuestos p
               LEFT JOIN clientes c ON c.id = p.cliente_id
               JOIN usuarios_cajas u ON u.id = p.usuario_id
               LEFT JOIN usuarios_cajas a ON a.id = p.aprobado_por
               WHERE p.id = %s""",
            (presupuesto_id,),
        )
        presupuesto = cur.fetchone()
        if not presupuesto:
            return jsonify({"error": "Presupuesto no encontrado"}), 404
        if request.user_rol != "admin" and presupuesto["usuario_id"] != request.user_id:
            return jsonify({"error": "No puedes consultar este presupuesto"}), 403
        cur.execute(
            """SELECT * FROM detalle_presupuestos
               WHERE presupuesto_id = %s ORDER BY id""",
            (presupuesto_id,),
        )
        items = cur.fetchall()
    dato = dict(presupuesto)
    for campo in ("vigencia_hasta", "creado_en", "actualizado_en", "aprobado_en", "convertido_en"):
        if dato.get(campo):
            dato[campo] = dato[campo].isoformat()
    return jsonify({"presupuesto": dato, "items": [dict(item) for item in items]})


@presupuestos_bp.route("/presupuestos/<int:presupuesto_id>", methods=["PUT"])
@login_required
def editar_presupuesto(presupuesto_id):
    datos = request.get_json(silent=True) or {}
    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute(
                "SELECT usuario_id, estado FROM presupuestos WHERE id = %s",
                (presupuesto_id,),
            )
            actual = cur.fetchone()
            if not actual:
                return jsonify({"error": "Presupuesto no encontrado"}), 404
            if actual["estado"] != "borrador":
                return jsonify({"error": "Solo se pueden editar presupuestos en borrador"}), 409
            if request.user_rol != "admin" and actual["usuario_id"] != request.user_id:
                return jsonify({"error": "No puedes editar este presupuesto"}), 403

            tipo_venta = datos.get("tipo_venta", "detal")
            if tipo_venta not in ("detal", "mayoreo"):
                raise ValueError("Tipo de venta inválido")
            descuento_global = _decimal(datos.get("descuento", 0), "Descuento")
            vigencia = _fecha_vigencia(datos.get("vigencia_hasta"))
            if vigencia and vigencia < date.today():
                raise ValueError("La vigencia no puede estar en el pasado")
            cliente_id = datos.get("cliente_id")
            if cliente_id not in (None, ""):
                cliente_id = int(cliente_id)
                cur.execute("SELECT id FROM clientes WHERE id = %s", (cliente_id,))
                if not cur.fetchone():
                    raise ValueError("El cliente seleccionado no existe")
            else:
                cliente_id = None
            lineas, subtotal = _lineas_presupuesto(cur, tipo_venta, datos.get("items"))
            total = max(Decimal("0"), subtotal - descuento_global)
            cur.execute(
                """UPDATE presupuestos SET
                   cliente_id=%s, tipo_venta=%s, subtotal=%s, descuento=%s,
                   total=%s, notas=%s, vigencia_hasta=%s, actualizado_en=NOW()
                   WHERE id=%s""",
                (
                    cliente_id, tipo_venta, subtotal, descuento_global, total,
                    str(datos.get("notas") or "").strip() or None, vigencia,
                    presupuesto_id,
                ),
            )
            _guardar_lineas(cur, presupuesto_id, lineas)
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    return jsonify({"message": "Presupuesto actualizado"})


@presupuestos_bp.route("/presupuestos/<int:presupuesto_id>/estado", methods=["PATCH"])
@login_required
@admin_required
def cambiar_estado_presupuesto(presupuesto_id):
    datos = request.get_json(silent=True) or {}
    estado = datos.get("estado")
    if estado not in ("aprobado", "rechazado", "anulado"):
        return jsonify({"error": "Estado inválido"}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute("SELECT estado, vigencia_hasta FROM presupuestos WHERE id = %s", (presupuesto_id,))
        actual = cur.fetchone()
        if not actual:
            return jsonify({"error": "Presupuesto no encontrado"}), 404
        if actual["estado"] in ("convertido", "anulado"):
            return jsonify({"error": "El estado final no puede cambiarse"}), 409
        if estado == "aprobado":
            if actual["vigencia_hasta"] and actual["vigencia_hasta"] < date.today():
                return jsonify({"error": "No se puede aprobar un presupuesto vencido"}), 409
            cur.execute(
                """UPDATE presupuestos SET estado='aprobado', aprobado_en=NOW(),
                   aprobado_por=%s, actualizado_en=NOW() WHERE id=%s""",
                (request.user_id, presupuesto_id),
            )
        else:
            cur.execute(
                "UPDATE presupuestos SET estado=%s, actualizado_en=NOW() WHERE id=%s",
                (estado, presupuesto_id),
            )
    db.commit()
    return jsonify({"message": f"Presupuesto marcado como {estado}"})


@presupuestos_bp.route("/presupuestos/<int:presupuesto_id>/convertir", methods=["POST"])
@login_required
@admin_required
def convertir_presupuesto(presupuesto_id):
    datos = request.get_json(silent=True) or {}
    metodo = datos.get("metodo_pago", "efectivo")
    if metodo not in ("efectivo", "tarjeta", "transferencia"):
        return jsonify({"error": "Método de pago inválido"}), 400
    try:
        monto_recibido = _decimal(datos.get("monto_recibido", 0), "Monto recibido")
    except ValueError as error:
        return jsonify({"error": str(error)}), 400

    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute(
                "SELECT * FROM presupuestos WHERE id = %s FOR UPDATE",
                (presupuesto_id,),
            )
            presupuesto = cur.fetchone()
            if not presupuesto:
                return jsonify({"error": "Presupuesto no encontrado"}), 404
            if presupuesto["estado"] != "aprobado":
                return jsonify({"error": "Solo se puede convertir un presupuesto aprobado"}), 409
            if presupuesto["vigencia_hasta"] and presupuesto["vigencia_hasta"] < date.today():
                return jsonify({"error": "El presupuesto está vencido"}), 409
            if presupuesto["venta_id"]:
                return jsonify({"error": "El presupuesto ya fue convertido"}), 409

            cur.execute(
                """SELECT * FROM detalle_presupuestos
                   WHERE presupuesto_id = %s ORDER BY id FOR UPDATE""",
                (presupuesto_id,),
            )
            lineas = cur.fetchall()
            if not lineas:
                return jsonify({"error": "El presupuesto no tiene productos"}), 409
            cur.execute("SELECT id FROM bodegas WHERE principal=TRUE")
            bodega_principal = cur.fetchone()
            if not bodega_principal:
                raise CostingError("No existe la bodega Principal")
            for linea in lineas:
                cur.execute(
                    "SELECT id, nombre, stock_actual FROM productos WHERE id = %s FOR UPDATE",
                    (linea["producto_id"],),
                )
                producto = cur.fetchone()
                if not producto:
                    return jsonify({"error": f"Producto id={linea['producto_id']} no existe"}), 409
                cur.execute(
                    """SELECT stock FROM inventario_bodegas
                       WHERE bodega_id=%s AND producto_id=%s FOR UPDATE""",
                    (bodega_principal["id"], linea["producto_id"]),
                )
                principal = cur.fetchone()
                stock_principal = int(principal["stock"]) if principal else 0
                if stock_principal < int(linea["cantidad"]):
                    return jsonify({
                        "error": f"Stock insuficiente para '{producto['nombre']}': "
                                 f"disponible en Principal {stock_principal}, requerido {linea['cantidad']}"
                    }), 409

            total = Decimal(str(presupuesto["total"]))
            if metodo == "efectivo" and monto_recibido < total:
                return jsonify({
                    "error": f"El efectivo recibido debe cubrir el total de ${total:,.2f}"
                }), 400
            cambio = monto_recibido - total if metodo == "efectivo" else Decimal("0")
            cur.execute(
                """INSERT INTO ventas
                   (usuario_id, tipo_venta, subtotal, descuento, total, tipo_pago,
                    cliente_id, metodo_pago, monto_recibido, cambio, notas)
                   VALUES (%s,%s,%s,%s,%s,'contado',%s,%s,%s,%s,%s)
                   RETURNING id""",
                (
                    request.user_id, presupuesto["tipo_venta"], presupuesto["subtotal"],
                    presupuesto["descuento"], presupuesto["total"], presupuesto["cliente_id"],
                    metodo, monto_recibido if metodo == "efectivo" else total,
                    cambio, f"Convertida desde presupuesto {presupuesto['numero']}",
                ),
            )
            venta_id = cur.fetchone()["id"]
            for linea in lineas:
                plan = planear_consumo_fifo(
                    cur, linea["producto_id"], bodega_principal["id"], linea["cantidad"],
                )
                cur.execute(
                    """INSERT INTO detalle_ventas
                       (venta_id, producto_id, nombre_snapshot, codigo_snapshot,
                        cantidad, precio_unitario, descuento_linea, subtotal)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    (
                        venta_id, linea["producto_id"], linea["nombre_snapshot"],
                        linea["codigo_snapshot"], linea["cantidad"], linea["precio_unitario"],
                        linea["descuento_linea"], linea["subtotal"],
                    ),
                )
                detalle_id = cur.fetchone()["id"]
                aplicar_consumo_fifo(cur, plan, detalle_id)
                cur.execute(
                    "UPDATE productos SET stock_actual = stock_actual - %s, actualizado_en = NOW() WHERE id = %s",
                    (linea["cantidad"], linea["producto_id"]),
                )
                cur.execute(
                    """UPDATE inventario_bodegas
                       SET stock = stock - %s, actualizado_en = NOW()
                       WHERE bodega_id = %s AND producto_id = %s""",
                    (linea["cantidad"], bodega_principal["id"], linea["producto_id"]),
                )
                cur.execute(
                    """INSERT INTO movimientos_inventario
                       (tipo, bodega_origen_id, bodega_destino_id, usuario_id, producto_id, cantidad, referencia)
                       VALUES ('venta', %s, NULL, %s, %s, %s, %s)""",
                    (
                        bodega_principal["id"], request.user_id, linea["producto_id"],
                        linea["cantidad"], f"Venta #{venta_id}",
                    ),
                )
            cur.execute(
                """UPDATE presupuestos SET estado='convertido', venta_id=%s,
                   convertido_en=NOW(), actualizado_en=NOW() WHERE id=%s""",
                (venta_id, presupuesto_id),
            )
        db.commit()
    except CostingError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 409
    except Exception:
        db.rollback()
        return jsonify({"error": "No se pudo convertir el presupuesto"}), 500
    return jsonify({"message": "Presupuesto convertido a venta", "venta_id": venta_id}), 200
