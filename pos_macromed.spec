# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec para Pos_Macromed (Flask + PostgreSQL)
# Ejecutar desde la raíz del proyecto:
#   pyinstaller pos_macromed.spec

import sys
from pathlib import Path
from PyInstaller.utils.hooks import copy_metadata

block_cipher = None

# Carpeta raíz del proyecto
ROOT = Path(SPECPATH)

# Metadatos de paquetes que se leen en tiempo de ejecución
package_metadata = []
for pkg in ['werkzeug', 'flask', 'flask_cors', 'click', 'itsdangerous',
            'jinja2', 'psycopg', 'psycopg_pool', 'bcrypt', 'waitress',
            'python_dotenv', 'openpyxl']:
    try:
        package_metadata += copy_metadata(pkg)
    except Exception:
        pass  # paquete no instalado, se ignora

a = Analysis(
    [str(ROOT / 'main.py')],
    pathex=[str(ROOT)],
    binaries=[],
    datas=package_metadata + [
        # Templates y archivos estáticos (Flask los necesita en tiempo de ejecución)
        (str(ROOT / 'templates'), 'templates'),
        (str(ROOT / 'static'),    'static'),
        # Archivo de variables de entorno (se puede omitir si se gestiona por separado)
        (str(ROOT / '.env'),      '.'),
    ],
    hiddenimports=[
        # Flask y extensiones
        'flask',
        'flask_cors',
        'dotenv',
        # psycopg3 y su pool — importa submódulos dinámicamente
        'psycopg',
        'psycopg.rows',
        'psycopg._typeinfo',
        'psycopg.adapt',
        'psycopg_pool',
        # bcrypt
        'bcrypt',
        # waitress (servidor WSGI de producción)
        'waitress',
        # openpyxl para exportaciones
        'openpyxl',
        'openpyxl.styles',
        'openpyxl.utils',
        # Módulos de la app
        'app',
        'app.auth',
        'app.config',
        'app.database',
        'app.license',
        'app.routes',
        'app.routes.pos',
        'app.routes.presupuestos',
        'app.routes.frontend',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        # Excluir lo que no se necesita para reducir tamaño
        'tkinter',
        'matplotlib',
        'numpy',
        'pandas',
        'PIL',
        'pytest',
        'unittest',
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,         # onedir es más confiable que onefile para Flask
    name='POS_Macromed',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,                      # compresión opcional; quitar si da problemas
    console=True,                  # True = muestra ventana de consola (útil para ver errores)
    icon=None,                     # agregar ruta a .ico si se tiene
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='POS_Macromed',
)
