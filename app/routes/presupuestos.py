import math
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from flask import Blueprint, jsonify, request

from ..auth import admin_required, login_required
from ..database import get_db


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
    if not isinstance(datos, dict):
        return jsonify({"error": "Datos de conversión inválidos"}), 400
    tipo_pago = datos.get("tipo_pago", "contado")
    metodo = datos.get("metodo_pago", "efectivo")
    if tipo_pago not in ("contado", "credito"):
        return jsonify({"error": "Tipo de pago inválido"}), 400
    if metodo not in ("efectivo", "transferencia"):
        return jsonify({"error": "Método de pago inválido"}), 400
    if tipo_pago == "contado":
        try:
            monto_recibido = _decimal(datos.get("monto_recibido", 0), "Monto recibido")
        except ValueError as error:
            return jsonify({"error": str(error)}), 400
        abono_inicial = Decimal("0")
        cuotas = []
        cliente_data = {}
    else:
        try:
            abono_inicial = _decimal(datos.get("abono_inicial", 0), "Abono inicial")
            cliente_data = datos.get("cliente") or {}
            cuotas_req = datos.get("cuotas") or []
            if not isinstance(cliente_data, dict) or not isinstance(cuotas_req, list):
                raise ValueError("Datos de cliente o cuotas inválidos")
            cuotas = []
            for cuota in cuotas_req:
                if not isinstance(cuota, dict):
                    raise ValueError("Cuota inválida")
                monto = _decimal(cuota.get("monto"), "Monto de cuota")
                try:
                    vencimiento = date.fromisoformat(str(cuota.get("fecha_vencimiento", "")))
                except ValueError as error:
                    raise ValueError("Fecha de vencimiento inválida") from error
                if monto <= 0 or vencimiento < date.today():
                    raise ValueError("Cada cuota debe tener un monto positivo y una fecha vigente")
                cuotas.append({"monto": monto, "fecha_vencimiento": vencimiento})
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
                raise ValueError("No existe la bodega Principal")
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
            if tipo_pago == "contado":
                if metodo == "efectivo" and monto_recibido < total:
                    return jsonify({
                        "error": f"El efectivo recibido debe cubrir el total de ${total:,.2f}"
                    }), 400
                cambio = monto_recibido - total if metodo == "efectivo" else Decimal("0")
                cliente_id = presupuesto["cliente_id"]
                saldo_credito = Decimal("0")
            else:
                if not total or abono_inicial >= total:
                    raise ValueError("El abono inicial debe ser menor al total de la venta a crédito")
                saldo_credito = total - abono_inicial
                if not cuotas or sum((cuota["monto"] for cuota in cuotas), Decimal("0")) != saldo_credito:
                    raise ValueError("La suma de las cuotas debe ser igual al saldo pendiente")

                usar_cliente_presupuesto = datos.get("usar_cliente_presupuesto", True) is not False
                if presupuesto["cliente_id"] and usar_cliente_presupuesto:
                    cliente_id = presupuesto["cliente_id"]
                else:
                    nombre = str(cliente_data.get("nombre") or "").strip()
                    telefono = str(cliente_data.get("telefono") or "").strip()
                    numero = cliente_data.get("numero_cliente")
                    if not nombre or not telefono:
                        raise ValueError("El nombre y teléfono del cliente son obligatorios para vender a crédito")
                    if len(nombre) > 150 or len(telefono) > 30:
                        raise ValueError("Los datos del cliente exceden el máximo permitido")
                    if numero not in (None, ""):
                        if isinstance(numero, bool):
                            raise ValueError("El número de cliente debe ser válido")
                        try:
                            numero = int(numero)
                        except (TypeError, ValueError) as error:
                            raise ValueError("El número de cliente debe ser válido") from error
                        if not 0 < numero <= 2147483647:
                            raise ValueError("El número de cliente debe ser válido")
                        cur.execute(
                            """UPDATE clientes
                               SET nombre=%s, telefono=%s
                               WHERE id=%s
                               RETURNING id""",
                            (nombre, telefono, numero),
                        )
                        cliente = cur.fetchone()
                        if not cliente:
                            raise ValueError(f"No existe el cliente número {numero}")
                        cliente_id = cliente["id"]
                    else:
                        cur.execute(
                            """INSERT INTO clientes (nombre, telefono)
                               VALUES (%s,%s)
                               RETURNING id""",
                            (nombre, telefono),
                        )
                        cliente_id = cur.fetchone()["id"]
                cambio = Decimal("0")
            cur.execute(
                """INSERT INTO ventas
                   (usuario_id, tipo_venta, subtotal, descuento, total, tipo_pago,
                    cliente_id, metodo_pago, monto_recibido, cambio, notas)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id""",
                (
                    request.user_id, presupuesto["tipo_venta"], presupuesto["subtotal"],
                    presupuesto["descuento"], presupuesto["total"], tipo_pago, cliente_id,
                    metodo, monto_recibido if tipo_pago == "contado" and metodo == "efectivo"
                    else (total if tipo_pago == "contado" else abono_inicial),
                    cambio, f"Convertida desde presupuesto {presupuesto['numero']}",
                ),
            )
            venta_id = cur.fetchone()["id"]
            if tipo_pago == "credito":
                cur.execute(
                    """INSERT INTO cuentas_cobrar
                       (cliente_id, venta_id, origen, descripcion, total, saldo_pendiente, creada_por)
                       VALUES (%s,%s,'venta',%s,%s,%s,%s)
                       RETURNING id""",
                    (
                        cliente_id, venta_id, f"Factura #{venta_id}", total,
                        saldo_credito, request.user_id,
                    ),
                )
                cuenta_id = cur.fetchone()["id"]
                for numero_cuota, cuota in enumerate(cuotas, start=1):
                    cur.execute(
                        """INSERT INTO cuotas_cartera
                           (cuenta_id, numero, monto, fecha_vencimiento)
                           VALUES (%s,%s,%s,%s)""",
                        (cuenta_id, numero_cuota, cuota["monto"], cuota["fecha_vencimiento"]),
                    )
                if abono_inicial > 0:
                    cur.execute(
                        """INSERT INTO abonos_cartera
                           (cuenta_id, usuario_id, monto, metodo_pago, notas,
                            monto_efectivo, monto_transferencia)
                           VALUES (%s,%s,%s,%s,'Abono inicial de factura',%s,%s)""",
                        (
                            cuenta_id, request.user_id, abono_inicial, metodo,
                            abono_inicial if metodo == "efectivo" else 0,
                            abono_inicial if metodo == "transferencia" else 0,
                        ),
                    )
            for linea in lineas:
                cur.execute(
                    """INSERT INTO detalle_ventas
                       (venta_id, producto_id, nombre_snapshot, codigo_snapshot,
                        cantidad, precio_unitario, descuento_linea, subtotal)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (
                        venta_id, linea["producto_id"], linea["nombre_snapshot"],
                        linea["codigo_snapshot"], linea["cantidad"], linea["precio_unitario"],
                        linea["descuento_linea"], linea["subtotal"],
                    ),
                )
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
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    except Exception:
        db.rollback()
        return jsonify({"error": "No se pudo convertir el presupuesto"}), 500
    return jsonify({
        "message": "Presupuesto convertido a venta",
        "venta_id": venta_id,
        "saldo_pendiente": float(saldo_credito),
    }), 200
