@echo off
setlocal
title Bonita POS — Servidor
color 0A
cls

echo.
echo  =============================================
echo    BONITA POS - Sistema de Punto de Venta
echo  =============================================
echo.

:: Ir a la carpeta del proyecto
cd /d "%~dp0"

:: Usar el entorno virtual del proyecto si existe
set "PYTHON_EXE="
set "PYTHON_ARGS="
if exist "%~dp0.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%~dp0.venv\Scripts\python.exe"
) else (
    where py >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_EXE=py"
        set "PYTHON_ARGS=-3"
    ) else (
        where python >nul 2>&1
        if not errorlevel 1 (
            set "PYTHON_EXE=python"
        )
    )
)

if not defined PYTHON_EXE (
    color 0C
    echo  [ERROR] Python no encontrado.
    echo  Instala Python o crea el entorno con:
    echo    python -m venv .venv
    pause
    exit /b 1
)

echo  [OK] Python seleccionado: %PYTHON_EXE% %PYTHON_ARGS%

:: Instalar dependencias si faltan
echo  [1/3] Verificando dependencias...
"%PYTHON_EXE%" %PYTHON_ARGS% -m pip install -r requirements.txt -q
if errorlevel 1 (
    color 0C
    echo  [ERROR] No se pudieron instalar las dependencias.
    pause
    exit /b 1
)
echo  [OK] Dependencias listas.
echo.

:: Mostrar IP local para acceso desde otros dispositivos
echo  [2/3] Detectando red local...
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /i "IPv4"') do (
    set IP=%%a
)
set IP=%IP: =%
echo  [OK] IP local: %IP%
echo.

:: Iniciar servidor
echo  [3/3] Iniciando servidor Flask...
echo.
echo  =============================================
echo   POS disponible en:
echo     http://localhost:5050
echo     http://%IP%:5050
echo.
echo   Backoffice admin en:
echo     http://localhost:5050/admin
echo.
echo   Presiona CTRL+C para detener el servidor
echo  =============================================
echo.

"%PYTHON_EXE%" %PYTHON_ARGS% main.py

:: Si el servidor se cierra con error
if errorlevel 1 (
    color 0C
    echo.
    echo  [ERROR] El servidor se cerro inesperadamente.
    echo  Revisa los mensajes de error anteriores.
)

pause
