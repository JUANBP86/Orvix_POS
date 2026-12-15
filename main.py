from app import create_app
from app.database import _create_tables, _seed
from app.license import verify_license

app = create_app()

if __name__ == "__main__":
    # Verificar licencia antes de arrancar
    verify_license()

    # Inicializa esquema y datos semilla al arrancar
    with app.app_context():
        _create_tables(app)
        _seed(app)

    debug = app.config.get("DEBUG", False)

    if debug:
        # Modo desarrollo: servidor integrado de Flask
        app.run(host="0.0.0.0", port=5050, debug=True)
    else:
        # Modo producción: Waitress (multi-hilo, estable para Windows)
        from waitress import serve
        import logging
        logging.basicConfig(level=logging.INFO)
        logger = logging.getLogger("waitress")
        logger.info("POS Macromed corriendo en http://0.0.0.0:5050")
        serve(app, host="0.0.0.0", port=5050, threads=8)
