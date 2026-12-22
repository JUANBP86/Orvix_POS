@echo off
REM ─────────────────────────────────────────────────────────────
REM  Genera dist\POS_Macromed con el Python del entorno virtual (.venv),
REM  que es el que tiene instaladas todas las dependencias (bcrypt, psycopg...).
REM  Usar el Python global puede producir un .exe sin bcrypt.
REM
REM  El .env y licencia.key NO se empaquetan: se copian a mano junto al .exe.
REM ─────────────────────────────────────────────────────────────
setlocal
cd /d "%~dp0"

set "PY=%~dp0.venv\Scripts\python.exe"
if not exist "%PY%" (
    echo [ERROR] No existe .venv\Scripts\python.exe. Crea el entorno: python -m venv .venv
    exit /b 1
)

echo [1/4] Instalando dependencias en .venv...
"%PY%" -m pip install -q -r requirements.txt pyinstaller || exit /b 1

echo [2/4] Comprobando dependencias criticas...
"%PY%" -c "import bcrypt, psycopg, psycopg_pool, openpyxl, waitress, flask, flask_cors, dotenv; print('   OK bcrypt', bcrypt.__version__)" || exit /b 1

echo [3/4] Compilando con PyInstaller...
"%PY%" -m PyInstaller --noconfirm --clean pos_macromed.spec || exit /b 1

echo [4/4] Verificando el paquete...
if not exist "dist\POS_Macromed\_internal\bcrypt" (
    echo [ERROR] El paquete no incluye bcrypt.
    exit /b 1
)
if exist "dist\POS_Macromed\_internal\.env" (
    echo [ERROR] El paquete incluye el .env; no debe empaquetarse.
    exit /b 1
)
echo.
echo Paquete listo en dist\POS_Macromed
echo Copia junto a POS_Macromed.exe tu .env y licencia.key antes de iniciarlo.
endlocal
