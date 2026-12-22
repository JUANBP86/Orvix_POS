"""
pos.py — API REST del POS
Prefijo: /api/pos

Endpoints
─────────────────────────────────────────────────────────
AUTH
  POST   /login

PRODUCTOS (POS + backoffice)
  GET    /producto/barcode/<codigo>   buscar por código de barras (flujo scanner)
  GET    /productos                   listar todos (con filtros opcionales)
  POST   /productos                   crear  [admin]
  PUT    /productos/<id>              editar [admin]
  DELETE /productos/<id>              soft-delete [admin]

VENTAS
  POST   /venta                       procesar venta (detal o mayoreo)
  GET    /venta/<id>                  detalle + ticket
  GET    /ventas/recibos               historial para reimprimir recibos
  GET    /ventas/hoy                  resumen del día
  PUT    /venta/<id>/anular           anular venta [admin]

CAJA
  POST   /cierre-caja                 registrar cierre
  GET    /cierres-caja                historial de cierres [admin]

USUARIOS
  GET    /usuarios                    listar [admin]
  POST   /usuarios                    crear  [admin]
  PUT    /usuarios/<id>               editar [admin]
  DELETE /usuarios/<id>               desactivar [admin]
"""

import csv
from datetime import date, datetime, timedelta
import hashlib
import io
import json
import math
import os
import re
import unicodedata
import uuid
from flask import Blueprint, current_app, request, jsonify, Response, send_file
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException
from zipfile import BadZipFile
from ..database import get_db
from ..auth import login_required, admin_required, generate_token, hash_pin, check_pin

pos_bp = Blueprint("pos", __name__)
MAX_COMPROBANTE_SIZE = 8 * 1024 * 1024
COMPROBANTE_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp"}

# ─────────────────────────────────────────────
# In-memory rate limiting for login endpoint
# NOTE: Resets on server restart; not safe for multi-worker deployments.
# If you switch to gunicorn multi-worker, replace with Redis-backed rate limiting.
# ─────────────────────────────────────────────
import threading
import time as _time

_failed_attempts: dict = {}
_attempts_lock = threading.Lock()
_RATE_WINDOW   = 300   # 5 minutes in seconds
_RATE_MAX      = 5     # max failed attempts before lockout


def _is_rate_limited(ip: str) -> bool:
    now = _time.time()
    with _attempts_lock:
        timestamps = _failed_attempts.get(ip, [])
        recent = [t for t in timestamps if now - t < _RATE_WINDOW]
        _failed_attempts[ip] = recent
        return len(recent) >= _RATE_MAX


def _record_failed_attempt(ip: str) -> None:
    now = _time.time()
    with _attempts_lock:
        _failed_attempts.setdefault(ip, []).append(now)


def _clear_failed_attempts(ip: str) -> None:
    with _attempts_lock:
        _failed_attempts.pop(ip, None)


def _leer_comprobante_cartera(archivo):
    extension = os.path.splitext(archivo.filename or "")[1].lower()
    if extension not in COMPROBANTE_EXTENSIONS:
        raise ValueError("El comprobante debe ser una imagen PNG, JPG o WEBP, o un PDF")
    contenido = archivo.stream.read(MAX_COMPROBANTE_SIZE + 1)
    if not contenido:
        raise ValueError("El comprobante está vacío")
    if len(contenido) > MAX_COMPROBANTE_SIZE:
        raise ValueError("El comprobante no puede superar 8 MB")
    firmas = {
        ".pdf": contenido.startswith(b"%PDF-"),
        ".png": contenido.startswith(b"\x89PNG\r\n\x1a\n"),
        ".jpg": contenido.startswith(b"\xff\xd8\xff"),
        ".jpeg": contenido.startswith(b"\xff\xd8\xff"),
        ".webp": len(contenido) >= 12 and contenido[:4] == b"RIFF" and contenido[8:12] == b"WEBP",
    }
    if not firmas[extension]:
        raise ValueError("El contenido no coincide con la extensión del comprobante")
    return extension, contenido


def _ruta_comprobante_cartera():
    return os.path.join(current_app.instance_path, "uploads", "cartera")


# ═══════════════════════════════════════════════════════════════
# AUTH
# ═══════════════════════════════════════════════════════════════

@pos_bp.route("/login", methods=["POST"])
def login():
    data    = request.get_json(silent=True) or {}
    usuario = str(data.get("usuario", "")).strip()
    pin     = str(data.get("pin", "")).strip()

    if not usuario or not pin:
        return jsonify({"error": "usuario y pin son requeridos"}), 400

    # Rate limiting — NOTE: request.remote_addr is the direct TCP client IP.
    # If this app is behind a reverse proxy, this will be the proxy's IP.
    client_ip = request.remote_addr
    if _is_rate_limited(client_ip):
        return jsonify({"error": "Demasiados intentos. Espera 5 minutos."}), 429

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT id, nombre, rol, pin_hash
               FROM   usuarios_cajas
               WHERE  usuario = %s AND activo = TRUE""",
            (usuario,),
        )
        user = cur.fetchone()

    if not user or not check_pin(pin, user["pin_hash"]):
        _record_failed_attempt(client_ip)
        return jsonify({"error": "Credenciales incorrectas"}), 401

    # Transparent bcrypt upgrade for legacy SHA-256 hashes (len == 64)
    if len(user["pin_hash"]) == 64:
        new_hash = hash_pin(pin)
        with db.cursor() as cur:
            cur.execute(
                "UPDATE usuarios_cajas SET pin_hash = %s WHERE id = %s",
                (new_hash, user["id"]),
            )
        db.commit()

    _clear_failed_attempts(client_ip)
    token = generate_token(user["id"], user["nombre"], user["rol"])
    return jsonify({
        "token": token,
        "usuario": {"id": user["id"], "nombre": user["nombre"], "rol": user["rol"]},
    })


@pos_bp.route("/logout", methods=["POST"])
@login_required
def cerrar_sesion():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """INSERT INTO tokens_revocados (jti, expira_en)
               VALUES (%s, to_timestamp(%s))
               ON CONFLICT (jti) DO NOTHING""",
            (request.auth_jti, request.auth_exp),
        )
        cur.execute("DELETE FROM tokens_revocados WHERE expira_en <= NOW()")
    db.commit()
    return jsonify({"message": "Sesión cerrada"})


# ═══════════════════════════════════════════════════════════════
# PRODUCTOS
# ═══════════════════════════════════════════════════════════════

@pos_bp.route("/producto/barcode/<string:codigo>", methods=["GET"])
@login_required
def producto_por_barcode(codigo: str):
    """
    Endpoint principal del flujo de scanner.
    La pistola HID envía el código y este endpoint devuelve el producto
    con ambos precios; el frontend decide cuál mostrar según tipo_venta.
    """
    db = get_db()
    with db.cursor() as cur:
        # La venta descuenta siempre de la bodega principal: ese es el stock
        # disponible para el POS (stock_venta), no la suma de todas las bodegas.
        cur.execute(
            """SELECT p.id, p.codigo_barras, p.referencia, p.nombre,
                      COALESCE(c.nombre, '') AS categoria,
                      p.precio_detal, p.precio_mayoreo,
                      p.cantidad_minima_mayoreo,
                      p.stock_actual, p.unidad,
                      COALESCE(ib.stock, 0) AS stock_venta,
                      b.nombre AS bodega_venta
               FROM   productos p
               LEFT JOIN categorias c ON c.id = p.categoria_id
               LEFT JOIN bodegas b ON b.principal = TRUE
               LEFT JOIN inventario_bodegas ib
                      ON ib.producto_id = p.id AND ib.bodega_id = b.id
               WHERE  p.codigo_barras = %s AND p.activo = TRUE""",
            (codigo,),
        )
        prod = cur.fetchone()

    if not prod:
        return jsonify({"error": "Producto no encontrado"}), 404

    if prod["stock_venta"] <= 0:
        bodega = prod["bodega_venta"] or "la bodega principal"
        return jsonify({
            "error": f"Sin stock disponible en {bodega}",
            "producto": dict(prod),
        }), 409

    return jsonify(dict(prod))


@pos_bp.route("/productos/resumen", methods=["GET"])
@login_required
def resumen_productos():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT COUNT(*) AS total,
                      COUNT(*) FILTER (WHERE p.activo = TRUE) AS activos,
                      COUNT(*) FILTER (WHERE p.activo = FALSE) AS inactivos
               FROM productos p"""
        )
        resumen = cur.fetchone()
        cur.execute(
            """SELECT COALESCE(c.nombre, 'Sin categoría') AS categoria,
                      COUNT(p.id) AS total
               FROM productos p
               LEFT JOIN categorias c ON c.id = p.categoria_id
               GROUP BY c.nombre
               ORDER BY total DESC, categoria ASC"""
        )
        categorias = cur.fetchall()
    return jsonify({
        "resumen": dict(resumen),
        "categorias": [dict(c) for c in categorias],
    })


@pos_bp.route("/productos", methods=["GET"])
@login_required
def listar_productos():
    """
    Parámetros opcionales:
      ?q=texto        búsqueda full-text en nombre
      ?categoria=id   filtrar por categoría
      ?activo=1|0     (default: solo activos)
    """
    q          = request.args.get("q", "").strip()
    cat_id     = request.args.get("categoria")
    activo     = request.args.get("activo", "1") == "1"

    conditions = ["p.activo = %s"]
    params     = [activo]

    if q:
        conditions.append("to_tsvector('spanish', p.nombre) @@ plainto_tsquery('spanish', %s)")
        params.append(q)
    if cat_id:
        conditions.append("p.categoria_id = %s")
        params.append(int(cat_id))

    where = " AND ".join(conditions)

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            f"""SELECT p.id, p.codigo_barras, p.referencia, p.nombre,
                       COALESCE(c.nombre,'') AS categoria,
                       p.precio_detal, p.precio_mayoreo,
                       p.cantidad_minima_mayoreo, p.costo,
                       p.stock_actual, p.stock_minimo, p.unidad, p.activo
                FROM   productos p
                LEFT JOIN categorias c ON c.id = p.categoria_id
                WHERE  {where}
                ORDER  BY c.nombre, p.nombre""",
            params,
        )
        rows = cur.fetchall()

    productos = [dict(r) for r in rows]

    if productos:
        prod_ids = [p["id"] for p in productos]
        db2 = get_db()
        with db2.cursor() as cur2:
            cur2.execute(
                """SELECT ib.producto_id,
                          ib.bodega_id,
                          b.nombre AS bodega_nombre,
                          b.principal,
                          ib.stock
                   FROM   inventario_bodegas ib
                   JOIN   bodegas b ON b.id = ib.bodega_id
                   WHERE  ib.producto_id = ANY(%s)
                   ORDER  BY b.principal DESC, b.nombre""",
                (prod_ids,),
            )
            bodegas_rows = cur2.fetchall()

        bodegas_map: dict = {}
        for br in bodegas_rows:
            bodegas_map.setdefault(br["producto_id"], []).append({
                "bodega_id": br["bodega_id"],
                "bodega_nombre": br["bodega_nombre"],
                "principal": br["principal"],
                "stock": br["stock"],
            })

        for p in productos:
            p["bodegas"] = bodegas_map.get(p["id"], [])
            p["stock_total"] = sum(x["stock"] for x in p["bodegas"])
            # Stock que el POS puede vender (la venta descuenta de la principal)
            p["stock_venta"] = sum(x["stock"] for x in p["bodegas"] if x["principal"])

    return jsonify(productos)


def _leer_archivo_productos(file):
    filename = (file.filename or "").lower()
    contenido = file.read()
    if not contenido:
        raise ValueError("El archivo está vacío")
    if filename.endswith(".csv"):
        texto = contenido.decode("utf-8-sig")
        import_rows = list(csv.DictReader(io.StringIO(texto)))
        return import_rows
    if filename.endswith(".xlsx"):
        libro = load_workbook(io.BytesIO(contenido), read_only=True, data_only=True)
        hoja = libro.active
        encabezados = [str(v.value).strip().lower() if v.value is not None else "" for v in next(hoja.iter_rows())]
        return [
            dict(zip(encabezados, [celda.value for celda in fila]))
            for fila in hoja.iter_rows(min_row=2)
        ]
    raise ValueError("Formato no válido. Usa CSV o XLSX")


def _normalizar_fila_producto(fila, numero_fila):
    aliases = {
        "codigo_barras": ("codigo_barras", "codigo", "barcode"),
        "nombre": ("nombre", "producto"),
        "referencia": ("referencia",),
        "categoria": ("categoria", "categoría"),
        "descripcion": ("descripcion", "descripción"),
        "precio_detal": ("precio_detal", "precio", "precio detallado"),
        "precio_mayoreo": ("precio_mayoreo", "mayoreo"),
        "cantidad_minima_mayoreo": ("cantidad_minima_mayoreo", "minimo mayoreo", "mínimo mayoreo"),
        "costo": ("costo",),
        "stock_inicial": ("stock_inicial", "stock"),
        "stock_minimo": ("stock_minimo", "stock mínimo"),
        "unidad": ("unidad",),
    }
    normalizada = {}
    for campo, claves in aliases.items():
        for clave in claves:
            if clave in fila and fila[clave] not in (None, ""):
                normalizada[campo] = fila[clave]
                break
    codigo = str(normalizada.get("codigo_barras") or "").strip()
    nombre = str(normalizada.get("nombre") or "").strip()
    if not codigo:
        raise ValueError(f"Fila {numero_fila}: codigo_barras es obligatorio")
    if not nombre:
        raise ValueError(f"Fila {numero_fila}: nombre es obligatorio")
    try:
        precio_detal = round(float(normalizada.get("precio_detal", 0)), 2)
        precio_mayoreo = round(float(normalizada.get("precio_mayoreo", precio_detal)), 2)
        costo = round(float(normalizada.get("costo", 0)), 2)
        stock_inicial = int(normalizada.get("stock_inicial", 0))
        stock_minimo = int(normalizada.get("stock_minimo", 2))
        cantidad_minima = int(normalizada.get("cantidad_minima_mayoreo", 6))
    except (TypeError, ValueError):
        raise ValueError(f"Fila {numero_fila}: precios, stock o cantidades deben ser numéricos")
    if not all(math.isfinite(valor) for valor in (precio_detal, precio_mayoreo, costo)):
        raise ValueError(f"Fila {numero_fila}: precios y costo deben ser finitos")
    if precio_detal < 0 or precio_mayoreo < 0 or costo < 0:
        raise ValueError(f"Fila {numero_fila}: precios y costo no pueden ser negativos")
    if stock_inicial < 0 or stock_minimo < 0 or cantidad_minima < 1:
        raise ValueError(f"Fila {numero_fila}: stock y cantidad mínima deben ser válidos")
    return {
        "codigo_barras": codigo,
        "nombre": nombre,
        "referencia": str(normalizada.get("referencia") or "").strip() or None,
        "categoria": str(normalizada.get("categoria") or "").strip() or None,
        "descripcion": str(normalizada.get("descripcion") or "").strip() or None,
        "precio_detal": precio_detal,
        "precio_mayoreo": precio_mayoreo,
        "cantidad_minima_mayoreo": cantidad_minima,
        "costo": costo,
        "stock_inicial": stock_inicial,
        "stock_minimo": stock_minimo,
        "unidad": str(normalizada.get("unidad") or "und").strip(),
    }


# ─────────────────────────────────────────────
# Client-format Excel import helpers
# ─────────────────────────────────────────────

_TIPO_CATEGORIA_MAP: dict[str, str] = {
    "SHORT":        "Shorts",
    "PANTALON":     "Pantalones",
    "BLUSA":        "Blusas",
    "CONJUNTO":     "Conjuntos",
    "VESTIDO":      "Vestidos",
    "ENTERIZO":     "Enterizos",
    "ENTRIZO":      "Enterizos",
    "JEAN":         "Jeans",
    "JEANS":        "Jeans",
    "JENAS":        "Jeans",
    "BERMUDA":      "Bermudas",
    "BERUDA LARGA": "Bermudas",
    "BURMUDA":      "Bermudas",
    "CAPRI":        "Capris",
    "LEGGIN":       "Leggings",
    "FALDA":        "Faldas",
    "CHAQUETA":     "Chaquetas",
    "CHALECO":      "Chalecos",
    "BUZO":         "Buzos",
    "CAMISETA":     "Camisetas",
}


def _parse_num(val, campo: str, numero_fila: int) -> float:
    if val is None or str(val).strip() == "":
        return 0.0
    try:
        result = float(str(val).replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(f"Fila {numero_fila}: {campo} debe ser numérico")
    if not math.isfinite(result):
        raise ValueError(f"Fila {numero_fila}: {campo} debe ser finito")
    if result < 0:
        raise ValueError(f"Fila {numero_fila}: {campo} no puede ser negativo")
    return round(result, 2)


def _es_formato_cliente(filas: list) -> bool:
    """Returns True if the rows look like the client Excel format.

    Uses a positive check (required client columns present) combined with a
    negative guard: standard-format files always have a 'codigo_barras' column,
    so if that column is present we treat it as the standard format regardless
    of any overlapping column names.
    """
    if not filas:
        return False
    claves = {str(k).strip().lower() for k in filas[0].keys() if k is not None}
    # Standard-format guard: if the file has 'codigo_barras' it is NOT client format
    if "codigo_barras" in claves:
        return False
    return {"referencia", "precio final", "detal", "precio fabrica"}.issubset(claves)


def _normalizar_fila_cliente(fila: dict, numero_fila: int) -> dict:
    """Normalises one row from the client Excel format."""
    raw_ref = str(fila.get("referencia") or "").strip()
    codigo_barras = raw_ref.rstrip("* ").strip()
    if not codigo_barras:
        raise ValueError(f"Fila {numero_fila}: REFERENCIA es obligatoria")

    tipo_raw = str(fila.get("tipo") or "").strip()
    nombre = f"{tipo_raw.title()} {codigo_barras}".strip()
    if not nombre:
        raise ValueError(f"Fila {numero_fila}: TIPO y REFERENCIA son obligatorios")

    precio_mayoreo = _parse_num(fila.get("precio final"), "PRECIO FINAL", numero_fila)
    precio_detal   = _parse_num(fila.get("detal"),        "DETAL",         numero_fila)
    costo          = _parse_num(fila.get("precio fabrica"), "PRECIO FABRICA", numero_fila)

    raw_cant = fila.get("cantidad")
    try:
        stock_actual = int(float(raw_cant)) if raw_cant not in (None, "", "N/A") else 0
    except (TypeError, ValueError):
        raise ValueError(f"Fila {numero_fila}: CANTIDAD debe ser numérico")
    if stock_actual < 0:
        raise ValueError(f"Fila {numero_fila}: CANTIDAD no puede ser negativa")

    return {
        "codigo_barras":    codigo_barras,
        "referencia":       codigo_barras,
        "nombre":           nombre,
        "categoria_nombre": _TIPO_CATEGORIA_MAP.get(tipo_raw.strip().upper(), "Otros"),
        "precio_mayoreo":   precio_mayoreo,
        "precio_detal":     precio_detal,
        "costo":            costo,
        "stock_actual":     stock_actual,
    }


def _registrar_movimiento_importacion(cur, producto_id, bodega_id, anterior, nuevo, archivo):
    """Deja trazabilidad del stock que una importación registra en una bodega."""
    diferencia = int(nuevo) - int(anterior)
    if diferencia == 0:
        return
    tipo = "entrada" if anterior == 0 else "ajuste"
    origen, destino = None, bodega_id
    cur.execute(
        """INSERT INTO movimientos_inventario
           (tipo, bodega_origen_id, bodega_destino_id, usuario_id, producto_id,
            cantidad, referencia, notas)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            tipo, origen, destino, request.user_id, producto_id, abs(diferencia),
            "Importación de productos",
            f"Archivo {archivo}: stock {anterior} → {nuevo}"[:500],
        ),
    )


def _bodega_importacion(cur):
    """Bodega donde la importación registra el stock: la elegida o la principal."""
    bodega_id = (request.form.get("bodega_id") or "").strip()
    if bodega_id:
        try:
            bodega_id = int(bodega_id)
        except ValueError:
            raise ValueError("Bodega de importación inválida")
        cur.execute(
            "SELECT id, nombre, principal FROM bodegas WHERE id = %s AND activa = TRUE",
            (bodega_id,),
        )
        bodega = cur.fetchone()
        if not bodega:
            raise ValueError("La bodega seleccionada no existe o está inactiva")
        return bodega
    cur.execute("SELECT id, nombre, principal FROM bodegas WHERE principal = TRUE")
    bodega = cur.fetchone()
    if not bodega:
        raise ValueError("No existe la bodega Principal")
    return bodega


@pos_bp.route("/productos/importar/previsualizar", methods=["POST"])
@login_required
@admin_required
def previsualizar_importacion_productos():
    archivo = request.files.get("archivo")
    if not archivo:
        return jsonify({"error": "Adjunta un archivo CSV o XLSX"}), 400
    try:
        filas = _leer_archivo_productos(archivo)
    except (UnicodeDecodeError, InvalidFileException, ValueError, BadZipFile) as error:
        return jsonify({"error": str(error)}), 400
    if not filas:
        return jsonify({"error": "El archivo no contiene filas"}), 400

    cliente_fmt = _es_formato_cliente(filas)
    validas_dict = {}   # codigo_barras -> producto (última fila gana para formato cliente)
    validas = []
    errores = []
    codigos_vistos = set()
    db = get_db()
    with db.cursor() as cur:
        try:
            bodega = _bodega_importacion(cur)
        except ValueError as error:
            return jsonify({"error": str(error)}), 400
        for indice, fila in enumerate(filas, start=2):
            try:
                fila_norm = {str(k).strip().lower(): v for k, v in fila.items() if k is not None}
                if cliente_fmt:
                    producto = _normalizar_fila_cliente(fila_norm, indice)
                    codigos_vistos.add(producto["codigo_barras"])
                    cur.execute("SELECT id FROM productos WHERE codigo_barras = %s",
                                (producto["codigo_barras"],))
                    existe = cur.fetchone() is not None
                    producto["_accion"] = "actualizar" if existe else "insertar"
                    validas_dict[producto["codigo_barras"]] = producto  # última fila gana
                else:
                    producto = _normalizar_fila_producto(fila_norm, indice)
                    if producto["codigo_barras"] in codigos_vistos:
                        raise ValueError(f"Fila {indice}: código_barras duplicado dentro del archivo")
                    codigos_vistos.add(producto["codigo_barras"])
                    cur.execute("SELECT id FROM productos WHERE codigo_barras = %s",
                                (producto["codigo_barras"],))
                    if cur.fetchone():
                        raise ValueError(f"Fila {indice}: el código {producto['codigo_barras']} ya existe")
                validas.append(producto)
            except ValueError as error:
                errores.append({"fila": indice, "error": str(error)})
    if cliente_fmt:
        validas = list(validas_dict.values())
    return jsonify({
        "validas": validas,
        "errores": errores,
        "total_validas": len(validas),
        "total_errores": len(errores),
        "formato": "cliente" if cliente_fmt else "estandar",
        "bodega": {"id": bodega["id"], "nombre": bodega["nombre"], "principal": bodega["principal"]},
    })


@pos_bp.route("/productos/importar", methods=["POST"])
@login_required
@admin_required
def importar_productos():
    archivo = request.files.get("archivo")
    if not archivo:
        return jsonify({"error": "Adjunta un archivo CSV o XLSX"}), 400
    try:
        filas = _leer_archivo_productos(archivo)
    except (UnicodeDecodeError, InvalidFileException, ValueError, BadZipFile) as error:
        return jsonify({"error": str(error)}), 400

    cliente_fmt = _es_formato_cliente(filas)
    nombre_archivo = (archivo.filename or "archivo").replace("\\", "/").rsplit("/", 1)[-1][:120]
    db = get_db()
    insertados = 0
    actualizados = 0
    errores = []
    codigos_vistos = set()
    try:
        with db.cursor() as cur:
            bodega = _bodega_importacion(cur)
            for indice, fila in enumerate(filas, start=2):
                try:
                    fila_norm = {str(k).strip().lower(): v for k, v in fila.items() if k is not None}
                    if cliente_fmt:
                        producto = _normalizar_fila_cliente(fila_norm, indice)
                        if producto["codigo_barras"] in codigos_vistos:
                            pass  # duplicate — last row wins, continue to upsert
                        codigos_vistos.add(producto["codigo_barras"])
                        categoria_id = _resolver_categoria(cur, producto["categoria_nombre"])
                        cur.execute(
                            """INSERT INTO productos
                                 (codigo_barras, referencia, nombre, categoria_id,
                                  precio_detal, precio_mayoreo,
                                  cantidad_minima_mayoreo, costo,
                                  stock_actual, stock_minimo, unidad)
                               VALUES (%s, %s, %s, %s, %s, %s, 6, %s, %s, 2, 'und')
                               ON CONFLICT (codigo_barras) DO UPDATE
                                 SET precio_detal    = EXCLUDED.precio_detal,
                                     precio_mayoreo  = EXCLUDED.precio_mayoreo,
                                     costo           = EXCLUDED.costo,
                                     actualizado_en  = NOW()
                               RETURNING id, (xmax = 0) AS inserted""",
                            (
                                producto["codigo_barras"],
                                producto["referencia"],
                                producto["nombre"],
                                categoria_id,
                                producto["precio_detal"],
                                producto["precio_mayoreo"],
                                producto["costo"],
                                producto["stock_actual"],
                            ),
                        )
                        row = cur.fetchone()
                        if row["inserted"]:
                            insertados += 1
                        else:
                            actualizados += 1
                        cantidad_informada = fila_norm.get("cantidad") not in (None, "", "N/A")
                        if row["inserted"] or cantidad_informada:
                            cur.execute(
                                """SELECT stock FROM inventario_bodegas
                                   WHERE producto_id=%s AND bodega_id=%s FOR UPDATE""",
                                (row["id"], bodega["id"]),
                            )
                            previo = cur.fetchone()
                            _registrar_movimiento_importacion(
                                cur, row["id"], bodega["id"],
                                int(previo["stock"]) if previo else 0,
                                producto["stock_actual"], nombre_archivo,
                            )
                            cur.execute(
                                """INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
                                   VALUES (%s,%s,%s)
                                   ON CONFLICT (producto_id, bodega_id)
                                   DO UPDATE SET stock=EXCLUDED.stock, actualizado_en=NOW()""",
                                (row["id"], bodega["id"], producto["stock_actual"]),
                            )
                            cur.execute(
                                """UPDATE productos
                                   SET stock_actual = (
                                       SELECT COALESCE(SUM(stock),0)
                                       FROM inventario_bodegas
                                       WHERE producto_id=%s
                                   ), actualizado_en=NOW()
                                   WHERE id=%s""",
                                (row["id"], row["id"]),
                            )
                    else:
                        producto = _normalizar_fila_producto(fila_norm, indice)
                        if producto["codigo_barras"] in codigos_vistos:
                            raise ValueError(f"Fila {indice}: código_barras duplicado dentro del archivo")
                        codigos_vistos.add(producto["codigo_barras"])
                        cur.execute("SELECT id FROM productos WHERE codigo_barras = %s", (producto["codigo_barras"],))
                        if cur.fetchone():
                            raise ValueError(f"Fila {indice}: el código {producto['codigo_barras']} ya existe")
                        categoria_id = _resolver_categoria(cur, producto["categoria"])
                        cur.execute(
                            """INSERT INTO productos
                               (codigo_barras, referencia, nombre, descripcion, categoria_id,
                                precio_detal, precio_mayoreo, cantidad_minima_mayoreo, costo,
                                stock_actual, stock_minimo, unidad)
                               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                               RETURNING id""",
                            (
                                producto["codigo_barras"], producto["referencia"], producto["nombre"],
                                producto["descripcion"], categoria_id, producto["precio_detal"],
                                producto["precio_mayoreo"], producto["cantidad_minima_mayoreo"],
                                producto["costo"], producto["stock_inicial"],
                                producto["stock_minimo"], producto["unidad"],
                            ),
                        )
                        producto_id = cur.fetchone()["id"]
                        cur.execute(
                            """INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
                               VALUES (%s,%s,%s)
                               ON CONFLICT (producto_id, bodega_id)
                               DO UPDATE SET stock = EXCLUDED.stock, actualizado_en = NOW()""",
                            (producto_id, bodega["id"], producto["stock_inicial"]),
                        )
                        _registrar_movimiento_importacion(
                            cur, producto_id, bodega["id"], 0,
                            producto["stock_inicial"], nombre_archivo,
                        )
                        insertados += 1
                except ValueError as error:
                    errores.append({"fila": indice, "error": str(error)})
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    return jsonify({
        "message": (
            f"{insertados} producto(s) importado(s), {actualizados} actualizado(s) "
            f"· stock registrado en {bodega['nombre']}"
        ),
        "bodega": {"id": bodega["id"], "nombre": bodega["nombre"], "principal": bodega["principal"]},
        "insertados": insertados,
        "importados": insertados,
        "actualizados": actualizados,
        "errores": errores,
    })


@pos_bp.route("/bodegas", methods=["GET"])
@login_required
def listar_bodegas():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT b.*,
                      COALESCE(SUM(ib.stock),0) AS unidades
               FROM bodegas b
               LEFT JOIN inventario_bodegas ib ON ib.bodega_id = b.id
               GROUP BY b.id
               ORDER BY b.principal DESC, b.nombre"""
        )
        bodegas = cur.fetchall()
    return jsonify({"bodegas": [dict(b) for b in bodegas]})


@pos_bp.route("/bodegas-inventario", methods=["GET"])
@login_required
def listar_bodegas_inventario():
    """Devuelve bodegas activas con métricas de inventario."""
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT b.id, b.codigo, b.nombre, b.principal, b.activa,
                      COUNT(DISTINCT ib.producto_id)
                          FILTER (WHERE ib.stock > 0)      AS total_referencias,
                      COALESCE(SUM(ib.stock), 0)            AS total_unidades,
                      COALESCE(SUM(ib.stock * p.costo), 0)  AS valor_inventario
               FROM   bodegas b
               LEFT JOIN inventario_bodegas ib ON ib.bodega_id = b.id
               LEFT JOIN productos p            ON p.id = ib.producto_id AND p.activo = TRUE
               WHERE  b.activa = TRUE
               GROUP  BY b.id
               ORDER  BY b.principal DESC, b.nombre"""
        )
        bodegas = cur.fetchall()
    return jsonify({"bodegas": [dict(b) for b in bodegas]})


@pos_bp.route("/bodegas", methods=["POST"])
@login_required
@admin_required
def crear_bodega():
    d = request.get_json(silent=True) or {}
    codigo = str(d.get("codigo") or "").strip().upper()
    nombre = str(d.get("nombre") or "").strip()
    principal = bool(d.get("principal", False))
    if not codigo or not nombre:
        return jsonify({"error": "Código y nombre son obligatorios"}), 400
    db = get_db()
    with db.cursor() as cur:
        if principal:
            cur.execute("UPDATE bodegas SET principal = FALSE")
        cur.execute(
            """INSERT INTO bodegas(codigo,nombre,principal,activa)
               VALUES (%s,%s,%s,TRUE)
               RETURNING id""",
            (codigo, nombre, principal),
        )
        bodega_id = cur.fetchone()["id"]
    db.commit()
    return jsonify({"id": bodega_id, "message": "Bodega creada"}), 201


@pos_bp.route("/bodegas/<int:bodega_id>", methods=["PUT"])
@login_required
@admin_required
def editar_bodega(bodega_id):
    d = request.get_json(silent=True) or {}
    db = get_db()
    with db.cursor() as cur:
        cur.execute("SELECT id FROM bodegas WHERE id=%s", (bodega_id,))
        if not cur.fetchone():
            return jsonify({"error": "Bodega no encontrada"}), 404
        if "principal" in d and bool(d["principal"]):
            cur.execute("UPDATE bodegas SET principal=FALSE")
        campos = []
        valores = []
        if "codigo" in d:
            campos.append("codigo=%s"); valores.append(str(d["codigo"]).strip().upper())
        if "nombre" in d:
            campos.append("nombre=%s"); valores.append(str(d["nombre"]).strip())
        if "principal" in d:
            campos.append("principal=%s"); valores.append(bool(d["principal"]))
        if "activa" in d:
            campos.append("activa=%s"); valores.append(bool(d["activa"]))
        if not campos:
            return jsonify({"error": "Sin campos para actualizar"}), 400
        valores.append(bodega_id)
        cur.execute(f"UPDATE bodegas SET {','.join(campos)} WHERE id=%s", valores)
    db.commit()
    return jsonify({"message": "Bodega actualizada"})


@pos_bp.route("/inventario/movimientos", methods=["POST"])
@login_required
@admin_required
def registrar_movimiento_inventario():
    d = request.get_json(silent=True) or {}
    tipo = d.get("tipo")
    try:
        producto_id = int(d["producto_id"])
        cantidad = int(d["cantidad"])
        origen_id = int(d["bodega_origen_id"]) if d.get("bodega_origen_id") else None
        destino_id = int(d["bodega_destino_id"]) if d.get("bodega_destino_id") else None
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "Datos del movimiento inválidos"}), 400
    if tipo not in ("entrada", "salida", "traslado", "ajuste") or cantidad < 0:
        return jsonify({"error": "Tipo o cantidad inválidos"}), 400
    if tipo != "ajuste" and cantidad == 0:
        return jsonify({"error": "Tipo o cantidad inválidos"}), 400

    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute("SELECT stock_actual FROM productos WHERE id=%s FOR UPDATE", (producto_id,))
            producto = cur.fetchone()
            if not producto:
                return jsonify({"error": "Producto no encontrado"}), 404

            cantidad_movimiento = cantidad

            if tipo == "traslado":
                if not origen_id or not destino_id or origen_id == destino_id:
                    raise ValueError("Selecciona dos bodegas diferentes")
                cur.execute(
                    "SELECT stock FROM inventario_bodegas WHERE producto_id=%s AND bodega_id=%s FOR UPDATE",
                    (producto_id, origen_id),
                )
                origen = cur.fetchone()
                if not origen or origen["stock"] < cantidad:
                    raise ValueError("Stock insuficiente en la bodega origen")
                cur.execute(
                    "UPDATE inventario_bodegas SET stock=stock-%s, actualizado_en=NOW() WHERE producto_id=%s AND bodega_id=%s",
                    (cantidad, producto_id, origen_id),
                )
                cur.execute(
                    """INSERT INTO inventario_bodegas(producto_id,bodega_id,stock)
                       VALUES (%s,%s,%s)
                       ON CONFLICT (producto_id,bodega_id)
                       DO UPDATE SET stock=inventario_bodegas.stock+%s, actualizado_en=NOW()""",
                    (producto_id, destino_id, cantidad, cantidad),
                )
            elif tipo == "entrada":
                if not destino_id:
                    raise ValueError("Selecciona la bodega destino")
                cur.execute(
                    """INSERT INTO inventario_bodegas(producto_id,bodega_id,stock)
                       VALUES (%s,%s,%s)
                       ON CONFLICT (producto_id,bodega_id)
                       DO UPDATE SET stock=inventario_bodegas.stock+%s, actualizado_en=NOW()""",
                    (producto_id, destino_id, cantidad, cantidad),
                )
                cur.execute("UPDATE productos SET stock_actual=stock_actual+%s, actualizado_en=NOW() WHERE id=%s", (cantidad, producto_id))
            elif tipo == "salida":
                if not origen_id:
                    raise ValueError("Selecciona la bodega origen")
                cur.execute(
                    "SELECT stock FROM inventario_bodegas WHERE producto_id=%s AND bodega_id=%s FOR UPDATE",
                    (producto_id, origen_id),
                )
                origen = cur.fetchone()
                if not origen or origen["stock"] < cantidad:
                    raise ValueError("Stock insuficiente en la bodega")
                cur.execute(
                    "UPDATE inventario_bodegas SET stock=stock-%s, actualizado_en=NOW() WHERE producto_id=%s AND bodega_id=%s",
                    (cantidad, producto_id, origen_id),
                )
                cur.execute("UPDATE productos SET stock_actual=stock_actual-%s, actualizado_en=NOW() WHERE id=%s", (cantidad, producto_id))
            elif tipo == "ajuste":
                if not destino_id:
                    raise ValueError("Selecciona la bodega")
                cur.execute(
                    """SELECT stock FROM inventario_bodegas
                       WHERE producto_id=%s AND bodega_id=%s FOR UPDATE""",
                    (producto_id, destino_id),
                )
                actual = cur.fetchone()
                stock_actual_bodega = int(actual["stock"]) if actual else 0
                diferencia = cantidad - stock_actual_bodega
                if diferencia == 0:
                    raise ValueError("El stock ya tiene esa cantidad")
                cantidad_movimiento = abs(diferencia)
                cur.execute(
                    """INSERT INTO inventario_bodegas(producto_id,bodega_id,stock)
                       VALUES (%s,%s,%s)
                       ON CONFLICT (producto_id,bodega_id)
                       DO UPDATE SET stock=%s, actualizado_en=NOW()""",
                    (producto_id, destino_id, cantidad, cantidad),
                )
                cur.execute(
                    "UPDATE productos SET stock_actual=(SELECT COALESCE(SUM(stock),0) FROM inventario_bodegas WHERE producto_id=%s), actualizado_en=NOW() WHERE id=%s",
                    (producto_id, producto_id),
                )
            cur.execute(
                """INSERT INTO movimientos_inventario
                   (tipo,bodega_origen_id,bodega_destino_id,usuario_id,producto_id,cantidad,referencia,notas)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                (
                tipo, origen_id, destino_id, request.user_id, producto_id, cantidad_movimiento,
                    str(d.get("referencia") or "").strip() or None,
                    str(d.get("notas") or "").strip() or None,
                ),
            )
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    return jsonify({"message": "Movimiento registrado"})


@pos_bp.route("/inventario/<int:prod_id>/bodega", methods=["PUT"])
@login_required
@admin_required
def actualizar_stock_bodega(prod_id: int):
    """UPSERT del stock de un producto en una bodega específica."""
    d = request.get_json(silent=True) or {}
    try:
        bodega_id = int(d["bodega_id"])
        stock = int(d["stock"])
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "bodega_id y stock son requeridos y deben ser enteros"}), 400
    if stock < 0:
        return jsonify({"error": "El stock no puede ser negativo"}), 400

    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute("SELECT id FROM productos WHERE id = %s", (prod_id,))
            if not cur.fetchone():
                return jsonify({"error": "Producto no encontrado"}), 404
            cur.execute("SELECT id FROM bodegas WHERE id = %s AND activa = TRUE", (bodega_id,))
            if not cur.fetchone():
                return jsonify({"error": "Bodega no encontrada o inactiva"}), 404
            cur.execute(
                """INSERT INTO inventario_bodegas (producto_id, bodega_id, stock)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (producto_id, bodega_id)
                   DO UPDATE SET stock = EXCLUDED.stock, actualizado_en = NOW()""",
                (prod_id, bodega_id, stock),
            )
            cur.execute(
                """UPDATE productos
                   SET stock_actual = (
                       SELECT COALESCE(SUM(stock), 0)
                       FROM inventario_bodegas
                       WHERE producto_id = %s
                   ), actualizado_en = NOW()
                   WHERE id = %s""",
                (prod_id, prod_id),
            )
        db.commit()
    except Exception as error:
        db.rollback()
        return jsonify({"error": str(error)}), 500
    return jsonify({"message": "Stock actualizado"})


@pos_bp.route("/productos", methods=["POST"])
@login_required
@admin_required
def crear_producto():
    d = request.get_json(silent=True) or {}
    requeridos = ("codigo_barras", "nombre", "precio_detal")
    if not all(d.get(k) for k in requeridos):
        return jsonify({"error": f"Campos requeridos: {', '.join(requeridos)}"}), 400

    try:
        stock_inicial = int(d.get("stock_actual", 0))
    except (TypeError, ValueError):
        return jsonify({"error": "Stock inicial inválido"}), 400
    if stock_inicial < 0:
        return jsonify({"error": "El stock inicial no puede ser negativo"}), 400

    db = get_db()
    try:
        with db.cursor() as cur:
            # Determine which bodega to use: caller-specified or principal
            bodega_id_param = d.get("bodega_id")
            if bodega_id_param is not None:
                try:
                    bodega_id_param = int(bodega_id_param)
                except (TypeError, ValueError):
                    return jsonify({"error": "bodega_id inválido"}), 400
                cur.execute("SELECT id FROM bodegas WHERE id = %s AND activa = TRUE", (bodega_id_param,))
                bodega = cur.fetchone()
                if not bodega:
                    return jsonify({"error": "Bodega no encontrada o inactiva"}), 404
            else:
                cur.execute("SELECT id FROM bodegas WHERE principal=TRUE")
                bodega = cur.fetchone()
                if not bodega:
                    raise ValueError("No existe la bodega Principal")
            categoria_id = _resolver_categoria(cur, d.get("categoria"))
            cur.execute(
                """INSERT INTO productos
                       (codigo_barras, referencia, nombre, descripcion, categoria_id,
                        precio_detal, precio_mayoreo, cantidad_minima_mayoreo,
                        costo, stock_actual, stock_minimo, unidad)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id""",
                (
                    d["codigo_barras"], d.get("referencia"), d["nombre"], d.get("descripcion"),
                    categoria_id, float(d["precio_detal"]),
                    float(d.get("precio_mayoreo", d["precio_detal"])),
                    int(d.get("cantidad_minima_mayoreo", 6)), float(d.get("costo", 0)),
                    stock_inicial, int(d.get("stock_minimo", 2)), d.get("unidad", "und"),
                ),
            )
            nuevo_id = cur.fetchone()["id"]
            cur.execute(
                """INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
                   VALUES (%s,%s,%s)""",
                (nuevo_id, bodega["id"], stock_inicial),
            )
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    return jsonify({"id": nuevo_id, "message": "Producto creado"}), 201


@pos_bp.route("/productos/<int:prod_id>", methods=["PUT"])
@login_required
@admin_required
def editar_producto(prod_id: int):
    d  = request.get_json(silent=True) or {}
    if "stock_actual" in d:
        return jsonify({"error": "El stock debe modificarse mediante movimientos de inventario"}), 400
    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute("SELECT id FROM productos WHERE id = %s", (prod_id,))
            if not cur.fetchone():
                return jsonify({"error": "Producto no encontrado"}), 404
            categoria_id = _resolver_categoria(cur, d.get("categoria")) if "categoria" in d else None
            campos = {
                "codigo_barras": d.get("codigo_barras"),
                "referencia": d.get("referencia"),
                "nombre": d.get("nombre"),
                "descripcion": d.get("descripcion"),
                "categoria_id": categoria_id,
                "precio_detal": d.get("precio_detal"),
                "precio_mayoreo": d.get("precio_mayoreo"),
                "cantidad_minima_mayoreo": d.get("cantidad_minima_mayoreo"),
                "costo": d.get("costo"),
                "stock_minimo": d.get("stock_minimo"),
                "unidad": d.get("unidad"),
                "activo": d.get("activo"),
            }
            set_clause, vals = _build_update(campos)
            if not set_clause:
                return jsonify({"error": "Sin campos para actualizar"}), 400
            vals.append(prod_id)
            cur.execute(
                f"UPDATE productos SET {set_clause}, actualizado_en = NOW() WHERE id = %s",
                vals,
            )
        db.commit()
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    return jsonify({"message": "Producto actualizado"})


@pos_bp.route("/productos/<int:prod_id>", methods=["DELETE"])
@login_required
@admin_required
def eliminar_producto(prod_id: int):
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            "UPDATE productos SET activo = FALSE, actualizado_en = NOW() WHERE id = %s",
            (prod_id,),
        )
    db.commit()
    return jsonify({"message": "Producto desactivado"})


# ═══════════════════════════════════════════════════════════════
# VENTAS
# ═══════════════════════════════════════════════════════════════

@pos_bp.route("/venta", methods=["POST"])
@login_required
def crear_venta():
    """
    Body JSON:
    {
      "tipo_venta":    "detal" | "mayoreo",
      "tipo_pago":     "contado" | "credito",
      "metodo_pago":   "efectivo" | "transferencia" | "mixto",
      "monto_recibido": 50000,        // opcional, para calcular cambio
      "cliente":       {"numero_cliente": 123, "nombre": "...", "telefono": "..."},
      "cuotas":        [{"monto": 50000, "fecha_vencimiento": "YYYY-MM-DD"}],
      "descuento":      0,            // descuento global sobre el subtotal
      "notas":          "...",
      "items": [
        { "producto_id": 1, "cantidad": 2 },
        ...
      ]
    }
    El precio aplicado se elige automáticamente:
      - tipo_venta = 'mayoreo' Y cantidad >= cantidad_minima_mayoreo → precio_mayoreo
      - en cualquier otro caso → precio_detal
    """
    d          = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de venta inválidos"}), 400
    items_req  = d.get("items", [])
    tipo_venta = d.get("tipo_venta", "detal")
    tipo_pago  = d.get("tipo_pago", "contado")
    metodo     = d.get("metodo_pago", "efectivo")
    try:
        descuento = round(float(d.get("descuento", 0)), 2)
    except (TypeError, ValueError):
        return jsonify({"error": "Descuento inválido"}), 400
    if not math.isfinite(descuento):
        return jsonify({"error": "Descuento inválido"}), 400
    monto_rec  = d.get("monto_recibido")

    if tipo_venta not in ("detal", "mayoreo"):
        return jsonify({"error": "tipo_venta debe ser 'detal' o 'mayoreo'"}), 400
    if tipo_pago not in ("contado", "credito"):
        return jsonify({"error": "tipo_pago debe ser 'contado' o 'credito'"}), 400
    if metodo not in ("efectivo", "transferencia", "mixto"):
        return jsonify({"error": "metodo_pago inválido"}), 400
    if descuento < 0:
        return jsonify({"error": "El descuento no puede ser negativo"}), 400
    if not isinstance(items_req, list):
        return jsonify({"error": "La lista de productos es inválida"}), 400
    if not items_req:
        return jsonify({"error": "El carrito está vacío"}), 400
    if any(not isinstance(item, dict) for item in items_req):
        return jsonify({"error": "Item inválido en el carrito"}), 400

    cliente_data = d.get("cliente") or {}
    cuotas_req = d.get("cuotas") or []
    if not isinstance(cliente_data, dict) or not isinstance(cuotas_req, list):
        return jsonify({"error": "Datos de cliente o cuotas inválidos"}), 400
    try:
        abono_inicial = round(float(d.get("abono_inicial", 0)), 2)
        cuotas = [
            {
                "monto": round(float(cuota.get("monto", 0)), 2),
                "fecha_vencimiento": str(cuota.get("fecha_vencimiento", "")),
            }
            for cuota in cuotas_req
        ]
    except (AttributeError, TypeError, ValueError):
        return jsonify({"error": "Abono o cuotas inválidos"}), 400
    if not math.isfinite(abono_inicial) or any(not math.isfinite(c["monto"]) for c in cuotas):
        return jsonify({"error": "Abono o cuotas inválidos"}), 400
    if tipo_pago == "credito":
        nombre_cliente = str(cliente_data.get("nombre") or "").strip()
        numero_cliente = str(cliente_data.get("numero_cliente") or "").strip()
        telefono_cliente = str(cliente_data.get("telefono") or "").strip()
        if not nombre_cliente:
            return jsonify({"error": "El nombre del cliente es obligatorio para vender a crédito"}), 400
        if not telefono_cliente:
            return jsonify({"error": "El teléfono del cliente es obligatorio para vender a crédito"}), 400
        if len(nombre_cliente) > 150:
            return jsonify({"error": "El nombre del cliente excede el máximo permitido"}), 400
        if len(telefono_cliente) > 30:
            return jsonify({"error": "El teléfono del cliente excede el máximo permitido"}), 400
        if numero_cliente:
            try:
                cliente_data["numero_cliente"] = int(numero_cliente)
                if not 0 < cliente_data["numero_cliente"] <= 2147483647:
                    raise ValueError
            except ValueError:
                return jsonify({"error": "El número de cliente debe ser un entero positivo"}), 400
        if abono_inicial < 0:
            return jsonify({"error": "El abono inicial no puede ser negativo"}), 400
        if not cuotas or any(c["monto"] <= 0 or not c["fecha_vencimiento"] for c in cuotas):
            return jsonify({"error": "Agregue al menos una cuota con monto y fecha de vencimiento"}), 400
        try:
            for cuota in cuotas:
                vencimiento = date.fromisoformat(cuota["fecha_vencimiento"])
                if vencimiento < date.today():
                    return jsonify({"error": "La fecha de vencimiento no puede estar en el pasado"}), 400
        except ValueError:
            return jsonify({"error": "Fecha de vencimiento inválida"}), 400

    db      = get_db()
    lineas  = []
    subtotal = 0.0
    cliente_id = None

    with db.cursor() as cur:
        for item in items_req:
            prod_id = item.get("producto_id")
            try:
                qty = int(item.get("cantidad", 1))
            except (TypeError, ValueError):
                return jsonify({"error": "Cantidad inválida en el carrito"}), 400

            if not prod_id or qty <= 0:
                return jsonify({"error": "Item inválido en el carrito"}), 400

            cur.execute(
                """SELECT id, nombre, codigo_barras,
                          precio_detal, precio_mayoreo,
                          cantidad_minima_mayoreo, stock_actual
                   FROM   productos
                   WHERE  id = %s AND activo = TRUE
                   FOR UPDATE""",
                (prod_id,),
            )
            prod = cur.fetchone()
            if not prod:
                return jsonify({"error": f"Producto id={prod_id} no encontrado"}), 400
            cur.execute("SELECT id FROM bodegas WHERE principal=TRUE")
            principal = cur.fetchone()
            if not principal:
                return jsonify({"error": "No existe la bodega Principal"}), 409
            cur.execute(
                """SELECT stock FROM inventario_bodegas
                   WHERE bodega_id=%s AND producto_id=%s FOR UPDATE""",
                (principal["id"], prod_id),
            )
            stock = cur.fetchone()
            stock_principal = int(stock["stock"]) if stock else 0
            if stock_principal < qty:
                return jsonify({
                    "error": f"Stock insuficiente para '{prod['nombre']}' "
                             f"(disponible en Principal: {stock_principal})"
                }), 400

            # Precio según tipo de venta y cantidad
            usar_mayoreo = (
                tipo_venta == "mayoreo"
                and qty >= prod["cantidad_minima_mayoreo"]
            )
            precio_unit = float(
                prod["precio_mayoreo"] if usar_mayoreo else prod["precio_detal"]
            )
            sub = precio_unit * qty
            subtotal += sub

            lineas.append({
                "producto_id":     prod["id"],
                "nombre_snapshot": prod["nombre"],
                "codigo_snapshot": prod["codigo_barras"],
                "cantidad":        qty,
                "precio_unitario": precio_unit,
                "subtotal":        sub,
                "bodega_id":       principal["id"],
            })

        total  = max(0.0, subtotal - descuento)
        if tipo_pago == "credito":
            saldo_credito = round(total - abono_inicial, 2)
            if abono_inicial >= total:
                return jsonify({"error": "El abono inicial debe ser menor al total para una venta a crédito"}), 400
            if round(sum(c["monto"] for c in cuotas), 2) != saldo_credito:
                return jsonify({"error": "La suma de las cuotas debe ser igual al saldo pendiente"}), 400
            try:
                cliente_id = _resolver_cliente(cur, cliente_data)
            except ValueError as error:
                db.rollback()
                return jsonify({"error": str(error)}), 400
            cambio = 0.0
        else:
            try:
                monto_rec = round(float(monto_rec), 2) if monto_rec is not None else None
            except (TypeError, ValueError):
                return jsonify({"error": "Monto recibido inválido"}), 400
            if monto_rec is not None and not math.isfinite(monto_rec):
                return jsonify({"error": "Monto recibido inválido"}), 400
            if metodo == "efectivo" and (monto_rec is None or monto_rec < total):
                return jsonify({"error": "El efectivo recibido debe cubrir el total"}), 400
            cambio = max(0.0, monto_rec - total) if monto_rec is not None else 0.0

        # Cabecera de venta
        cur.execute(
            """INSERT INTO ventas
                   (usuario_id, tipo_venta, subtotal, descuento, total, tipo_pago, cliente_id,
                    metodo_pago, monto_recibido, cambio, notas)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               RETURNING id""",
            (
                request.user_id, tipo_venta, subtotal, descuento, total, tipo_pago, cliente_id,
                metodo, monto_rec if tipo_pago == "contado" else abono_inicial,
                cambio,
                d.get("notas"),
            ),
        )
        venta_id = cur.fetchone()["id"]

        cuenta_id = None
        if tipo_pago == "credito":
            cur.execute(
                """INSERT INTO cuentas_cobrar
                       (cliente_id, venta_id, origen, descripcion, total,
                        saldo_pendiente, creada_por)
                   VALUES (%s,%s,'venta',%s,%s,%s,%s)
                   RETURNING id""",
                (cliente_id, venta_id, f"Factura #{venta_id}", total, saldo_credito, request.user_id),
            )
            cuenta_id = cur.fetchone()["id"]
            for numero, cuota in enumerate(cuotas, start=1):
                cur.execute(
                    """INSERT INTO cuotas_cartera
                           (cuenta_id, numero, monto, fecha_vencimiento)
                       VALUES (%s,%s,%s,%s::date)""",
                    (cuenta_id, numero, cuota["monto"], cuota["fecha_vencimiento"]),
                )
            if abono_inicial > 0:
                desglose_inicial = {
                    "efectivo": abono_inicial if metodo == "efectivo" else 0,
                    "transferencia": abono_inicial if metodo == "transferencia" else 0,
                }
                cur.execute(
                    """INSERT INTO abonos_cartera
                           (cuenta_id, usuario_id, monto, metodo_pago, notas,
                            monto_efectivo, monto_transferencia)
                       VALUES (%s,%s,%s,%s,'Abono inicial de factura',%s,%s)""",
                    (
                        cuenta_id, request.user_id, abono_inicial, metodo,
                        desglose_inicial["efectivo"], desglose_inicial["transferencia"],
                    ),
                )

        # Líneas de detalle + descuento de stock
        for linea in lineas:
            cur.execute(
                """INSERT INTO detalle_ventas
                       (venta_id, producto_id, nombre_snapshot, codigo_snapshot,
                        cantidad, precio_unitario, subtotal)
                   VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                (
                    venta_id, linea["producto_id"], linea["nombre_snapshot"],
                    linea["codigo_snapshot"], linea["cantidad"],
                    linea["precio_unitario"], linea["subtotal"],
                ),
            )
            cur.execute(
                "UPDATE productos SET stock_actual = stock_actual - %s WHERE id = %s",
                (linea["cantidad"], linea["producto_id"]),
            )
            cur.execute(
                """UPDATE inventario_bodegas
                   SET stock = stock - %s, actualizado_en = NOW()
                   WHERE bodega_id = %s AND producto_id = %s""",
                (linea["cantidad"], linea["bodega_id"], linea["producto_id"]),
            )
            cur.execute(
                """INSERT INTO movimientos_inventario
                   (tipo, bodega_origen_id, bodega_destino_id, usuario_id, producto_id, cantidad, referencia)
                   VALUES ('venta', %s, NULL, %s, %s, %s, %s)""",
                (
                    linea["bodega_id"], request.user_id, linea["producto_id"],
                    linea["cantidad"], f"Venta #{venta_id}",
                ),
            )

    db.commit()
    return jsonify({
        "message":  "Venta registrada",
        "venta_id": venta_id,
        "total":    total,
        "cambio":   cambio,
        "saldo_pendiente": saldo_credito if tipo_pago == "credito" else 0,
        "cuenta_id": cuenta_id,
        "numero_cliente": cliente_id,
    }), 201


@pos_bp.route("/venta/<int:venta_id>", methods=["GET"])
@login_required
def detalle_venta(venta_id: int):
    """Devuelve cabecera + líneas — usado también para imprimir el ticket."""
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT v.id, v.tipo_venta, v.subtotal, v.descuento, v.total,
                      v.tipo_pago, v.cliente_id, c.nombre AS cliente_nombre,
                      c.id AS cliente_numero,
                      v.metodo_pago, v.monto_recibido, v.cambio,
                      COALESCE((SELECT cc.saldo_pendiente
                                  FROM cuentas_cobrar cc
                                 WHERE cc.venta_id = v.id), 0) AS saldo_pendiente,
                      v.notas, v.anulada,
                      to_char(v.fecha AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY HH24:MI') AS fecha,
                      u.nombre AS cajero_nombre
               FROM   ventas v
               JOIN   usuarios_cajas u ON u.id = v.usuario_id
               LEFT JOIN clientes c ON c.id = v.cliente_id
               WHERE  v.id = %s
                 AND (%s = 'admin' OR v.usuario_id = %s)""",
            (venta_id, request.user_rol, request.user_id),
        )
        venta = cur.fetchone()
        if not venta:
            return jsonify({"error": "Venta no encontrada"}), 404

        cur.execute(
            """SELECT nombre_snapshot AS nombre,
                      codigo_snapshot AS codigo,
                      cantidad, precio_unitario, descuento_linea, subtotal
               FROM   detalle_ventas
               WHERE  venta_id = %s
               ORDER  BY id""",
            (venta_id,),
        )
        items = cur.fetchall()

    return jsonify({
        "venta": dict(venta),
        "items": [dict(i) for i in items],
    })


@pos_bp.route("/clientes/buscar", methods=["GET"])
@login_required
def buscar_cliente_por_numero():
    numero = request.args.get("numero", "").strip()
    if not numero.isdigit() or len(numero) > 10 or not 0 < int(numero) <= 2147483647:
        return jsonify({"error": "Ingresa un número de cliente válido"}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT id AS numero_cliente, nombre, telefono
                 FROM clientes
                WHERE id = %s""",
            (int(numero),),
        )
        cliente = cur.fetchone()
    if not cliente:
        return jsonify({"error": "No se encontró un cliente con ese número"}), 404
    return jsonify({"cliente": dict(cliente)})


@pos_bp.route("/clientes", methods=["GET"])
@login_required
@admin_required
def listar_clientes():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT cl.id, cl.id AS numero_cliente, cl.nombre, cl.telefono,
                      to_char(cl.creado_en AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY') AS creado_en,
                      COUNT(cc.id) AS cuentas,
                      COUNT(cc.id) FILTER (WHERE cc.saldo_pendiente > 0) AS cuentas_pendientes,
                      COALESCE(SUM(cc.saldo_pendiente), 0) AS saldo_pendiente
                 FROM clientes cl
                 LEFT JOIN cuentas_cobrar cc ON cc.cliente_id = cl.id
                GROUP BY cl.id
                ORDER BY cl.nombre, cl.id"""
        )
        clientes = cur.fetchall()
    return jsonify({"clientes": [dict(cliente) for cliente in clientes]})


@pos_bp.route("/clientes", methods=["POST"])
@login_required
@admin_required
def crear_cliente():
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de cliente inválidos"}), 400
    nombre = str(d.get("nombre") or "").strip()
    telefono = str(d.get("telefono") or "").strip()
    error = _validar_datos_cliente(nombre, telefono)
    if error:
        return jsonify({"error": error}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """INSERT INTO clientes (nombre, telefono)
               VALUES (%s, %s)
               RETURNING id""",
            (nombre, telefono or None),
        )
        cliente_id = cur.fetchone()["id"]
    db.commit()
    return jsonify({
        "message": "Cliente creado",
        "cliente_id": cliente_id,
        "numero_cliente": cliente_id,
    }), 201


@pos_bp.route("/clientes/<int:cliente_id>", methods=["PUT"])
@login_required
@admin_required
def actualizar_cliente(cliente_id: int):
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de cliente inválidos"}), 400
    nombre = str(d.get("nombre") or "").strip()
    telefono = str(d.get("telefono") or "").strip()
    error = _validar_datos_cliente(nombre, telefono)
    if error:
        return jsonify({"error": error}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """UPDATE clientes
               SET nombre = %s, telefono = %s
               WHERE id = %s
               RETURNING id""",
            (nombre, telefono or None, cliente_id),
        )
        cliente = cur.fetchone()
    if not cliente:
        db.rollback()
        return jsonify({"error": "Cliente no encontrado"}), 404
    db.commit()
    return jsonify({"message": "Cliente actualizado", "cliente_id": cliente_id})


def _validar_datos_cliente(nombre: str, telefono: str) -> str | None:
    if not nombre:
        return "El nombre del cliente es obligatorio"
    if len(nombre) > 150 or len(telefono) > 30:
        return "El nombre o teléfono excede el máximo permitido"
    return None


@pos_bp.route("/cartera", methods=["GET"])
@login_required
@admin_required
def listar_cartera():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT c.id, c.cliente_id, c.origen, c.venta_id, c.descripcion, c.total,
                      c.saldo_pendiente, c.fecha,
                      cl.nombre AS cliente_nombre, cl.id AS cliente_numero,
                      cl.documento AS cliente_documento,
                      cl.telefono AS cliente_telefono,
                      (SELECT to_char(MIN(q.fecha_vencimiento), 'YYYY-MM-DD')
                         FROM cuotas_cartera q
                        WHERE q.cuenta_id = c.id AND q.abonado < q.monto) AS proximo_vencimiento,
                      COALESCE((SELECT json_agg(json_build_object(
                                  'id', a.id,
                                  'monto', a.monto,
                                  'metodo_pago', a.metodo_pago,
                                  'monto_efectivo', a.monto_efectivo,
                                  'monto_transferencia', a.monto_transferencia,
                                  'tiene_comprobante', a.comprobante_path IS NOT NULL,
                                  'usuario', u.nombre,
                                  'revertido', r.id IS NOT NULL,
                                  'motivo_reversion', r.motivo,
                                  'reversion_fecha', to_char(r.fecha AT TIME ZONE 'America/Bogota',
                                                             'DD/MM/YYYY HH24:MI'),
                                  'reversion_usuario', ru.nombre,
                                  'fecha', to_char(a.fecha AT TIME ZONE 'America/Bogota',
                                                   'DD/MM/YYYY HH24:MI')) ORDER BY a.fecha, a.id)
                                  FROM abonos_cartera a
                                  JOIN usuarios_cajas u ON u.id = a.usuario_id
                                  LEFT JOIN reversiones_abonos r ON r.abono_id = a.id
                                  LEFT JOIN usuarios_cajas ru ON ru.id = r.usuario_id
                                  WHERE a.cuenta_id = c.id), '[]'::json) AS abonos,
                      COALESCE((SELECT json_agg(json_build_object(
                                  'id', s.id,
                                  'resultado', s.resultado,
                                  'canal', s.canal,
                                  'notas', s.notas,
                                  'proxima_fecha', to_char(s.proxima_fecha, 'YYYY-MM-DD'),
                                  'telefono', s.telefono,
                                  'usuario', u.nombre,
                                  'fecha', to_char(s.fecha AT TIME ZONE 'America/Bogota',
                                                   'DD/MM/YYYY HH24:MI')) ORDER BY s.fecha DESC, s.id DESC)
                                  FROM seguimientos_cartera s
                                  JOIN usuarios_cajas u ON u.id = s.usuario_id
                                  WHERE s.cuenta_id = c.id), '[]'::json) AS seguimientos,
                      COALESCE((SELECT json_agg(json_build_object(
                                  'id', q.id,
                                  'numero', q.numero,
                                  'monto', q.monto,
                                  'abonado', q.abonado,
                                  'vencimiento', to_char(q.fecha_vencimiento, 'DD/MM/YYYY'),
                                  'fecha_iso', to_char(q.fecha_vencimiento, 'YYYY-MM-DD'))
                                  ORDER BY q.numero)
                                  FROM cuotas_cartera q WHERE q.cuenta_id = c.id), '[]'::json) AS cuotas
               FROM cuentas_cobrar c
               JOIN clientes cl ON cl.id = c.cliente_id
               ORDER BY (c.saldo_pendiente = 0), proximo_vencimiento NULLS FIRST, c.fecha DESC, c.id DESC"""
        )
        cuentas = cur.fetchall()
    return jsonify({"cuentas": [dict(c) for c in cuentas]})


@pos_bp.route("/cartera/plantilla", methods=["GET"])
@login_required
@admin_required
def descargar_plantilla_cartera():
    salida = io.StringIO()
    csv.writer(salida, delimiter=";").writerow(
        ["numero_cliente", "nombre", "saldo_pendiente", "fecha_vencimiento", "descripcion"]
    )
    return Response(
        "\ufeff" + salida.getvalue(),
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=plantilla_cartera.csv"},
    )


@pos_bp.route("/cartera/importar", methods=["POST"])
@login_required
@admin_required
def importar_cartera():
    archivo = request.files.get("archivo")
    if not archivo or not archivo.filename:
        return jsonify({"error": "Selecciona un archivo CSV o Excel"}), 400
    nombre_archivo = archivo.filename.replace("\\", "/").rsplit("/", 1)[-1][:255]
    extension = nombre_archivo.rsplit(".", 1)[-1].lower() if "." in nombre_archivo else ""
    if extension not in ("csv", "xlsx"):
        return jsonify({"error": "El archivo debe ser CSV o Excel (.xlsx)"}), 400

    contenido = archivo.read(10 * 1024 * 1024 + 1)
    if len(contenido) > 10 * 1024 * 1024:
        return jsonify({"error": "El archivo supera el límite de 10 MB"}), 400
    if not contenido:
        return jsonify({"error": "El archivo está vacío"}), 400

    try:
        filas = _leer_filas_cartera(contenido, extension)
    except (UnicodeDecodeError, csv.Error, ValueError, BadZipFile, InvalidFileException):
        return jsonify({"error": "No se pudo leer el archivo. Revisa que sea CSV o Excel válido"}), 400
    if len(filas) < 2:
        return jsonify({"error": "El archivo debe tener una fila de encabezados y al menos un registro"}), 400
    if len(filas) > 5001:
        return jsonify({"error": "El archivo supera el máximo de 5.000 registros"}), 400

    encabezados = [_normalizar_encabezado(valor) for valor in filas[0]]
    columnas = _mapear_columnas_cartera(encabezados)
    requeridas = {"nombre", "saldo"}
    faltantes = requeridas - columnas.keys()
    if faltantes:
        return jsonify({
            "error": "Faltan columnas requeridas: nombre y saldo_pendiente",
            "faltantes": sorted(faltantes),
        }), 400

    vencimiento_defecto = date.today() + timedelta(days=30)
    registros = []
    errores = []
    vencimientos_defecto = 0
    for numero_fila, fila in enumerate(filas[1:], start=2):
        if not any(valor is not None and str(valor).strip() for valor in fila):
            continue
        try:
            nombre = str(_valor_columna(fila, columnas["nombre"]) or "").strip()
            numero_cliente = _normalizar_numero_cliente(
                _valor_columna(fila, columnas.get("numero_cliente"))
            )
            saldo = _parsear_saldo_cartera(_valor_columna(fila, columnas["saldo"]))
            descripcion = str(_valor_columna(fila, columnas.get("descripcion")) or "Saldo inicial importado").strip()
            fecha_raw = _valor_columna(fila, columnas.get("vencimiento"))
            vencimiento = _parsear_fecha_cartera(fecha_raw) if fecha_raw not in (None, "") else vencimiento_defecto
            if fecha_raw in (None, ""):
                vencimientos_defecto += 1
            if not nombre or len(nombre) > 150:
                raise ValueError("Nombre requerido (máximo 150 caracteres)")
            if not math.isfinite(saldo) or saldo <= 0:
                raise ValueError("El saldo debe ser un monto mayor que cero")
            registros.append({
                "nombre": nombre,
                "numero_cliente": numero_cliente,
                "saldo": saldo,
                "descripcion": descripcion[:500],
                "vencimiento": vencimiento,
            })
        except (TypeError, ValueError) as error:
            if len(errores) < 20:
                errores.append({"fila": numero_fila, "error": str(error)})

    if errores:
        return jsonify({
            "error": f"Se encontraron errores; no se importó ninguna fila ({len(errores)} mostrados)",
            "errores": errores,
        }), 400
    if not registros:
        return jsonify({"error": "No hay filas con datos para importar"}), 400

    hash_archivo = hashlib.sha256(contenido).hexdigest()
    db = get_db()
    try:
        with db.cursor() as cur:
            cur.execute(
                """INSERT INTO importes_cartera
                   (hash_archivo, nombre_archivo, cuentas_importadas, creado_por)
               VALUES (%s,%s,%s,%s)
               ON CONFLICT (hash_archivo) DO NOTHING
               RETURNING id""",
                (hash_archivo, nombre_archivo, len(registros), request.user_id),
            )
            importacion = cur.fetchone()
            if not importacion:
                db.rollback()
                return jsonify({"error": "Este mismo archivo ya fue importado"}), 409

            for registro in registros:
                cliente_id = _resolver_cliente(cur, registro)
                cur.execute(
                    """INSERT INTO cuentas_cobrar
                       (cliente_id, origen, descripcion, total, saldo_pendiente, creada_por)
                   VALUES (%s,'cartera_anterior',%s,%s,%s,%s)
                   RETURNING id""",
                    (
                        cliente_id, registro["descripcion"], registro["saldo"],
                        registro["saldo"], request.user_id,
                    ),
                )
                cuenta_id = cur.fetchone()["id"]
                cur.execute(
                    """INSERT INTO cuotas_cartera
                       (cuenta_id, numero, monto, fecha_vencimiento)
                   VALUES (%s,1,%s,%s)""",
                    (cuenta_id, registro["saldo"], registro["vencimiento"]),
                )
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    db.commit()
    return jsonify({
        "message": f"{len(registros)} saldo(s) importado(s)",
        "importados": len(registros),
        "vencimientos_asignados": vencimientos_defecto,
    }), 201


@pos_bp.route("/cartera/anterior", methods=["POST"])
@login_required
@admin_required
def crear_cartera_anterior():
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de cartera inválidos"}), 400
    cliente = d.get("cliente") or {}
    if not isinstance(cliente, dict):
        return jsonify({"error": "Datos de cliente inválidos"}), 400
    nombre = str(cliente.get("nombre") or "").strip()
    descripcion = str(d.get("descripcion") or "Saldo de cartera anterior").strip()
    fecha_vencimiento = str(d.get("fecha_vencimiento", "")).strip()
    try:
        saldo = round(float(d.get("saldo", 0)), 2)
        vencimiento = date.fromisoformat(fecha_vencimiento)
    except (TypeError, ValueError):
        return jsonify({"error": "Saldo o fecha de vencimiento inválidos"}), 400
    if not nombre:
        return jsonify({"error": "El nombre del cliente es obligatorio"}), 400
    if len(nombre) > 150:
        return jsonify({"error": "El nombre del cliente excede el máximo permitido"}), 400
    if not math.isfinite(saldo):
        return jsonify({"error": "El saldo debe ser un monto válido"}), 400
    if saldo <= 0:
        return jsonify({"error": "El saldo debe ser mayor que cero"}), 400
    db = get_db()
    try:
        with db.cursor() as cur:
            cliente_id = _resolver_cliente(cur, cliente)
            cur.execute(
                """INSERT INTO cuentas_cobrar
                   (cliente_id, origen, descripcion, total, saldo_pendiente, creada_por)
               VALUES (%s, 'cartera_anterior', %s, %s, %s, %s)
               RETURNING id""",
                (cliente_id, descripcion or "Saldo de cartera anterior", saldo, saldo, request.user_id),
            )
            cuenta_id = cur.fetchone()["id"]
            cur.execute(
                """INSERT INTO cuotas_cartera
                   (cuenta_id, numero, monto, fecha_vencimiento)
               VALUES (%s, 1, %s, %s)""",
                (cuenta_id, saldo, vencimiento),
            )
    except ValueError as error:
        db.rollback()
        return jsonify({"error": str(error)}), 400
    db.commit()
    return jsonify({
        "message": "Saldo anterior registrado",
        "cuenta_id": cuenta_id,
        "numero_cliente": cliente_id,
    }), 201


@pos_bp.route("/cartera/<int:cuenta_id>/abonos", methods=["POST"])
@login_required
@admin_required
def registrar_abono(cuenta_id: int):
    if request.content_length is not None and request.content_length > MAX_COMPROBANTE_SIZE + 64 * 1024:
        return jsonify({"error": "La solicitud supera el tamaño máximo permitido"}), 413
    formulario = request.mimetype == "multipart/form-data"
    d = request.form if formulario else request.get_json(silent=True) or {}
    if not formulario and not isinstance(d, dict):
        return jsonify({"error": "Datos de abono inválidos"}), 400
    try:
        monto = round(float(d.get("monto", 0)), 2)
    except (TypeError, ValueError):
        return jsonify({"error": "Monto de abono inválido"}), 400
    if not math.isfinite(monto):
        return jsonify({"error": "Monto de abono inválido"}), 400
    metodo = d.get("metodo_pago", "efectivo")
    if monto <= 0:
        return jsonify({"error": "El abono debe ser mayor que cero"}), 400
    if metodo not in ("efectivo", "transferencia", "mixto"):
        return jsonify({"error": "Método de pago inválido"}), 400
    partes = {"efectivo": 0.0, "transferencia": 0.0}
    if metodo == "mixto":
        desglose = d.get("desglose")
        if isinstance(desglose, str):
            try:
                desglose = json.loads(desglose)
            except json.JSONDecodeError:
                desglose = None
        if not isinstance(desglose, dict):
            return jsonify({"error": "Indica el desglose del abono mixto"}), 400
        if any(medio not in partes for medio in desglose):
            return jsonify({"error": "El desglose incluye un método de pago no disponible"}), 400
        try:
            for medio in partes:
                valor = desglose.get(medio, 0)
                if isinstance(valor, bool):
                    raise ValueError
                partes[medio] = round(float(valor), 2)
        except (TypeError, ValueError):
            return jsonify({"error": "El desglose del abono mixto es inválido"}), 400
        if any(not math.isfinite(valor) or valor < 0 for valor in partes.values()):
            return jsonify({"error": "Los montos del desglose deben ser positivos o cero"}), 400
        if round(sum(partes.values()), 2) != monto:
            return jsonify({"error": "El desglose debe sumar exactamente el monto del abono"}), 400
    else:
        partes[metodo] = monto

    archivo = request.files.get("comprobante")
    comprobante = None
    if archivo and archivo.filename:
        if metodo not in ("efectivo", "transferencia"):
            return jsonify({"error": "Adjunta comprobantes solo a abonos en efectivo o transferencia"}), 400
        try:
            comprobante = _leer_comprobante_cartera(archivo)
        except ValueError as error:
            return jsonify({"error": str(error)}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT saldo_pendiente FROM cuentas_cobrar
               WHERE id = %s FOR UPDATE""",
            (cuenta_id,),
        )
        cuenta = cur.fetchone()
        if not cuenta:
            return jsonify({"error": "Cuenta por cobrar no encontrada"}), 404
        saldo = float(cuenta["saldo_pendiente"])
        if monto > saldo:
            return jsonify({"error": f"El abono no puede superar el saldo pendiente de {saldo:.2f}"}), 400

        referencia_comprobante = None
        ruta_comprobante = None
        archivo_creado = False
        transaccion_completa = False
        try:
            if comprobante:
                extension, contenido = comprobante
                referencia_comprobante = f"{uuid.uuid4().hex}{extension}"
                directorio = _ruta_comprobante_cartera()
                ruta_comprobante = os.path.join(directorio, referencia_comprobante)
                try:
                    os.makedirs(directorio, exist_ok=True)
                    with open(ruta_comprobante, "xb") as destino:
                        archivo_creado = True
                        destino.write(contenido)
                except OSError:
                    if archivo_creado and os.path.isfile(ruta_comprobante):
                        os.remove(ruta_comprobante)
                        archivo_creado = False
                    db.rollback()
                    return jsonify({"error": "No se pudo guardar el comprobante"}), 500

            cur.execute(
                """INSERT INTO abonos_cartera
                       (cuenta_id, usuario_id, monto, metodo_pago, notas,
                        monto_efectivo, monto_transferencia, comprobante_path)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id""",
                (
                    cuenta_id, request.user_id, monto, metodo, d.get("notas"),
                    partes["efectivo"], partes["transferencia"],
                    referencia_comprobante,
                ),
            )
            abono_id = cur.fetchone()["id"]
            restante = monto
            cur.execute(
                """SELECT id, monto, abonado FROM cuotas_cartera
                   WHERE cuenta_id = %s AND abonado < monto
                   ORDER BY fecha_vencimiento, numero
                   FOR UPDATE""",
                (cuenta_id,),
            )
            for cuota in cur.fetchall():
                disponible = float(cuota["monto"]) - float(cuota["abonado"])
                aplicar = min(restante, disponible)
                cur.execute(
                    "UPDATE cuotas_cartera SET abonado = abonado + %s WHERE id = %s",
                    (aplicar, cuota["id"]),
                )
                cur.execute(
                    """INSERT INTO abonos_cuotas (abono_id, cuota_id, monto)
                       VALUES (%s, %s, %s)""",
                    (abono_id, cuota["id"], aplicar),
                )
                restante = round(restante - aplicar, 2)
                if restante <= 0:
                    break

            if restante > 0:
                db.rollback()
                return jsonify({"error": "El plan de cuotas no cubre el saldo pendiente"}), 409

            saldo_nuevo = round(saldo - monto, 2)
            cur.execute(
                "UPDATE cuentas_cobrar SET saldo_pendiente = %s WHERE id = %s",
                (saldo_nuevo, cuenta_id),
            )
            db.commit()
            transaccion_completa = True
        finally:
            if archivo_creado and not transaccion_completa and os.path.isfile(ruta_comprobante):
                os.remove(ruta_comprobante)
    return jsonify({
        "message": "Abono registrado",
        "cuenta_id": cuenta_id,
        "abono_id": abono_id,
        "saldo_pendiente": saldo_nuevo,
    })


@pos_bp.route("/cartera/<int:cuenta_id>/abonos/<int:abono_id>/comprobante", methods=["GET"])
@login_required
@admin_required
def ver_comprobante_abono_cartera(cuenta_id: int, abono_id: int):
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT comprobante_path FROM abonos_cartera
               WHERE cuenta_id = %s AND id = %s""",
            (cuenta_id, abono_id),
        )
        abono = cur.fetchone()
    if not abono or not abono["comprobante_path"]:
        return jsonify({"error": "Comprobante no encontrado"}), 404

    referencia = abono["comprobante_path"]
    extension = os.path.splitext(referencia)[1].lower()
    if not re.fullmatch(r"[0-9a-f]{32}\.(?:pdf|png|jpg|jpeg|webp)", referencia):
        return jsonify({"error": "Comprobante no encontrado"}), 404
    ruta = os.path.join(_ruta_comprobante_cartera(), referencia)
    if not os.path.isfile(ruta):
        return jsonify({"error": "El archivo del comprobante no está disponible"}), 404
    respuesta = send_file(
        ruta,
        mimetype={
            ".pdf": "application/pdf",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
        }[extension],
        as_attachment=False,
        download_name=f"comprobante{extension}",
    )
    respuesta.headers["X-Content-Type-Options"] = "nosniff"
    respuesta.headers["Cache-Control"] = "private, no-store"
    return respuesta


@pos_bp.route("/cartera/<int:cuenta_id>/abonos/<int:abono_id>/reversar", methods=["POST"])
@login_required
@admin_required
def reversar_abono_cartera(cuenta_id: int, abono_id: int):
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de reverso inválidos"}), 400
    motivo = str(d.get("motivo") or "").strip()
    if len(motivo) < 5 or len(motivo) > 500:
        return jsonify({"error": "El motivo debe tener entre 5 y 500 caracteres"}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT saldo_pendiente, total FROM cuentas_cobrar
               WHERE id = %s FOR UPDATE""",
            (cuenta_id,),
        )
        cuenta = cur.fetchone()
        if not cuenta:
            return jsonify({"error": "Cuenta por cobrar no encontrada"}), 404

        cur.execute(
            """SELECT id, monto, notas FROM abonos_cartera
               WHERE id = %s AND cuenta_id = %s FOR UPDATE""",
            (abono_id, cuenta_id),
        )
        abono = cur.fetchone()
        if not abono:
            return jsonify({"error": "Abono no encontrado"}), 404

        cur.execute(
            "SELECT 1 FROM reversiones_abonos WHERE abono_id = %s",
            (abono_id,),
        )
        if cur.fetchone():
            return jsonify({"error": "Este abono ya fue reversado"}), 409

        cur.execute(
            """SELECT ac.cuota_id, ac.monto, q.abonado
                 FROM abonos_cuotas ac
                 JOIN cuotas_cartera q ON q.id = ac.cuota_id
                WHERE ac.abono_id = %s AND q.cuenta_id = %s
                FOR UPDATE OF q""",
            (abono_id, cuenta_id),
        )
        asignaciones = cur.fetchall()
        monto_abono = round(float(abono["monto"]), 2)
        saldo_nuevo = round(float(cuenta["saldo_pendiente"]) + monto_abono, 2)
        if saldo_nuevo > round(float(cuenta["total"]), 2):
            return jsonify({"error": "El reverso superaría el saldo total de la cuenta"}), 409

        es_abono_inicial = abono["notas"] == "Abono inicial de factura"
        if es_abono_inicial and asignaciones:
            return jsonify({"error": "No se puede reversar: el abono inicial tiene asignaciones incompatibles"}), 409
        asignado = round(sum(float(item["monto"]) for item in asignaciones), 2)
        if not es_abono_inicial and abs(asignado - monto_abono) >= 0.01:
            return jsonify({"error": "No se puede reversar: faltan asignaciones de cuotas para este abono"}), 409

        for item in asignaciones:
            if round(float(item["abonado"]), 2) < round(float(item["monto"]), 2):
                return jsonify({"error": "No se puede reversar porque el plan de cuotas fue modificado"}), 409

        for item in asignaciones:
            monto_cuota = round(float(item["monto"]), 2)
            cur.execute(
                """UPDATE cuotas_cartera
                   SET abonado = abonado - %s
                   WHERE id = %s AND cuenta_id = %s""",
                (monto_cuota, item["cuota_id"], cuenta_id),
            )

        if es_abono_inicial:
            cur.execute(
                """SELECT COALESCE(MAX(numero), 0) + 1 AS numero,
                          MAX(fecha_vencimiento) AS ultimo_vencimiento
                   FROM cuotas_cartera WHERE cuenta_id = %s""",
                (cuenta_id,),
            )
            plan = cur.fetchone()
            vencimiento = (plan["ultimo_vencimiento"] or date.today()) + timedelta(days=30)
            cur.execute(
                """INSERT INTO cuotas_cartera
                       (cuenta_id, numero, monto, fecha_vencimiento)
                   VALUES (%s, %s, %s, %s)""",
                (cuenta_id, plan["numero"], monto_abono, vencimiento),
            )
        cur.execute(
            """INSERT INTO reversiones_abonos (abono_id, usuario_id, motivo)
               VALUES (%s, %s, %s)""",
            (abono_id, request.user_id, motivo),
        )
        cur.execute(
            "UPDATE cuentas_cobrar SET saldo_pendiente = %s WHERE id = %s",
            (saldo_nuevo, cuenta_id),
        )
    db.commit()
    return jsonify({
        "message": "Abono reversado; el registro original se conservó",
        "cuenta_id": cuenta_id,
        "abono_id": abono_id,
        "saldo_pendiente": saldo_nuevo,
    })


@pos_bp.route("/cartera/<int:cuenta_id>/seguimientos", methods=["POST"])
@login_required
@admin_required
def registrar_seguimiento_cartera(cuenta_id: int):
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de seguimiento inválidos"}), 400

    resultados = ("contactado", "promesa_pago", "sin_compromiso", "no_responde", "numero_incorrecto")
    canales = ("llamada", "whatsapp", "presencial", "otro")
    resultado = d.get("resultado")
    canal = d.get("canal")
    if resultado not in resultados or canal not in canales:
        return jsonify({"error": "Selecciona un resultado y canal de contacto válidos"}), 400

    notas = str(d.get("notas") or "").strip()
    telefono = str(d.get("telefono") or "").strip()
    fecha_texto = str(d.get("proxima_fecha") or "").strip()
    if len(notas) > 1500 or len(telefono) > 30:
        return jsonify({"error": "Las notas o el teléfono exceden el máximo permitido"}), 400
    try:
        proxima_fecha = date.fromisoformat(fecha_texto) if fecha_texto else None
    except ValueError:
        return jsonify({"error": "La próxima fecha no es válida"}), 400
    if fecha_texto and proxima_fecha.isoformat() != fecha_texto:
        return jsonify({"error": "La próxima fecha no es válida"}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            "SELECT cliente_id FROM cuentas_cobrar WHERE id = %s FOR UPDATE",
            (cuenta_id,),
        )
        cuenta = cur.fetchone()
        if not cuenta:
            return jsonify({"error": "Cuenta por cobrar no encontrada"}), 404
        if telefono:
            cur.execute(
                "UPDATE clientes SET telefono = %s WHERE id = %s",
                (telefono, cuenta["cliente_id"]),
            )
        cur.execute(
            """INSERT INTO seguimientos_cartera
                   (cuenta_id, usuario_id, resultado, canal, notas, proxima_fecha, telefono)
               VALUES (%s, %s, %s, %s, %s, %s, %s)
               RETURNING id""",
            (
                cuenta_id, request.user_id, resultado, canal,
                notas or None, proxima_fecha, telefono or None,
            ),
        )
        seguimiento_id = cur.fetchone()["id"]
    db.commit()
    return jsonify({
        "message": "Seguimiento registrado",
        "cuenta_id": cuenta_id,
        "seguimiento_id": seguimiento_id,
    }), 201


@pos_bp.route("/cartera/<int:cuenta_id>/cuotas", methods=["PUT"])
@login_required
@admin_required
def actualizar_cuotas_cartera(cuenta_id: int):
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict) or not isinstance(d.get("cuotas"), list) or not d["cuotas"]:
        return jsonify({"error": "Debes enviar al menos una cuota"}), 400

    solicitadas = []
    try:
        for cuota in d["cuotas"]:
            if not isinstance(cuota, dict):
                raise ValueError("Datos de cuota inválidos")
            cuota_id = int(cuota["id"]) if cuota.get("id") not in (None, "") else None
            monto = round(float(cuota.get("monto", 0)), 2)
            vencimiento = _parsear_fecha_cartera(cuota.get("fecha_vencimiento"))
            if not math.isfinite(monto) or monto <= 0:
                raise ValueError("Cada cuota debe tener un monto mayor que cero")
            solicitadas.append({
                "id": cuota_id,
                "monto": monto,
                "vencimiento": vencimiento,
            })
    except (KeyError, TypeError, ValueError) as error:
        return jsonify({"error": str(error) or "Datos de cuota inválidos"}), 400

    ids = [cuota["id"] for cuota in solicitadas if cuota["id"] is not None]
    if len(ids) != len(set(ids)):
        return jsonify({"error": "No se puede repetir una cuota"}), 400

    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            "SELECT saldo_pendiente FROM cuentas_cobrar WHERE id = %s FOR UPDATE",
            (cuenta_id,),
        )
        cuenta = cur.fetchone()
        if not cuenta:
            return jsonify({"error": "Cuenta por cobrar no encontrada"}), 404
        saldo = round(float(cuenta["saldo_pendiente"]), 2)
        if saldo <= 0:
            return jsonify({"error": "No se pueden editar las cuotas de una cuenta pagada"}), 409

        cur.execute(
            """SELECT id, monto, abonado FROM cuotas_cartera
               WHERE cuenta_id = %s FOR UPDATE""",
            (cuenta_id,),
        )
        actuales = {cuota["id"]: cuota for cuota in cur.fetchall()}
        if any(cuota_id not in actuales for cuota_id in ids):
            return jsonify({"error": "Una cuota no pertenece a esta cuenta"}), 400

        por_id = {cuota["id"]: cuota for cuota in solicitadas if cuota["id"] is not None}
        if any(float(cuota["abonado"]) > 0 and cuota_id not in por_id for cuota_id, cuota in actuales.items()):
            return jsonify({"error": "No se pueden quitar cuotas que ya tienen abonos"}), 400

        saldo_programado = 0.0
        for cuota in solicitadas:
            abonado = float(actuales[cuota["id"]]["abonado"]) if cuota["id"] is not None else 0.0
            if cuota["monto"] < abonado:
                return jsonify({"error": "El monto de una cuota no puede ser menor a lo ya abonado"}), 400
            saldo_programado += cuota["monto"] - abonado
        if round(saldo_programado, 2) != saldo:
            return jsonify({"error": f"Las cuotas deben sumar el saldo pendiente de {saldo:.2f}"}), 400

        ids_conservados = set(ids)
        for cuota in solicitadas:
            if cuota["id"] is None:
                continue
            cur.execute(
                """UPDATE cuotas_cartera
                   SET monto = %s, fecha_vencimiento = %s
                   WHERE id = %s AND cuenta_id = %s""",
                (cuota["monto"], cuota["vencimiento"], cuota["id"], cuenta_id),
            )
        for cuota_id, cuota in actuales.items():
            if cuota_id not in ids_conservados:
                cur.execute("DELETE FROM cuotas_cartera WHERE id = %s", (cuota_id,))

        numero = max((cuota["numero"] for cuota in actuales.values()), default=0) + 1
        for cuota in solicitadas:
            if cuota["id"] is None:
                cur.execute(
                    """INSERT INTO cuotas_cartera
                           (cuenta_id, numero, monto, fecha_vencimiento)
                       VALUES (%s,%s,%s,%s)""",
                    (cuenta_id, numero, cuota["monto"], cuota["vencimiento"]),
                )
                numero += 1

    db.commit()
    return jsonify({"message": "Plan de cuotas actualizado", "cuenta_id": cuenta_id})


@pos_bp.route("/cartera/<int:cuenta_id>/abonos/<int:abono_id>", methods=["GET"])
@login_required
@admin_required
def detalle_abono_cartera(cuenta_id: int, abono_id: int):
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT a.id AS abono_id, a.monto, a.metodo_pago, a.notas,
                      a.monto_efectivo, a.monto_transferencia,
                      to_char(a.fecha AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY HH24:MI') AS fecha,
                      c.id AS cuenta_id, c.origen, c.venta_id, c.descripcion,
                      c.total AS total_cuenta,
                      cl.nombre AS cliente_nombre, cl.id AS cliente_numero,
                      u.nombre AS cajero,
                      r.motivo AS motivo_reversion,
                      to_char(r.fecha AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY HH24:MI') AS fecha_reversion,
                      ru.nombre AS usuario_reversion,
                      (r.id IS NOT NULL) AS revertido,
                      COALESCE((SELECT SUM(a2.monto)
                                  FROM abonos_cartera a2
                                 WHERE a2.cuenta_id = a.cuenta_id
                                   AND a2.id <= a.id
                                   AND NOT EXISTS (
                                       SELECT 1 FROM reversiones_abonos r2
                                       WHERE r2.abono_id = a2.id
                                   )), 0) AS abonado_acumulado
               FROM abonos_cartera a
               JOIN cuentas_cobrar c ON c.id = a.cuenta_id
               JOIN clientes cl ON cl.id = c.cliente_id
               JOIN usuarios_cajas u ON u.id = a.usuario_id
               LEFT JOIN reversiones_abonos r ON r.abono_id = a.id
               LEFT JOIN usuarios_cajas ru ON ru.id = r.usuario_id
               WHERE a.cuenta_id = %s AND a.id = %s""",
            (cuenta_id, abono_id),
        )
        abono = cur.fetchone()
    if not abono:
        return jsonify({"error": "Abono no encontrado"}), 404

    datos = dict(abono)
    datos["saldo_despues"] = round(float(datos["total_cuenta"]) - float(datos["abonado_acumulado"]), 2)
    datos["saldo_antes"] = round(datos["saldo_despues"] + float(datos["monto"]), 2)
    return jsonify({"abono": datos})


@pos_bp.route("/venta/<int:venta_id>/anular", methods=["PUT"])
@login_required
@admin_required
def anular_venta(venta_id: int):
    """Anula la venta y revierte el stock."""
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            "SELECT id, anulada FROM ventas WHERE id = %s FOR UPDATE", (venta_id,)
        )
        venta = cur.fetchone()
        if not venta:
            return jsonify({"error": "Venta no encontrada"}), 404
        if venta["anulada"]:
            return jsonify({"error": "La venta ya está anulada"}), 409

        cur.execute("SELECT id FROM bodegas WHERE principal=TRUE")
        bodega_principal = cur.fetchone()
        if not bodega_principal:
            return jsonify({"error": "No existe la bodega Principal"}), 409

        cur.execute(
            "SELECT id FROM cuentas_cobrar WHERE venta_id = %s FOR UPDATE",
            (venta_id,),
        )
        cuenta = cur.fetchone()
        if cuenta:
            cur.execute(
                "SELECT EXISTS(SELECT 1 FROM abonos_cartera WHERE cuenta_id = %s) AS tiene_abonos",
                (cuenta["id"],),
            )
            if cur.fetchone()["tiene_abonos"]:
                return jsonify({"error": "No se puede anular esta factura porque ya tiene abonos registrados"}), 409
            cur.execute("DELETE FROM cuentas_cobrar WHERE id = %s", (cuenta["id"],))

        # Revertir stock
        cur.execute(
            """SELECT producto_id, cantidad
               FROM detalle_ventas WHERE venta_id = %s""",
            (venta_id,),
        )
        for linea in cur.fetchall():
            cur.execute(
                "UPDATE productos SET stock_actual = stock_actual + %s WHERE id = %s",
                (linea["cantidad"], linea["producto_id"]),
            )
            cur.execute(
                """UPDATE inventario_bodegas
                   SET stock = stock + %s, actualizado_en = NOW()
                   WHERE bodega_id = %s AND producto_id = %s""",
                (linea["cantidad"], bodega_principal["id"], linea["producto_id"]),
            )
            cur.execute(
                """INSERT INTO movimientos_inventario
                   (tipo, bodega_origen_id, bodega_destino_id, usuario_id, producto_id, cantidad, referencia)
                   VALUES ('anulacion_venta', NULL, %s, %s, %s, %s, %s)""",
                (
                    bodega_principal["id"], request.user_id, linea["producto_id"],
                    linea["cantidad"], f"Anulación venta #{venta_id}",
                ),
            )

        cur.execute(
            "UPDATE ventas SET anulada = TRUE WHERE id = %s", (venta_id,)
        )
    db.commit()
    return jsonify({"message": f"Venta #{venta_id} anulada y stock revertido"})


@pos_bp.route("/ventas/hoy", methods=["GET"])
@login_required
def ventas_hoy():
    """Resumen del día para el dashboard del backoffice."""
    is_admin = request.user_rol == "admin"
    uid      = request.user_id   # int, validated by verify_token

    db = get_db()
    with db.cursor() as cur:
        fecha_hoy = "(NOW() AT TIME ZONE 'America/Bogota')::date"

        if is_admin:
            cur.execute(
                f"""SELECT
                    COUNT(*)                                                                      AS total_ventas,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.fecha::date = {fecha_hoy}), 0)
                                                                                                  AS total_general,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'efectivo' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.metodo_pago = 'efectivo'
                                    AND a.fecha::date = {fecha_hoy}), 0) AS efectivo,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'transferencia' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.metodo_pago = 'transferencia'
                                    AND a.fecha::date = {fecha_hoy}), 0) AS transferencia,
                    COALESCE(SUM(CASE WHEN tipo_venta  = 'detal'         THEN total ELSE 0 END), 0) AS total_detal,
                    COALESCE(SUM(CASE WHEN tipo_venta  = 'mayoreo'       THEN total ELSE 0 END), 0) AS total_mayoreo
                   FROM ventas
                   WHERE fecha::date = {fecha_hoy}
                     AND anulada = FALSE"""
            )
        else:
            cur.execute(
                f"""SELECT
                    COUNT(*)                                                                      AS total_ventas,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.fecha::date = {fecha_hoy}
                                    AND a.usuario_id = %s), 0)
                                                                                                  AS total_general,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'efectivo' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.metodo_pago = 'efectivo'
                                    AND a.fecha::date = {fecha_hoy}
                                    AND a.usuario_id = %s), 0) AS efectivo,
                    COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'transferencia' THEN total ELSE 0 END), 0)
                      + COALESCE((SELECT SUM(a.monto) FROM abonos_cartera a
                                  WHERE a.metodo_pago = 'transferencia'
                                    AND a.fecha::date = {fecha_hoy}
                                    AND a.usuario_id = %s), 0) AS transferencia,
                    COALESCE(SUM(CASE WHEN tipo_venta  = 'detal'         THEN total ELSE 0 END), 0) AS total_detal,
                    COALESCE(SUM(CASE WHEN tipo_venta  = 'mayoreo'       THEN total ELSE 0 END), 0) AS total_mayoreo
                   FROM ventas
                   WHERE fecha::date = {fecha_hoy}
                     AND anulada = FALSE
                     AND usuario_id = %s""",
                (uid, uid, uid, uid),
            )
        resumen = cur.fetchone()

        if is_admin:
            cur.execute(
                f"""SELECT v.id, v.tipo_venta, v.tipo_pago, v.total, v.metodo_pago,
                          to_char(v.fecha AT TIME ZONE 'America/Bogota', 'HH24:MI') AS hora,
                          u.nombre AS cajero
                   FROM   ventas v
                   JOIN   usuarios_cajas u ON u.id = v.usuario_id
                   WHERE  v.fecha::date = {fecha_hoy}
                     AND  v.anulada = FALSE
                   ORDER  BY v.id DESC
                   LIMIT  20"""
            )
        else:
            cur.execute(
                f"""SELECT v.id, v.tipo_venta, v.tipo_pago, v.total, v.metodo_pago,
                          to_char(v.fecha AT TIME ZONE 'America/Bogota', 'HH24:MI') AS hora,
                          u.nombre AS cajero
                   FROM   ventas v
                   JOIN   usuarios_cajas u ON u.id = v.usuario_id
                   WHERE  v.fecha::date = {fecha_hoy}
                     AND  v.anulada = FALSE
                     AND  v.usuario_id = %s
                   ORDER  BY v.id DESC
                   LIMIT  20""",
                (uid,),
            )
        ultimas = cur.fetchall()

        # Productos más vendidos hoy
        if is_admin:
            cur.execute(
                f"""SELECT dv.nombre_snapshot AS nombre,
                          SUM(dv.cantidad)   AS unidades,
                          SUM(dv.subtotal)   AS total
                   FROM   detalle_ventas dv
                   JOIN   ventas v ON v.id = dv.venta_id
                   WHERE  v.fecha::date = {fecha_hoy}
                     AND  v.anulada = FALSE
                   GROUP  BY dv.nombre_snapshot
                   ORDER  BY unidades DESC
                   LIMIT  5"""
            )
        else:
            cur.execute(
                f"""SELECT dv.nombre_snapshot AS nombre,
                          SUM(dv.cantidad)   AS unidades,
                          SUM(dv.subtotal)   AS total
                   FROM   detalle_ventas dv
                   JOIN   ventas v ON v.id = dv.venta_id
                   WHERE  v.fecha::date = {fecha_hoy}
                     AND  v.anulada = FALSE
                     AND  v.usuario_id = %s
                   GROUP  BY dv.nombre_snapshot
                   ORDER  BY unidades DESC
                   LIMIT  5""",
                (uid,),
            )
        top_productos = cur.fetchall()

    return jsonify({
        "resumen":       dict(resumen),
        "ultimas":       [dict(u) for u in ultimas],
        "top_productos": [dict(p) for p in top_productos],
    })


@pos_bp.route("/ventas/historial", methods=["GET"])
@login_required
@admin_required
def ventas_historial():
    """
    Historial paginado de ventas para el backoffice.
    Parámetros opcionales:
      ?desde=YYYY-MM-DD   fecha inicio (default: hoy)
      ?hasta=YYYY-MM-DD   fecha fin    (default: hoy)
      ?page=1             página
      ?per_page=50        resultados por página
    """
    desde    = request.args.get("desde")
    hasta    = request.args.get("hasta")
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, int(request.args.get("per_page", 50)))
    offset   = (page - 1) * per_page

    db = get_db()
    with db.cursor() as cur:
        # Filtros de fecha
        conds  = ["v.anulada = FALSE"]
        params = []
        if desde:
            conds.append("v.fecha::date >= %s")
            params.append(desde)
        if hasta:
            conds.append("v.fecha::date <= %s")
            params.append(hasta)
        if not desde and not hasta:
            conds.append("v.fecha::date = (NOW() AT TIME ZONE 'America/Bogota')::date")

        where = " AND ".join(conds)

        # Totales del rango
        cur.execute(
            f"""SELECT
                COUNT(*)                                                                        AS total_ventas,
                COALESCE(SUM(total), 0)                                                         AS total_general,
                COALESCE(SUM(CASE WHEN metodo_pago='efectivo'      THEN total ELSE 0 END), 0)   AS efectivo,
                COALESCE(SUM(CASE WHEN metodo_pago='transferencia' THEN total ELSE 0 END), 0)   AS transferencia,
                COALESCE(SUM(CASE WHEN tipo_venta='detal'          THEN total ELSE 0 END), 0)   AS total_detal,
                COALESCE(SUM(CASE WHEN tipo_venta='mayoreo'        THEN total ELSE 0 END), 0)   AS total_mayoreo
               FROM ventas v WHERE {where}""",
            params,
        )
        resumen = cur.fetchone()

        # Registros paginados
        cur.execute(
            f"""SELECT v.id,
                       to_char(v.fecha AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY') AS fecha,
                       to_char(v.fecha AT TIME ZONE 'America/Bogota', 'HH24:MI')    AS hora,
                       u.nombre    AS cajero,
                       v.tipo_venta, v.tipo_pago, v.metodo_pago,
                       v.subtotal, v.descuento, v.total, v.anulada
               FROM   ventas v
               JOIN   usuarios_cajas u ON u.id = v.usuario_id
               WHERE  {where}
               ORDER  BY v.id DESC
               LIMIT  %s OFFSET %s""",
            params + [per_page, offset],
        )
        ventas = cur.fetchall()

    return jsonify({
        "resumen": dict(resumen),
        "ventas":  [dict(v) for v in ventas],
        "page":     page,
        "per_page": per_page,
        "total":    resumen["total_ventas"],
    })


@pos_bp.route("/ventas/recibos", methods=["GET"])
@login_required
def historial_recibos():
    """Ventas activas para reimpresión; cajeros solo consultan sus ventas."""
    venta_id = request.args.get("venta_id", "").strip()
    if venta_id:
        try:
            venta_id = int(venta_id)
        except ValueError:
            return jsonify({"error": "El número de venta debe ser un entero"}), 400
        if venta_id < 1:
            return jsonify({"error": "El número de venta debe ser mayor que cero"}), 400

    try:
        page = max(1, int(request.args.get("page", 1)))
        per_page = min(100, max(1, int(request.args.get("per_page", 50))))
    except ValueError:
        return jsonify({"error": "La paginación no es válida"}), 400
    offset = (page - 1) * per_page

    condiciones = ["v.anulada = FALSE"]
    parametros = []
    if request.user_rol != "admin":
        condiciones.append("v.usuario_id = %s")
        parametros.append(request.user_id)
    if venta_id:
        condiciones.append("v.id = %s")
        parametros.append(venta_id)
    else:
        desde = request.args.get("desde") or date.today().isoformat()
        hasta = request.args.get("hasta") or desde
        try:
            fecha_desde = date.fromisoformat(desde)
            fecha_hasta = date.fromisoformat(hasta)
        except ValueError:
            return jsonify({"error": "Las fechas deben tener formato YYYY-MM-DD"}), 400
        if fecha_hasta < fecha_desde:
            return jsonify({"error": "La fecha final no puede ser anterior a la inicial"}), 400
        condiciones.extend([
            "(v.fecha AT TIME ZONE 'America/Bogota')::date >= %s",
            "(v.fecha AT TIME ZONE 'America/Bogota')::date <= %s",
        ])
        parametros.extend([desde, hasta])

    where = " AND ".join(condiciones)
    db = get_db()
    with db.cursor() as cur:
        cur.execute(f"SELECT COUNT(*) AS total FROM ventas v WHERE {where}", parametros)
        total = cur.fetchone()["total"]
        cur.execute(
            f"""SELECT v.id,
                       to_char(v.fecha AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY') AS fecha,
                       to_char(v.fecha AT TIME ZONE 'America/Bogota', 'HH24:MI') AS hora,
                       u.nombre AS cajero,
                       v.tipo_venta, v.tipo_pago, v.metodo_pago, v.total
                FROM ventas v
                JOIN usuarios_cajas u ON u.id = v.usuario_id
                WHERE {where}
                ORDER BY v.fecha DESC, v.id DESC
                LIMIT %s OFFSET %s""",
            parametros + [per_page, offset],
        )
        ventas = cur.fetchall()

    return jsonify({
        "ventas": [dict(venta) for venta in ventas],
        "page": page,
        "per_page": per_page,
        "total": total,
    })


# ═══════════════════════════════════════════════════════════════
# REPORTES
# ═══════════════════════════════════════════════════════════════

def _validar_rango_reportes(desde, hasta):
    if not desde:
        desde = date.today().isoformat()
    if not hasta:
        hasta = desde
    try:
        fecha_desde = date.fromisoformat(desde)
        fecha_hasta = date.fromisoformat(hasta)
    except ValueError:
        return None, None, "Las fechas deben tener formato YYYY-MM-DD"
    if fecha_hasta < fecha_desde:
        return None, None, "La fecha final no puede ser anterior a la inicial"
    if (fecha_hasta - fecha_desde).days > 366:
        return None, None, "El rango máximo permitido es de 366 días"
    return desde, hasta, None


def _obtener_reporte(desde, hasta):
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT
                 COUNT(*) AS transacciones,
                 COALESCE(SUM(subtotal), 0) AS ventas_brutas,
                 COALESCE(SUM(descuento), 0) AS descuentos,
                 COALESCE(SUM(total), 0) AS ventas_netas,
                 COALESCE(SUM(CASE WHEN tipo_venta='detal' THEN total ELSE 0 END), 0) AS detal,
                 COALESCE(SUM(CASE WHEN tipo_venta='mayoreo' THEN total ELSE 0 END), 0) AS mayoreo,
                 COALESCE(SUM(CASE WHEN metodo_pago='efectivo' THEN total ELSE 0 END), 0) AS efectivo,
                 COALESCE(SUM(CASE WHEN metodo_pago='transferencia' THEN total ELSE 0 END), 0) AS transferencia,
                 COALESCE(SUM(CASE WHEN metodo_pago='mixto' THEN total ELSE 0 END), 0) AS mixto,
                 COALESCE(SUM(CASE WHEN tipo_pago='credito' THEN total ELSE 0 END), 0) AS credito
               FROM ventas
               WHERE fecha::date BETWEEN %s::date AND %s::date
                 AND anulada = FALSE""",
            (desde, hasta),
        )
        resumen = cur.fetchone()

        cur.execute(
            """SELECT COALESCE(SUM(dv.cantidad), 0) AS unidades,
                      COALESCE(SUM(dv.subtotal -
                                   dv.cantidad * COALESCE(p.costo, 0)), 0) AS utilidad
               FROM detalle_ventas dv
               JOIN ventas v ON v.id = dv.venta_id
               JOIN productos p ON p.id = dv.producto_id
               WHERE v.fecha::date BETWEEN %s::date AND %s::date
                 AND v.anulada = FALSE""",
            (desde, hasta),
        )
        rentabilidad = cur.fetchone()

        cur.execute(
            """WITH ventas_dia AS (
                   SELECT to_char(v.fecha AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS fecha,
                          COUNT(*) AS transacciones,
                          COALESCE(SUM(v.total), 0) AS total
                     FROM ventas v
                    WHERE v.fecha::date BETWEEN %s::date AND %s::date
                      AND v.anulada = FALSE
                    GROUP BY to_char(v.fecha AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')
               ),
               unidades_dia AS (
                   SELECT to_char(v.fecha AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS fecha,
                          COALESCE(SUM(dv.cantidad), 0) AS unidades
                     FROM detalle_ventas dv
                     JOIN ventas v ON v.id = dv.venta_id
                    WHERE v.fecha::date BETWEEN %s::date AND %s::date
                      AND v.anulada = FALSE
                    GROUP BY to_char(v.fecha AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')
               )
               SELECT vd.fecha, vd.transacciones, vd.total,
                      COALESCE(ud.unidades, 0) AS unidades
                 FROM ventas_dia vd
                 LEFT JOIN unidades_dia ud ON ud.fecha = vd.fecha
                ORDER BY vd.fecha""",
            (desde, hasta, desde, hasta),
        )
        tendencia = cur.fetchall()

        cur.execute(
            """WITH ventas_cajero AS (
                   SELECT v.usuario_id, u.nombre AS cajero,
                          COUNT(*) AS transacciones,
                          COALESCE(SUM(v.total), 0) AS total
                     FROM ventas v
                     JOIN usuarios_cajas u ON u.id = v.usuario_id
                    WHERE v.fecha::date BETWEEN %s::date AND %s::date
                      AND v.anulada = FALSE
                    GROUP BY v.usuario_id, u.nombre
               ),
               unidades_cajero AS (
                   SELECT v.usuario_id,
                          COALESCE(SUM(dv.cantidad), 0) AS unidades
                     FROM detalle_ventas dv
                     JOIN ventas v ON v.id = dv.venta_id
                    WHERE v.fecha::date BETWEEN %s::date AND %s::date
                      AND v.anulada = FALSE
                    GROUP BY v.usuario_id
               )
               SELECT vc.cajero, vc.transacciones, vc.total,
                      COALESCE(uc.unidades, 0) AS unidades
                 FROM ventas_cajero vc
                 LEFT JOIN unidades_cajero uc ON uc.usuario_id = vc.usuario_id
                ORDER BY vc.total DESC""",
            (desde, hasta, desde, hasta),
        )
        cajeros = cur.fetchall()

        cur.execute(
            """SELECT COALESCE(c.nombre, 'Sin categoría') AS categoria,
                      COUNT(DISTINCT dv.venta_id) AS ventas,
                      COALESCE(SUM(dv.cantidad), 0) AS unidades,
                      COALESCE(SUM(dv.subtotal), 0) AS total,
                      COALESCE(SUM(dv.subtotal - dv.cantidad * COALESCE(p.costo, 0)), 0) AS utilidad
               FROM detalle_ventas dv
               JOIN ventas v ON v.id = dv.venta_id
               JOIN productos p ON p.id = dv.producto_id
               LEFT JOIN categorias c ON c.id = p.categoria_id
               WHERE v.fecha::date BETWEEN %s::date AND %s::date
                 AND v.anulada = FALSE
               GROUP BY COALESCE(c.nombre, 'Sin categoría')
               ORDER BY total DESC""",
            (desde, hasta),
        )
        categorias = cur.fetchall()

        cur.execute(
            """SELECT dv.nombre_snapshot AS nombre,
                      COALESCE(p.referencia, '') AS referencia,
                      COALESCE(SUM(dv.cantidad), 0) AS unidades,
                      COALESCE(SUM(dv.subtotal), 0) AS total,
                      COALESCE(SUM(dv.subtotal - dv.cantidad * COALESCE(p.costo, 0)), 0) AS utilidad
               FROM detalle_ventas dv
               JOIN ventas v ON v.id = dv.venta_id
               JOIN productos p ON p.id = dv.producto_id
               WHERE v.fecha::date BETWEEN %s::date AND %s::date
                 AND v.anulada = FALSE
               GROUP BY dv.nombre_snapshot, p.referencia
               ORDER BY unidades DESC
               LIMIT 10""",
            (desde, hasta),
        )
        mas_vendidos = cur.fetchall()

        cur.execute(
            """SELECT dv.nombre_snapshot AS nombre,
                      COALESCE(p.referencia, '') AS referencia,
                      COALESCE(SUM(dv.cantidad), 0) AS unidades,
                      COALESCE(SUM(dv.subtotal), 0) AS total
               FROM detalle_ventas dv
               JOIN ventas v ON v.id = dv.venta_id
               JOIN productos p ON p.id = dv.producto_id
               WHERE v.fecha::date BETWEEN %s::date AND %s::date
                 AND v.anulada = FALSE
               GROUP BY dv.nombre_snapshot, p.referencia
               ORDER BY unidades ASC, total ASC
               LIMIT 10""",
            (desde, hasta),
        )
        menos_vendidos = cur.fetchall()

    utilidad = rentabilidad["utilidad"]
    ventas_netas = resumen["ventas_netas"]
    margen = (float(utilidad) / float(ventas_netas) * 100) if float(ventas_netas) else 0

    return {
        "desde": desde,
        "hasta": hasta,
        "resumen": dict(resumen),
        "unidades": rentabilidad["unidades"],
        "utilidad": utilidad,
        "margen": round(margen, 2),
        "ticket_promedio": round(float(ventas_netas) / int(resumen["transacciones"]), 2)
                           if resumen["transacciones"] else 0,
        "tendencia": [dict(r) for r in tendencia],
        "cajeros": [dict(r) for r in cajeros],
        "categorias": [dict(r) for r in categorias],
        "mas_vendidos": [dict(r) for r in mas_vendidos],
        "menos_vendidos": [dict(r) for r in menos_vendidos],
    }


@pos_bp.route("/reportes", methods=["GET"])
@login_required
@admin_required
def reportes():
    desde, hasta, error = _validar_rango_reportes(
        request.args.get("desde"), request.args.get("hasta")
    )
    if error:
        return jsonify({"error": error}), 400
    return jsonify(_obtener_reporte(desde, hasta))


@pos_bp.route("/reportes/excel", methods=["GET"])
@login_required
@admin_required
def reportes_excel():
    desde, hasta, error = _validar_rango_reportes(
        request.args.get("desde"), request.args.get("hasta")
    )
    if error:
        return jsonify({"error": error}), 400

    reporte = _obtener_reporte(desde, hasta)
    libro = Workbook()
    hoja = libro.active
    hoja.title = "Resumen"
    hoja.append(["Reporte de ventas", desde, hasta])
    hoja.append(["Ventas netas", float(reporte["resumen"]["ventas_netas"])])
    hoja.append(["Ventas brutas", float(reporte["resumen"]["ventas_brutas"])])
    hoja.append(["Descuentos", float(reporte["resumen"]["descuentos"])])
    hoja.append(["Transacciones", reporte["resumen"]["transacciones"]])
    hoja.append(["Unidades", reporte["unidades"]])
    hoja.append(["Ticket promedio", reporte["ticket_promedio"]])
    hoja.append(["Utilidad estimada", float(reporte["utilidad"])])
    hoja.append(["Margen estimado (%)", reporte["margen"]])
    for cell in hoja[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="4F46E5")

    hojas = [
        ("Cajeros", ["Cajero", "Transacciones", "Unidades", "Total"], reporte["cajeros"],
         lambda r: [r["cajero"], r["transacciones"], r["unidades"], float(r["total"])]),
        ("Categorias", ["Categoría", "Ventas", "Unidades", "Total", "Utilidad"], reporte["categorias"],
         lambda r: [r["categoria"], r["ventas"], r["unidades"], float(r["total"]), float(r["utilidad"])]),
        ("Mas vendidos", ["Producto", "Referencia", "Unidades", "Total", "Utilidad"], reporte["mas_vendidos"],
         lambda r: [r["nombre"], r["referencia"], r["unidades"], float(r["total"]), float(r["utilidad"])]),
        ("Menos vendidos", ["Producto", "Referencia", "Unidades", "Total"], reporte["menos_vendidos"],
         lambda r: [r["nombre"], r["referencia"], r["unidades"], float(r["total"])]),
        ("Tendencia", ["Fecha", "Transacciones", "Unidades", "Total"], reporte["tendencia"],
         lambda r: [r["fecha"], r["transacciones"], r["unidades"], float(r["total"])]),
    ]
    for titulo, encabezados, filas, convertir in hojas:
        ws = libro.create_sheet(titulo)
        ws.append(encabezados)
        for cell in ws[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="4F46E5")
        for fila in filas:
            ws.append(convertir(fila))
        ws.freeze_panes = "A2"
        for columna in ws.columns:
            ancho = min(42, max(len(str(celda.value or "")) + 2 for celda in columna))
            ws.column_dimensions[columna[0].column_letter].width = ancho

    salida = io.BytesIO()
    libro.save(salida)
    salida.seek(0)
    return send_file(
        salida,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=f"reporte-{desde}-a-{hasta}.xlsx",
    )


# ═══════════════════════════════════════════════════════════════
# CIERRE DE CAJA
# ═══════════════════════════════════════════════════════════════

def _resumen_cierre_usuario(cur, usuario_id):
    cur.execute(
        """WITH ventas_usuario AS (
               SELECT COUNT(*) FILTER (WHERE tipo_pago = 'contado') AS transacciones,
                      COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'efectivo'
                                        THEN total ELSE 0 END), 0) AS efectivo,
                      COALESCE(SUM(CASE WHEN tipo_pago = 'contado' AND metodo_pago = 'transferencia'
                                        THEN total ELSE 0 END), 0) AS transferencia,
                      COALESCE(SUM(CASE WHEN tipo_pago = 'contado' THEN total ELSE 0 END), 0) AS total
                 FROM ventas
                WHERE (fecha AT TIME ZONE 'America/Bogota')::date
                        = (NOW() AT TIME ZONE 'America/Bogota')::date
                  AND usuario_id = %s
                  AND anulada = FALSE
           ),
           abonos_usuario AS (
               SELECT COUNT(*) AS transacciones,
                      COALESCE(SUM(a.monto_efectivo), 0) AS efectivo,
                      COALESCE(SUM(a.monto_transferencia), 0) AS transferencia,
                      COALESCE(SUM(a.monto), 0) AS total
                 FROM abonos_cartera a
                WHERE a.usuario_id = %s
                  AND (a.fecha AT TIME ZONE 'America/Bogota')::date
                        = (NOW() AT TIME ZONE 'America/Bogota')::date
                  AND NOT EXISTS (
                      SELECT 1 FROM reversiones_abonos r WHERE r.abono_id = a.id
                  )
           )
           SELECT v.transacciones + a.transacciones AS total_transacciones,
                  v.efectivo + a.efectivo AS total_efectivo,
                  v.transferencia + a.transferencia AS total_transferencia,
                  v.total + a.total AS total_general
             FROM ventas_usuario v
             CROSS JOIN abonos_usuario a""",
        (usuario_id, usuario_id),
    )
    return cur.fetchone()


@pos_bp.route("/cierre-caja/resumen", methods=["GET"])
@login_required
def resumen_cierre_caja():
    """Previsualiza solo los movimientos del usuario autenticado, en hora de Bogotá."""
    db = get_db()
    with db.cursor() as cur:
        resumen = _resumen_cierre_usuario(cur, request.user_id)
    return jsonify({"cajero": request.user_nombre, "resumen": dict(resumen)})


@pos_bp.route("/cierre-caja", methods=["POST"])
@login_required
def cierre_caja():
    d = request.get_json(silent=True) or {}
    if not isinstance(d, dict):
        return jsonify({"error": "Datos de cierre inválidos"}), 400
    notas = d.get("notas", "")
    if not isinstance(notas, str) or len(notas) > 1000:
        return jsonify({"error": "Las notas deben ser texto de hasta 1000 caracteres"}), 400

    db = get_db()
    with db.cursor() as cur:
        res = _resumen_cierre_usuario(cur, request.user_id)

        cur.execute(
            """INSERT INTO cierres_caja
                   (usuario_id, total_transacciones, total_efectivo,
                    total_transferencia, total_general, notas)
               VALUES (%s,%s,%s,%s,%s,%s)
               RETURNING id""",
            (
                request.user_id,
                res["total_transacciones"],
                res["total_efectivo"],
                res["total_transferencia"],
                res["total_general"],
                notas.strip(),
            ),
        )
        cierre_id = cur.fetchone()["id"]
    db.commit()
    return jsonify({"message": "Cierre registrado", "cierre_id": cierre_id, "resumen": dict(res)})


@pos_bp.route("/cierres-caja", methods=["GET"])
@login_required
@admin_required
def historial_cierres():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT cc.id, u.nombre AS cajero,
                      cc.total_transacciones, cc.total_efectivo,
                      cc.total_transferencia, cc.total_general,
                      to_char(cc.fecha AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY HH24:MI') AS fecha
               FROM   cierres_caja cc
               JOIN   usuarios_cajas u ON u.id = cc.usuario_id
               ORDER  BY cc.id DESC
               LIMIT  50"""
        )
        rows = cur.fetchall()
    return jsonify([dict(r) for r in rows])


# ═══════════════════════════════════════════════════════════════
# USUARIOS (backoffice admin)
# ═══════════════════════════════════════════════════════════════

@pos_bp.route("/usuarios", methods=["GET"])
@login_required
@admin_required
def listar_usuarios():
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            """SELECT id, nombre, usuario, rol, activo,
                      to_char(creado_en AT TIME ZONE 'America/Bogota',
                              'DD/MM/YYYY') AS creado_en
               FROM   usuarios_cajas
               ORDER  BY id"""
        )
        rows = cur.fetchall()
    return jsonify([dict(r) for r in rows])


@pos_bp.route("/usuarios", methods=["POST"])
@login_required
@admin_required
def crear_usuario():
    d = request.get_json(silent=True) or {}
    requeridos = ("nombre", "usuario", "pin")
    if not all(d.get(k) for k in requeridos):
        return jsonify({"error": f"Campos requeridos: {', '.join(requeridos)}"}), 400

    rol = d.get("rol", "cajero")
    if rol not in ("admin", "cajero"):
        return jsonify({"error": "rol debe ser 'admin' o 'cajero'"}), 400

    db = get_db()
    with db.cursor() as cur:
        try:
            cur.execute(
                """INSERT INTO usuarios_cajas (nombre, usuario, pin_hash, rol)
                   VALUES (%s, %s, %s, %s)
                   RETURNING id""",
                (d["nombre"], d["usuario"], hash_pin(str(d["pin"])), rol),
            )
            nuevo_id = cur.fetchone()["id"]
        except Exception as e:
            db.rollback()
            return jsonify({"error": "El nombre de usuario ya existe"}), 409
    db.commit()
    return jsonify({"id": nuevo_id, "message": "Usuario creado"}), 201


@pos_bp.route("/usuarios/<int:user_id>", methods=["PUT"])
@login_required
@admin_required
def editar_usuario(user_id: int):
    d  = request.get_json(silent=True) or {}
    db = get_db()
    with db.cursor() as cur:
        cur.execute("SELECT id FROM usuarios_cajas WHERE id = %s", (user_id,))
        if not cur.fetchone():
            return jsonify({"error": "Usuario no encontrado"}), 404

        campos = {
            "nombre":   d.get("nombre"),
            "usuario":  d.get("usuario"),
            "pin_hash": hash_pin(str(d["pin"])) if d.get("pin") else None,
            "rol":      d.get("rol"),
            "activo":   d.get("activo"),
        }
        set_clause, vals = _build_update(campos)
        if not set_clause:
            return jsonify({"error": "Sin campos para actualizar"}), 400
        vals.append(user_id)
        cur.execute(f"UPDATE usuarios_cajas SET {set_clause} WHERE id = %s", vals)
    db.commit()
    return jsonify({"message": "Usuario actualizado"})


@pos_bp.route("/usuarios/<int:user_id>", methods=["DELETE"])
@login_required
@admin_required
def eliminar_usuario(user_id: int):
    if user_id == request.user_id:
        return jsonify({"error": "No puedes desactivar tu propio usuario"}), 400
    db = get_db()
    with db.cursor() as cur:
        cur.execute(
            "UPDATE usuarios_cajas SET activo = FALSE WHERE id = %s", (user_id,)
        )
    db.commit()
    return jsonify({"message": "Usuario desactivado"})


# ═══════════════════════════════════════════════════════════════
# UTILIDADES INTERNAS
# ═══════════════════════════════════════════════════════════════

def _resolver_cliente(cur, cliente: dict) -> int:
    nombre = str(cliente.get("nombre", "")).strip()
    telefono = str(cliente.get("telefono", "")).strip() or None
    numero = cliente.get("numero_cliente")
    if numero not in (None, ""):
        if isinstance(numero, bool):
            raise ValueError("El número de cliente debe ser válido")
        try:
            numero = int(numero)
        except (TypeError, ValueError) as error:
            raise ValueError("El número de cliente debe ser válido") from error
        if not 0 < numero <= 2147483647:
            raise ValueError("El número de cliente debe estar entre 1 y 2147483647")
        cur.execute(
            """UPDATE clientes
                  SET nombre = COALESCE(NULLIF(%s, ''), nombre),
                      telefono = COALESCE(%s, telefono)
                WHERE id = %s
            RETURNING id""",
            (nombre, telefono, numero),
        )
        existente = cur.fetchone()
        if not existente:
            raise ValueError(f"No existe el cliente número {numero}")
        return existente["id"]

    if not nombre:
        raise ValueError("El nombre del cliente es obligatorio")
    cur.execute(
        """INSERT INTO clientes (nombre, telefono)
           VALUES (%s,%s)
           RETURNING id""",
        (nombre, telefono),
    )
    return cur.fetchone()["id"]


def _leer_filas_cartera(contenido: bytes, extension: str) -> list[list]:
    if extension == "csv":
        try:
            texto = contenido.decode("utf-8-sig")
        except UnicodeDecodeError:
            texto = contenido.decode("cp1252")
        muestra = texto[:8192]
        try:
            delimitador = csv.Sniffer().sniff(muestra, delimiters=";,\t").delimiter
        except csv.Error:
            delimitador = ";"
        filas = []
        for fila in csv.reader(io.StringIO(texto), delimiter=delimitador):
            filas.append(fila)
            if len(filas) > 5001:
                break
        return filas

    libro = load_workbook(io.BytesIO(contenido), read_only=True, data_only=True)
    try:
        filas = []
        for fila in libro.active.iter_rows(values_only=True):
            filas.append(list(fila))
            if len(filas) > 5001:
                break
        return filas
    finally:
        libro.close()


def _normalizar_encabezado(valor) -> str:
    texto = unicodedata.normalize("NFKD", str(valor or "").strip().lower())
    texto = "".join(caracter for caracter in texto if not unicodedata.combining(caracter))
    return re.sub(r"[^a-z0-9]+", "_", texto).strip("_")


def _mapear_columnas_cartera(encabezados: list[str]) -> dict[str, int]:
    alias = {
        "nombre": {"nombre", "cliente", "nombre_cliente"},
        "numero_cliente": {"numero_cliente", "numero", "codigo_cliente", "id_cliente"},
        "saldo": {"saldo_pendiente", "saldo", "saldo_actual", "pendiente", "deuda"},
        "vencimiento": {"fecha_vencimiento", "vencimiento", "fecha_limite", "fecha_de_vencimiento"},
        "descripcion": {"descripcion", "detalle", "factura", "referencia"},
    }
    columnas = {}
    for indice, encabezado in enumerate(encabezados):
        for clave, nombres in alias.items():
            if encabezado in nombres and clave not in columnas:
                columnas[clave] = indice
    return columnas


def _valor_columna(fila: list, indice: int | None):
    if indice is None or indice >= len(fila):
        return None
    return fila[indice]


def _normalizar_numero_cliente(valor) -> int | None:
    if valor is None:
        return None
    if isinstance(valor, bool):
        raise ValueError("Número de cliente inválido")
    if isinstance(valor, float):
        if not valor.is_integer():
            raise ValueError("El número de cliente debe ser entero")
        valor = int(valor)
    if isinstance(valor, str):
        valor = valor.strip()
        if not valor:
            return None
    try:
        numero = int(valor)
    except (TypeError, ValueError) as error:
        raise ValueError("Número de cliente inválido") from error
    if not 0 < numero <= 2147483647:
        raise ValueError("El número de cliente debe estar entre 1 y 2147483647")
    return numero


def _parsear_saldo_cartera(valor) -> float:
    if isinstance(valor, bool) or valor is None:
        raise ValueError("Saldo inválido")
    if isinstance(valor, (int, float)):
        return round(float(valor), 2)

    texto = re.sub(r"[^0-9,.\-]", "", str(valor).strip())
    if not texto:
        raise ValueError("Saldo inválido")
    if "," in texto and "." in texto:
        if texto.rfind(",") > texto.rfind("."):
            texto = texto.replace(".", "").replace(",", ".")
        else:
            texto = texto.replace(",", "")
    elif "," in texto:
        if texto.count(",") > 1 or len(texto.rsplit(",", 1)[-1]) == 3:
            texto = texto.replace(",", "")
        else:
            texto = texto.replace(",", ".")
    elif "." in texto and (texto.count(".") > 1 or len(texto.rsplit(".", 1)[-1]) == 3):
        texto = texto.replace(".", "")
    try:
        return round(float(texto), 2)
    except ValueError as error:
        raise ValueError("Saldo inválido") from error


def _parsear_fecha_cartera(valor) -> date:
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    texto = str(valor or "").strip()
    for formato in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(texto, formato).date()
        except ValueError:
            continue
    raise ValueError("Fecha inválida; usa DD/MM/AAAA o AAAA-MM-DD")


def _resolver_categoria(cur, nombre: str | None) -> int | None:
    """Devuelve el id de la categoría; la crea si no existe."""
    if not nombre:
        return None
    cur.execute("SELECT id FROM categorias WHERE nombre = %s", (nombre,))
    row = cur.fetchone()
    if row:
        return row["id"]
    cur.execute(
        "INSERT INTO categorias (nombre) VALUES (%s) RETURNING id", (nombre,)
    )
    return cur.fetchone()["id"]


def _build_update(campos: dict) -> tuple[str, list]:
    """
    Construye la cláusula SET y la lista de valores para un UPDATE dinámico,
    ignorando los campos cuyo valor es None.
    """
    parts  = []
    values = []
    for col, val in campos.items():
        if val is not None:
            parts.append(f"{col} = %s")
            values.append(val)
    return ", ".join(parts), values
