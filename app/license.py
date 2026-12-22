"""
license.py — Verificación de licencia por máquina

Cómo funciona:
- Lee la MAC address del adaptador de red principal del PC
- La compara contra el archivo licencia.key (ubicado junto al .exe)
- Si no coincide o no existe, el servidor no arranca

Para generar una licencia nueva usá: tools/generar_licencia.py
"""

import hashlib
import hmac
import os
import sys
import uuid


# Clave interna usada para firmar las licencias.
# Cambiarla invalida TODAS las licencias existentes.
_SIGNING_KEY = b"MacromedPOS-2025-clave-interna-no-compartir"


def _get_mac() -> str:
    """Devuelve la MAC address del adaptador principal como string limpio."""
    mac_int = uuid.getnode()
    mac_str = ":".join(
        f"{(mac_int >> (i * 8)) & 0xFF:02x}" for i in reversed(range(6))
    )
    return mac_str.upper()


def _get_license_path() -> str:
    """Devuelve la ruta donde debe estar licencia.key (junto al exe o al script)."""
    if getattr(sys, "frozen", False):
        # Corriendo como ejecutable PyInstaller
        base = os.path.dirname(sys.executable)
    else:
        # Corriendo como script Python normal (desarrollo)
        base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, "licencia.key")


def _sign(mac: str) -> str:
    """Genera el token HMAC-SHA256 para una MAC dada."""
    return hmac.new(_SIGNING_KEY, mac.encode(), hashlib.sha256).hexdigest()


def get_machine_id() -> str:
    """Devuelve la MAC address de esta máquina (para mostrar al usuario)."""
    return _get_mac()


def generate_license(mac: str) -> str:
    """Genera el contenido del archivo licencia.key para una MAC dada."""
    token = _sign(mac)
    return f"{mac}:{token}"


def verify_license() -> None:
    """
    Verifica que exista una licencia válida para esta máquina.
    Si no es válida, imprime un mensaje y termina el proceso.
    """
    # En modo desarrollo (DEBUG=1) se omite la verificación
    if os.getenv("FLASK_DEBUG", "1") == "1":
        return

    license_path = _get_license_path()
    mac = _get_mac()

    if not os.path.exists(license_path):
        # Guardar el ID en un archivo para que el cliente lo pueda leer fácilmente
        id_path = os.path.join(os.path.dirname(license_path), "mi_id_de_maquina.txt")
        try:
            with open(id_path, "w") as f:
                f.write(f"ID de esta máquina: {mac}\n\n")
                f.write("Enviá este archivo o el código de arriba a tu proveedor\n")
                f.write("para que te generen la licencia de activación.\n")
        except Exception:
            pass

        print("=" * 60)
        print("  LICENCIA NO ENCONTRADA")
        print("=" * 60)
        print()
        print("  Este software no está activado en este equipo.")
        print("  Para activarlo, comuníquese con el proveedor.")
        print()
        print(f"  ID de esta máquina: {mac}")
        print()
        print(f"  También se guardó en: mi_id_de_maquina.txt")
        print("  (en la misma carpeta que el programa)")
        print()
        print("=" * 60)
        _esperar_enter()
        sys.exit(1)

    try:
        with open(license_path, "r") as archivo:
            content = archivo.read().strip()
        # Formato "AA:BB:CC:DD:EE:FF:<token>": la MAC lleva ':' así que se
        # separa por el ÚLTIMO ':' (con split(':', 1) ninguna licencia validaba).
        licensed_mac, token = content.rsplit(":", 1)
    except Exception:
        _licencia_invalida(mac, license_path)
        return

    # Verificar que la MAC del archivo coincide con esta máquina
    if licensed_mac.upper() != mac:
        _licencia_invalida(mac, license_path)
        return

    # Verificar que el token no fue alterado
    expected = _sign(licensed_mac.upper())
    if not hmac.compare_digest(token, expected):
        _licencia_invalida(mac, license_path)
        return

    # Licencia válida
    print(f"  Licencia válida para: {mac}")


def _licencia_invalida(mac: str, path: str) -> None:
    print("=" * 60)
    print("  LICENCIA INVÁLIDA")
    print("=" * 60)
    print()
    print("  El archivo de licencia no corresponde a este equipo")
    print("  o fue modificado.")
    print()
    print(f"  ID de esta máquina: {mac}")
    print(f"  Archivo revisado:   {path}")
    print()
    print("  Para re-activar, comuníquese con el proveedor.")
    print()
    print("=" * 60)
    _esperar_enter()
    sys.exit(1)


def _esperar_enter() -> None:
    """Pausa para que el usuario lea el mensaje; no falla si no hay consola."""
    try:
        input("  Presione Enter para cerrar...")
    except EOFError:
        pass
