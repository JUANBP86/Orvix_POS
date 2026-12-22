import os
from dotenv import load_dotenv

from .version import app_base_dir, is_frozen

# El .env vive junto al ejecutable (o en la raíz del proyecto en desarrollo);
# no se empaqueta dentro del .exe para no distribuir secretos.
_ENV_PATH = os.path.join(app_base_dir(), ".env")
load_dotenv(_ENV_PATH)

_faltantes = [k for k in ("SECRET_KEY", "JWT_SECRET") if not os.environ.get(k)]
if _faltantes:
    import sys
    print("=" * 60)
    print("  FALTA LA CONFIGURACIÓN (.env)")
    print("=" * 60)
    print(f"\n  No se encontró o está incompleto: {_ENV_PATH}")
    print(f"  Variables faltantes: {', '.join(_faltantes)}")
    print("\n  Copie el archivo .env junto a POS_Macromed.exe y vuelva a abrirlo.\n")
    print("=" * 60)
    if is_frozen():
        try:
            input("  Presione Enter para cerrar...")
        except EOFError:
            pass
    sys.exit(1)

# El ejecutable siempre corre en producción (Waitress): el modo debug de Flask
# expone el depurador de Werkzeug en la red y lanza un segundo proceso (reloader).
if is_frozen():
    os.environ["FLASK_DEBUG"] = "0"
else:
    os.environ.setdefault("FLASK_DEBUG", "1")


class Config:
    SECRET_KEY  = os.environ["SECRET_KEY"]   # raises KeyError if missing — do not add a fallback
    JWT_SECRET  = os.environ["JWT_SECRET"]   # raises KeyError if missing — do not add a fallback
    JWT_EXPIRY  = int(os.getenv("JWT_EXPIRY", 43200))
    DEBUG       = os.getenv("FLASK_DEBUG") == "1"

    # ── PostgreSQL ────────────────────────────────────────────
    # Prioridad: DATABASE_URL completa > variables individuales
    _url = os.getenv("DATABASE_URL")
    if not _url:
        _host = os.getenv("DB_HOST",     "localhost")
        _port = os.getenv("DB_PORT",     "5432")
        _name = os.getenv("DB_NAME",     "pos_bonita")
        _user = os.getenv("DB_USER",     "postgres")
        _pass = os.getenv("DB_PASSWORD", "postgres")
        _url  = f"postgresql://{_user}:{_pass}@{_host}:{_port}/{_name}"

    DATABASE_URL = _url

    # Pool de conexiones (psycopg2 SimpleConnectionPool)
    DB_POOL_MIN = int(os.getenv("DB_POOL_MIN", 1))
    DB_POOL_MAX = int(os.getenv("DB_POOL_MAX", 10))
