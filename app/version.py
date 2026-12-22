"""Versión de la aplicación.

Se usa para:
- invalidar la caché del navegador de los JS/CSS (``?v=...`` en las plantillas);
- mostrar en consola y en ``/api/pos/version`` qué build está atendiendo el puerto.

Súbela cada vez que se genere un ejecutable nuevo.
"""

import os
import sys

APP_VERSION = "2026.12.19.1"


def is_frozen() -> bool:
    """True cuando corre como ejecutable de PyInstaller."""
    return bool(getattr(sys, "frozen", False))


def app_base_dir() -> str:
    """Carpeta del ejecutable (frozen) o raíz del proyecto (desarrollo)."""
    if is_frozen():
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
