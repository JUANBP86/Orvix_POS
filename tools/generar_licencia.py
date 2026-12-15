"""
generar_licencia.py — Herramienta para generar licencias de POS Macromed

USO:
    python tools/generar_licencia.py

Te pedirá el ID de máquina que el cliente te diga por teléfono
y generará el archivo licencia.key que debés enviarle.

Esta herramienta es SOLO para el desarrollador. No distribuirla.
"""

import sys
import os

# Agregar la raíz del proyecto al path para importar app.license
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.license import generate_license, _sign


def main():
    print()
    print("=" * 60)
    print("  Generador de Licencias — POS Macromed")
    print("=" * 60)
    print()
    print("  El cliente debe decirte el 'ID de esta máquina'")
    print("  que aparece en pantalla cuando el sistema no está activado.")
    print()

    mac = input("  Ingresá el ID de máquina del cliente: ").strip().upper()

    if not mac:
        print("  Error: no ingresaste ningún ID.")
        sys.exit(1)

    license_content = generate_license(mac)

    # Guardar en archivo
    output_path = os.path.join(
        os.path.dirname(os.path.abspath(__file__)),
        "licencia.key"
    )
    with open(output_path, "w") as f:
        f.write(license_content)

    print()
    print("  ✅ Licencia generada correctamente.")
    print()
    print(f"  Archivo: {output_path}")
    print(f"  Contenido: {license_content}")
    print()
    print("  Enviá ese archivo licencia.key al cliente.")
    print("  El cliente debe colocarlo en la misma carpeta que POS_Macromed.exe")
    print()
    print("=" * 60)
    input("  Presione Enter para cerrar...")


if __name__ == "__main__":
    main()
