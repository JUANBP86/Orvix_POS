@echo off
REM ─────────────────────────────────────────────────────────────
REM  Iniciador de POS Macromed
REM  Coloca este archivo DENTRO de la carpeta POS_Macromed\
REM  junto a POS_Macromed.exe
REM ─────────────────────────────────────────────────────────────

cd /d "%~dp0"

if not exist "POS_Macromed.exe" (
    echo ERROR: No se encontro POS_Macromed.exe
    echo Asegurate de que este archivo .bat este en la misma carpeta que POS_Macromed.exe
    pause
    exit /b 1
)

if not exist ".env" (
    echo ERROR: No se encontro el archivo .env
    echo Asegurate de copiar el archivo .env en esta misma carpeta.
    pause
    exit /b 1
)

echo Iniciando POS Macromed...
echo El sistema estara disponible en: http://localhost:5050
echo Para detenerlo cierra esta ventana.
echo.

POS_Macromed.exe
pause
