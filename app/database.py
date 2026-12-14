"""
database.py — Capa de acceso a datos PostgreSQL
Usa psycopg3 (psycopg) con conexiones nativas.
Cada request obtiene una conexión del pool y la devuelve al finalizar.
"""

import click
from decimal import Decimal
from urllib.parse import urlparse
import psycopg
import psycopg.rows
import psycopg_pool
from flask import current_app, g

# Pool global; se inicializa una sola vez en init_db()
_pool: psycopg_pool.ConnectionPool | None = None


# ─────────────────────────────────────────────
# Pool helpers
# ─────────────────────────────────────────────

def _build_pool(app) -> psycopg_pool.ConnectionPool:
    """Crea el pool a partir de la config de la app."""
    return psycopg_pool.ConnectionPool(
        app.config["DATABASE_URL"],
        min_size=app.config["DB_POOL_MIN"],
        max_size=app.config["DB_POOL_MAX"],
        kwargs={"row_factory": psycopg.rows.dict_row},
    )


# ─────────────────────────────────────────────
# Conexión por request
# ─────────────────────────────────────────────

def get_db():
    """
    Devuelve la conexión PostgreSQL asignada al request actual.
    Si no existe, la toma del pool global.
    """
    if "db" not in g:
        g.db = _pool.getconn()
    return g.db


def close_db(e=None):
    """Devuelve la conexión al pool al terminar el request."""
    db = g.pop("db", None)
    if db is not None:
        try:
            if e is None:
                db.commit()
            else:
                db.rollback()
        finally:
            _pool.putconn(db)


# ─────────────────────────────────────────────
# Inicialización
# ─────────────────────────────────────────────

def ensure_database_exists(db_url: str):
    """Crea la BD si no existe."""
    parsed = urlparse(db_url)
    db_name = parsed.path.lstrip('/')
    
    # URL sin base de datos (conecta a postgres por defecto)
    server_url = f"{parsed.scheme}://{parsed.username}:{parsed.password}@{parsed.hostname}:{parsed.port or 5432}/postgres"
    
    try:
        # Intentar conectar a la BD destino
        with psycopg.connect(db_url) as conn:
            conn.close()
        return True  # ya existe
    except psycopg.Error:
        try:
            # Crear BD desde postgres
            with psycopg.connect(server_url) as conn:
                conn.autocommit = True
                conn.execute(f"CREATE DATABASE {db_name}")
                click.echo(f"✅ Base de datos '{db_name}' creada.")
                return True
        except Exception as e:
            click.echo(f"❌ Error creando BD: {e}")
            return False


def init_db(app):
    """Registra el pool y los hooks de ciclo de vida en la app Flask."""
    global _pool

    with app.app_context():
        # Asegurar que la BD existe
        if ensure_database_exists(app.config["DATABASE_URL"]):
            _pool = _build_pool(app)
        else:
            raise RuntimeError("No se pudo crear/verificar la base de datos")

    app.teardown_appcontext(close_db)

    @app.cli.command("init-db")
    def init_db_command():
        """Crea tablas e inserta datos semilla."""
        _create_tables(app)
        _seed(app)
        click.echo("✅ Base de datos PostgreSQL inicializada.")


def _create_tables(app):
    """Ejecuta el DDL completo (idempotente con IF NOT EXISTS)."""
    with app.app_context():
        conn = _pool.getconn()
        try:
            conn.execute(_DDL)
            _migrar_abonos_cartera(conn)
            conn.commit()
        finally:
            _pool.putconn(conn)


def _migrar_abonos_cartera(conn):
    """Completa desglose y asignaciones de abonos existentes de forma idempotente."""
    conn.execute(
        """UPDATE abonos_cartera
           SET monto_efectivo = monto
           WHERE metodo_pago = 'efectivo'
             AND monto_efectivo = 0 AND monto_tarjeta = 0 AND monto_transferencia = 0"""
    )
    conn.execute(
        """UPDATE abonos_cartera
           SET monto_tarjeta = monto
           WHERE metodo_pago = 'tarjeta'
             AND monto_efectivo = 0 AND monto_tarjeta = 0 AND monto_transferencia = 0"""
    )
    conn.execute(
        """UPDATE abonos_cartera
           SET monto_transferencia = monto
           WHERE metodo_pago = 'transferencia'
             AND monto_efectivo = 0 AND monto_tarjeta = 0 AND monto_transferencia = 0"""
    )

    with conn.cursor() as cur:
        cur.execute(
            """SELECT a.id, a.cuenta_id, a.monto, a.notas
                 FROM abonos_cartera a
                WHERE NOT EXISTS (
                    SELECT 1 FROM abonos_cuotas ac WHERE ac.abono_id = a.id
                )
                ORDER BY a.cuenta_id, a.fecha, a.id"""
        )
        abonos = cur.fetchall()
        cuenta_id_actual = None
        cuotas = []
        for abono in abonos:
            if abono["notas"] == "Abono inicial de factura":
                continue
            if abono["cuenta_id"] != cuenta_id_actual:
                cuenta_id_actual = abono["cuenta_id"]
                cur.execute(
                    """SELECT id, abonado FROM cuotas_cartera
                       WHERE cuenta_id = %s
                       ORDER BY fecha_vencimiento, numero""",
                    (cuenta_id_actual,),
                )
                cuotas = [
                    {"id": q["id"], "pendiente_asignar": Decimal(q["abonado"])}
                    for q in cur.fetchall()
                ]

            restante = Decimal(abono["monto"])
            for cuota in cuotas:
                asignado = min(restante, cuota["pendiente_asignar"])
                if asignado <= 0:
                    continue
                cur.execute(
                    """INSERT INTO abonos_cuotas (abono_id, cuota_id, monto)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (abono_id, cuota_id) DO NOTHING""",
                    (abono["id"], cuota["id"], asignado),
                )
                restante -= asignado
                cuota["pendiente_asignar"] -= asignado
                if restante <= 0:
                    break
            if restante > 0:
                raise RuntimeError(
                    f"No se pudieron reconstruir las cuotas del abono {abono['id']}; "
                    f"faltan {restante} por asignar."
                )


def _seed(app):
    """Inserta datos de ejemplo si las tablas están vacías."""
    import hashlib

    def sha256(pin: str) -> str:
        return hashlib.sha256(pin.encode()).hexdigest()

    with app.app_context():
        conn = _pool.getconn()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM usuarios_cajas")
                if cur.fetchone()["count"] > 0:
                    return  # ya sembrado

                # Usuarios
                cur.executemany(
                    """INSERT INTO usuarios_cajas (nombre, usuario, pin_hash, rol)
                       VALUES (%s, %s, %s, %s) ON CONFLICT (usuario) DO NOTHING""",
                    [
                        ("Administrador", "admin",   sha256("1234"), "admin"),
                        ("Cajero 1",      "cajero1", sha256("0000"), "cajero"),
                        ("Cajero 2",      "cajero2", sha256("1111"), "cajero"),
                    ],
                )

                # Categorías
                categorias = [
                    ("Camisetas",), ("Pantalones",), ("Vestidos",),
                    ("Ropa Interior",), ("Calzado",), ("Accesorios",),
                    ("Chaquetas",), ("Ropa Deportiva",),
                ]
                cur.executemany(
                    "INSERT INTO categorias (nombre) VALUES (%s) ON CONFLICT (nombre) DO NOTHING",
                    categorias,
                )

                # Productos de ejemplo
                cur.execute("SELECT id, nombre FROM categorias")
                cats = {r["nombre"]: r["id"] for r in cur.fetchall()}

                productos = [
                    ("7700001000018", "CAM-BAS-001", "Camiseta Básica",  cats["Camisetas"],      25000, 18000, 6, 20, 600, 20),
                    ("7700001000025", "CAM-BAS-002", "Camiseta Básica",  cats["Camisetas"],      25000, 18000, 6, 20, 600, 25),
                    ("7700001000032", "CAM-BAS-003", "Camiseta Básica",  cats["Camisetas"],      25000, 18000, 6, 20, 600, 18),
                    ("7700002000017", "PAN-JEA-001", "Jean Clásico",     cats["Pantalones"],     85000, 65000, 4, 70, 600, 12),
                    ("7700002000024", "PAN-JEA-002", "Jean Clásico",     cats["Pantalones"],     85000, 65000, 4, 70, 600, 10),
                    ("7700003000016", "VES-FLO-001", "Vestido Floral",   cats["Vestidos"],       65000, 50000, 4, 50, 600,  8),
                    ("7700007000012", "CHA-JEA-001", "Chaqueta Jean",    cats["Chaquetas"],      120000, 95000, 3, 96.6667, 600,  6),
                    ("7700008000011", "DEP-COR-001", "Pantaloneta Dep.", cats["Ropa Deportiva"], 35000, 26000, 6, 25, 600, 15),
                ]
                cur.executemany(
                    """INSERT INTO productos
                           (codigo_barras, referencia, nombre, categoria_id,
                            precio_detal, precio_mayoreo, cantidad_minima_mayoreo,
                            costo, tasa_cambio_cop, stock_actual)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (codigo_barras) DO NOTHING""",
                    productos,
                )
                cur.execute(
                    """INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
                       SELECT p.id, b.id, p.stock_actual
                       FROM productos p
                       CROSS JOIN bodegas b
                       WHERE b.principal = TRUE
                       ON CONFLICT (producto_id, bodega_id)
                       DO UPDATE SET stock = EXCLUDED.stock,
                                     actualizado_en = NOW()"""
                )
                cur.execute(
                    """INSERT INTO lotes_inventario
                           (producto_id, bodega_id, cantidad_inicial, cantidad_disponible,
                            costo_unitario_cny, tasa_cambio_cop, costo_unitario_cop,
                            referencia, creado_por)
                       SELECT p.id, b.id, p.stock_actual, p.stock_actual, p.costo,
                              p.tasa_cambio_cop, p.costo * p.tasa_cambio_cop,
                              'Inventario de ejemplo', u.id
                       FROM productos p
                       CROSS JOIN bodegas b
                       CROSS JOIN LATERAL (
                           SELECT id FROM usuarios_cajas WHERE rol='admin' ORDER BY id LIMIT 1
                       ) u
                       WHERE b.principal=TRUE AND p.stock_actual>0
                         AND p.costo>0 AND p.tasa_cambio_cop>0
                         AND NOT EXISTS (
                             SELECT 1 FROM lotes_inventario l
                             WHERE l.producto_id=p.id AND l.bodega_id=b.id
                         )"""
                )
            conn.commit()
        finally:
            _pool.putconn(conn)


# ─────────────────────────────────────────────
# DDL — schema completo (idempotente)
# ─────────────────────────────────────────────

_DDL = """
-- Extensión para hashing nativo (seed usa Python, pero útil en queries)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── usuarios_cajas ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS usuarios_cajas (
    id          SERIAL          PRIMARY KEY,
    nombre      VARCHAR(100)    NOT NULL,
    usuario     VARCHAR(50)     NOT NULL UNIQUE,
    pin_hash    VARCHAR(64)     NOT NULL,
    rol         VARCHAR(20)     NOT NULL DEFAULT 'cajero'
                                CHECK (rol IN ('admin', 'cajero')),
    activo      BOOLEAN         NOT NULL DEFAULT TRUE,
    creado_en   TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tokens_revocados (
    jti         VARCHAR(64) PRIMARY KEY,
    expira_en   TIMESTAMPTZ NOT NULL,
    revocado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tokens_revocados_expira ON tokens_revocados (expira_en);

-- ── clientes ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS clientes (
    id          SERIAL          PRIMARY KEY,
    nombre      VARCHAR(150)    NOT NULL,
    documento   VARCHAR(40)     UNIQUE,
    telefono    VARCHAR(30),
    creado_en   TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

ALTER TABLE clientes ALTER COLUMN documento DROP NOT NULL;

-- ── categorias ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS categorias (
    id      SERIAL       PRIMARY KEY,
    nombre  VARCHAR(80)  NOT NULL UNIQUE
);

-- ── productos ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS productos (
    id                      SERIAL          PRIMARY KEY,
    codigo_barras           VARCHAR(50)     NOT NULL UNIQUE,
    referencia              VARCHAR(50),
    nombre                  TEXT            NOT NULL,
    descripcion             TEXT,
    categoria_id            INTEGER         REFERENCES categorias(id) ON DELETE SET NULL,
    precio_detal            NUMERIC(12,2)   NOT NULL DEFAULT 0,
    precio_mayoreo          NUMERIC(12,2)   NOT NULL DEFAULT 0,
    cantidad_minima_mayoreo INTEGER         NOT NULL DEFAULT 6,
    costo                   NUMERIC(12,2)   NOT NULL DEFAULT 0,
    tasa_cambio_cop         NUMERIC(12,4)   NOT NULL DEFAULT 0,
    stock_actual            INTEGER         NOT NULL DEFAULT 0,
    stock_minimo            INTEGER         NOT NULL DEFAULT 2,
    unidad                  VARCHAR(20)     NOT NULL DEFAULT 'und',
    activo                  BOOLEAN         NOT NULL DEFAULT TRUE,
    creado_en               TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    actualizado_en          TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_productos_codigo    ON productos (codigo_barras);
CREATE INDEX IF NOT EXISTS idx_productos_nombre    ON productos USING gin(to_tsvector('spanish', nombre));
CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos (categoria_id);
ALTER TABLE productos DROP COLUMN IF EXISTS talla;
ALTER TABLE productos DROP COLUMN IF EXISTS color;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS tasa_cambio_cop NUMERIC(12,4) NOT NULL DEFAULT 0;
ALTER TABLE productos ALTER COLUMN costo TYPE NUMERIC(12,4);

-- ── bodegas e inventario ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS bodegas (
    id          SERIAL PRIMARY KEY,
    codigo      VARCHAR(30) NOT NULL UNIQUE,
    nombre      VARCHAR(100) NOT NULL,
    principal   BOOLEAN NOT NULL DEFAULT FALSE,
    activa      BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_bodega_principal
    ON bodegas(principal) WHERE principal = TRUE;

CREATE TABLE IF NOT EXISTS inventario_bodegas (
    id              SERIAL PRIMARY KEY,
    producto_id     INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    bodega_id       INTEGER NOT NULL REFERENCES bodegas(id),
    stock           INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (producto_id, bodega_id)
);

CREATE INDEX IF NOT EXISTS idx_inventario_bodegas_bodega
    ON inventario_bodegas(bodega_id);

INSERT INTO inventario_bodegas(producto_id, bodega_id, stock)
SELECT p.id, b.id, p.stock_actual
FROM productos p
CROSS JOIN bodegas b
WHERE b.principal=TRUE AND p.stock_actual>0
ON CONFLICT (producto_id, bodega_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS lotes_inventario (
    id                      SERIAL PRIMARY KEY,
    producto_id             INTEGER NOT NULL REFERENCES productos(id),
    bodega_id               INTEGER NOT NULL REFERENCES bodegas(id),
    cantidad_inicial        INTEGER NOT NULL CHECK (cantidad_inicial > 0),
    cantidad_disponible     INTEGER NOT NULL CHECK (cantidad_disponible >= 0),
    costo_unitario_cny      NUMERIC(12,4) NOT NULL CHECK (costo_unitario_cny > 0),
    tasa_cambio_cop         NUMERIC(12,4) NOT NULL CHECK (tasa_cambio_cop > 0),
    costo_unitario_cop      NUMERIC(14,4) NOT NULL CHECK (costo_unitario_cop > 0),
    referencia              TEXT,
    creado_por              INTEGER NOT NULL REFERENCES usuarios_cajas(id),
    creado_en               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (cantidad_disponible <= cantidad_inicial)
);

CREATE INDEX IF NOT EXISTS idx_lotes_fifo
    ON lotes_inventario(producto_id, bodega_id, creado_en, id)
    WHERE cantidad_disponible > 0;

CREATE TABLE IF NOT EXISTS movimientos_inventario (
    id                SERIAL PRIMARY KEY,
    tipo              VARCHAR(20) NOT NULL
                      CHECK (tipo IN ('entrada','salida','traslado','ajuste','venta','anulacion_venta')),
    bodega_origen_id  INTEGER REFERENCES bodegas(id),
    bodega_destino_id INTEGER REFERENCES bodegas(id),
    usuario_id        INTEGER NOT NULL REFERENCES usuarios_cajas(id),
    producto_id       INTEGER NOT NULL REFERENCES productos(id),
    cantidad          INTEGER NOT NULL CHECK (cantidad > 0),
    referencia        VARCHAR(100),
    notas             TEXT,
    fecha             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_movimientos_producto_fecha
    ON movimientos_inventario(producto_id, fecha DESC);

INSERT INTO bodegas(codigo, nombre, principal, activa)
VALUES ('PRINCIPAL', 'Principal', TRUE, TRUE)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO bodegas(codigo, nombre, principal, activa)
VALUES
    ('BODEGA-1', 'Bodega 1', FALSE, TRUE),
    ('BODEGA-2', 'Bodega 2', FALSE, TRUE),
    ('BODEGA-3', 'Bodega 3', FALSE, TRUE),
    ('BODEGA-4', 'Bodega 4', FALSE, TRUE)
ON CONFLICT (codigo) DO NOTHING;

-- ── ventas ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ventas (
    id              SERIAL          PRIMARY KEY,
    usuario_id      INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    tipo_venta      VARCHAR(20)     NOT NULL DEFAULT 'detal'
                                    CHECK (tipo_venta IN ('detal', 'mayoreo')),
    subtotal        NUMERIC(12,2)   NOT NULL DEFAULT 0,
    descuento       NUMERIC(12,2)   NOT NULL DEFAULT 0,
    total           NUMERIC(12,2)   NOT NULL DEFAULT 0,
    tipo_pago       VARCHAR(20)     NOT NULL DEFAULT 'contado'
                                    CHECK (tipo_pago IN ('contado','credito')),
    cliente_id      INTEGER         REFERENCES clientes(id),
    metodo_pago     VARCHAR(20)     NOT NULL DEFAULT 'efectivo'
                                    CHECK (metodo_pago IN ('efectivo','tarjeta','transferencia','mixto')),
    monto_recibido  NUMERIC(12,2),
    cambio          NUMERIC(12,2)   NOT NULL DEFAULT 0,
    notas           TEXT,
    anulada         BOOLEAN         NOT NULL DEFAULT FALSE,
    fecha           TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

ALTER TABLE ventas ADD COLUMN IF NOT EXISTS tipo_pago VARCHAR(20) NOT NULL DEFAULT 'contado';
ALTER TABLE ventas ADD COLUMN IF NOT EXISTS cliente_id INTEGER REFERENCES clientes(id);

CREATE INDEX IF NOT EXISTS idx_ventas_fecha   ON ventas (fecha);
CREATE INDEX IF NOT EXISTS idx_ventas_usuario ON ventas (usuario_id);
CREATE INDEX IF NOT EXISTS idx_ventas_tipo    ON ventas (tipo_venta);

-- ── cartera ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cuentas_cobrar (
    id              SERIAL          PRIMARY KEY,
    cliente_id      INTEGER         NOT NULL REFERENCES clientes(id),
    venta_id        INTEGER         UNIQUE REFERENCES ventas(id),
    origen          VARCHAR(20)     NOT NULL CHECK (origen IN ('venta','cartera_anterior')),
    descripcion     TEXT,
    total           NUMERIC(12,2)   NOT NULL CHECK (total > 0),
    saldo_pendiente NUMERIC(12,2)   NOT NULL CHECK (saldo_pendiente >= 0),
    creada_por      INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    fecha           TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cuentas_cliente ON cuentas_cobrar (cliente_id);
CREATE INDEX IF NOT EXISTS idx_cuentas_saldo ON cuentas_cobrar (saldo_pendiente);

CREATE TABLE IF NOT EXISTS cuotas_cartera (
    id                SERIAL          PRIMARY KEY,
    cuenta_id         INTEGER         NOT NULL REFERENCES cuentas_cobrar(id) ON DELETE CASCADE,
    numero            INTEGER         NOT NULL CHECK (numero > 0),
    monto             NUMERIC(12,2)   NOT NULL CHECK (monto > 0),
    abonado           NUMERIC(12,2)   NOT NULL DEFAULT 0 CHECK (abonado >= 0),
    fecha_vencimiento DATE            NOT NULL,
    UNIQUE (cuenta_id, numero)
);

CREATE INDEX IF NOT EXISTS idx_cuotas_vencimiento ON cuotas_cartera (fecha_vencimiento);

CREATE TABLE IF NOT EXISTS abonos_cartera (
    id              SERIAL          PRIMARY KEY,
    cuenta_id       INTEGER         NOT NULL REFERENCES cuentas_cobrar(id),
    usuario_id      INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    monto           NUMERIC(12,2)   NOT NULL CHECK (monto > 0),
    metodo_pago     VARCHAR(20)     NOT NULL
                                    CHECK (metodo_pago IN ('efectivo','tarjeta','transferencia','mixto')),
    notas           TEXT,
    comprobante_path TEXT,
    fecha           TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_abonos_cuenta ON abonos_cartera (cuenta_id);
CREATE INDEX IF NOT EXISTS idx_abonos_fecha ON abonos_cartera (fecha);

ALTER TABLE abonos_cartera
    ADD COLUMN IF NOT EXISTS monto_efectivo NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monto_efectivo >= 0),
    ADD COLUMN IF NOT EXISTS monto_tarjeta NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monto_tarjeta >= 0),
    ADD COLUMN IF NOT EXISTS monto_transferencia NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monto_transferencia >= 0),
    ADD COLUMN IF NOT EXISTS comprobante_path TEXT;

CREATE TABLE IF NOT EXISTS abonos_cuotas (
    abono_id    INTEGER         NOT NULL REFERENCES abonos_cartera(id),
    cuota_id    INTEGER         NOT NULL REFERENCES cuotas_cartera(id),
    monto       NUMERIC(12,2)   NOT NULL CHECK (monto > 0),
    PRIMARY KEY (abono_id, cuota_id)
);

CREATE TABLE IF NOT EXISTS reversiones_abonos (
    id              SERIAL          PRIMARY KEY,
    abono_id        INTEGER         NOT NULL UNIQUE REFERENCES abonos_cartera(id),
    usuario_id      INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    motivo          TEXT            NOT NULL,
    fecha           TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS seguimientos_cartera (
    id                  SERIAL          PRIMARY KEY,
    cuenta_id           INTEGER         NOT NULL REFERENCES cuentas_cobrar(id),
    usuario_id          INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    resultado           VARCHAR(30)     NOT NULL
                                        CHECK (resultado IN ('contactado','promesa_pago','sin_compromiso','no_responde','numero_incorrecto')),
    canal               VARCHAR(20)     NOT NULL
                                        CHECK (canal IN ('llamada','whatsapp','presencial','otro')),
    notas               TEXT,
    proxima_fecha       DATE,
    telefono            VARCHAR(30),
    fecha               TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seguimientos_cuenta_fecha
    ON seguimientos_cartera (cuenta_id, fecha DESC);

CREATE TABLE IF NOT EXISTS importes_cartera (
    id                  SERIAL          PRIMARY KEY,
    hash_archivo        VARCHAR(64)     NOT NULL UNIQUE,
    nombre_archivo      TEXT            NOT NULL,
    cuentas_importadas  INTEGER         NOT NULL,
    creado_por          INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    fecha               TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

-- ── detalle_ventas ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS detalle_ventas (
    id              SERIAL          PRIMARY KEY,
    venta_id        INTEGER         NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
    producto_id     INTEGER         NOT NULL REFERENCES productos(id),
    nombre_snapshot TEXT            NOT NULL,
    codigo_snapshot VARCHAR(50)     NOT NULL,
    cantidad        INTEGER         NOT NULL DEFAULT 1 CHECK (cantidad > 0),
    precio_unitario NUMERIC(12,2)   NOT NULL DEFAULT 0,
    descuento_linea NUMERIC(12,2)   NOT NULL DEFAULT 0,
    subtotal        NUMERIC(12,2)   NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_detalle_venta   ON detalle_ventas (venta_id);
CREATE INDEX IF NOT EXISTS idx_detalle_producto ON detalle_ventas (producto_id);
ALTER TABLE detalle_ventas ADD COLUMN IF NOT EXISTS costo_total_cop NUMERIC(14,2);

CREATE TABLE IF NOT EXISTS detalle_venta_lotes (
    id                  SERIAL PRIMARY KEY,
    detalle_venta_id    INTEGER NOT NULL REFERENCES detalle_ventas(id) ON DELETE CASCADE,
    lote_id             INTEGER NOT NULL REFERENCES lotes_inventario(id),
    cantidad            INTEGER NOT NULL CHECK (cantidad > 0),
    costo_unitario_cny  NUMERIC(12,4) NOT NULL CHECK (costo_unitario_cny > 0),
    tasa_cambio_cop     NUMERIC(12,4) NOT NULL CHECK (tasa_cambio_cop > 0),
    costo_unitario_cop  NUMERIC(14,4) NOT NULL CHECK (costo_unitario_cop > 0)
);

CREATE INDEX IF NOT EXISTS idx_detalle_venta_lotes_detalle
    ON detalle_venta_lotes(detalle_venta_id);

-- ── presupuestos / cotizaciones ────────────────────────────────
CREATE TABLE IF NOT EXISTS presupuestos (
    id              SERIAL          PRIMARY KEY,
    numero          VARCHAR(20)     NOT NULL UNIQUE,
    cliente_id      INTEGER         REFERENCES clientes(id),
    usuario_id      INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    tipo_venta      VARCHAR(20)     NOT NULL DEFAULT 'detal'
                                    CHECK (tipo_venta IN ('detal','mayoreo')),
    estado          VARCHAR(20)     NOT NULL DEFAULT 'borrador'
                                    CHECK (estado IN ('borrador','aprobado','rechazado','vencido','convertido','anulado')),
    subtotal        NUMERIC(12,2)   NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    descuento       NUMERIC(12,2)   NOT NULL DEFAULT 0 CHECK (descuento >= 0),
    total           NUMERIC(12,2)   NOT NULL DEFAULT 0 CHECK (total >= 0),
    notas           TEXT,
    vigencia_hasta  DATE,
    venta_id        INTEGER         UNIQUE REFERENCES ventas(id),
    creado_en       TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    actualizado_en  TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    aprobado_en     TIMESTAMPTZ,
    aprobado_por    INTEGER         REFERENCES usuarios_cajas(id),
    convertido_en   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS detalle_presupuestos (
    id              SERIAL          PRIMARY KEY,
    presupuesto_id  INTEGER         NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
    producto_id     INTEGER         NOT NULL REFERENCES productos(id),
    nombre_snapshot TEXT            NOT NULL,
    codigo_snapshot VARCHAR(50)     NOT NULL,
    cantidad        INTEGER         NOT NULL CHECK (cantidad > 0),
    precio_unitario NUMERIC(12,2)   NOT NULL CHECK (precio_unitario >= 0),
    descuento_linea NUMERIC(12,2)   NOT NULL DEFAULT 0 CHECK (descuento_linea >= 0),
    subtotal        NUMERIC(12,2)   NOT NULL CHECK (subtotal >= 0),
    UNIQUE (presupuesto_id, producto_id)
);

CREATE INDEX IF NOT EXISTS idx_presupuestos_fecha ON presupuestos (creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_presupuestos_estado ON presupuestos (estado);
CREATE INDEX IF NOT EXISTS idx_presupuestos_cliente ON presupuestos (cliente_id);
CREATE INDEX IF NOT EXISTS idx_detalle_presupuesto ON detalle_presupuestos (presupuesto_id);

-- ── cierres_caja ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cierres_caja (
    id                  SERIAL          PRIMARY KEY,
    usuario_id          INTEGER         NOT NULL REFERENCES usuarios_cajas(id),
    total_transacciones INTEGER         NOT NULL DEFAULT 0,
    total_efectivo      NUMERIC(12,2)   NOT NULL DEFAULT 0,
    total_tarjeta       NUMERIC(12,2)   NOT NULL DEFAULT 0,
    total_transferencia NUMERIC(12,2)   NOT NULL DEFAULT 0,
    total_general       NUMERIC(12,2)   NOT NULL DEFAULT 0,
    notas               TEXT,
    fecha               TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);
"""
