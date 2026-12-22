import sys

# La consola de Windows suele ser cp1252: un carácter no representable en un
# mensaje no debe tumbar el servidor.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass

from app import create_app
from app.database import _create_tables, _seed
from app.license import verify_license

app = create_app()

if __name__ == "__main__":
    import sys
    from app.version import APP_VERSION, is_frozen

    print(f"  ORVIX POS versión {APP_VERSION}")
    print(f"  Ejecutando: {sys.executable if is_frozen() else __file__}")

    # Verificar licencia antes de arrancar
    verify_license()

    # Inicializa esquema y datos semilla al arrancar
    with app.app_context():
        _create_tables(app)
        _seed(app)

    debug = app.config.get("DEBUG", False)
    import os
    port = int(os.getenv("POS_PORT", "5050"))

    if debug:
        # Modo desarrollo: servidor integrado de Flask
        app.run(host="0.0.0.0", port=port, debug=True)
    else:
        # Modo producción: Waitress (multi-hilo, estable para Windows)
        from waitress import serve
        import logging
        logging.basicConfig(level=logging.INFO)
        logger = logging.getLogger("waitress")
        logger.info(f"POS Macromed {APP_VERSION} corriendo en http://0.0.0.0:{port}")
        serve(app, host="0.0.0.0", port=port, threads=8)
