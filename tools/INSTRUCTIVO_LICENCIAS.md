# Instructivo de Activación de Licencia — POS Macromed

## ¿Cuándo usar esto?

Cada vez que el sistema se instale en un PC nuevo o diferente al original, el cliente verá una pantalla de **"LICENCIA NO ENCONTRADA"** y deberá llamarte para activarlo.

---

## Paso 1 — El cliente te llama

El cliente verá esta pantalla al intentar arrancar el sistema:

```
============================================================
  LICENCIA NO ENCONTRADA
============================================================

  Este software no está activado en este equipo.
  Para activarlo, comuníquese con el proveedor.

  ID de esta máquina: AA:BB:CC:DD:EE:FF

============================================================
```

Pedile que te diga exactamente el **"ID de esta máquina"** (el código con el formato `AA:BB:CC:DD:EE:FF`).

El sistema genera automáticamente un archivo `mi_id_de_maquina.txt` en la misma carpeta del programa. **Pedile que te mande ese archivo por WhatsApp** — es más fácil que dictarte el código a mano.

---

## Paso 2 — Generás la licencia en tu PC

1. Abrí una terminal (PowerShell o CMD) en tu PC
2. Navegá a la carpeta del proyecto:
   ```
   cd "d:\juan\juan perso\Pos_Macromed"
   ```
3. Ejecutá la herramienta:
   ```
   .\.venv\Scripts\python.exe tools/generar_licencia.py
   ```
4. Cuando te pida el ID, escribís el que te dio el cliente y presionás Enter
5. Se genera el archivo `licencia.key` dentro de la carpeta `tools\`

> **El archivo generado tiene este aspecto:**
> `AA:BB:CC:DD:EE:FF:a3f9c2d1e4b7...` (una sola línea)

---

## Paso 3 — Enviás el archivo al cliente

Enviá el archivo `tools\licencia.key` al cliente por:
- WhatsApp (como archivo adjunto)
- Email
- USB / pendrive

---

## Paso 4 — El cliente instala la licencia

El cliente debe colocar el archivo `licencia.key` **en la misma carpeta que `POS_Macromed.exe`**:

```
POS_Macromed\
├── POS_Macromed.exe
├── licencia.key        ← acá va el archivo
├── iniciar_pos.bat
├── .env
├── _internal\
├── templates\
└── static\
```

Una vez colocado, arranca el sistema normalmente.

---

## Paso 5 — Verificación

Cuando el sistema arranque correctamente verás en la consola:

```
  Licencia válida para: AA:BB:CC:DD:EE:FF
```

Eso confirma que la activación fue exitosa.

---

## Casos de error frecuentes

| Mensaje | Causa | Solución |
|---|---|---|
| LICENCIA NO ENCONTRADA | No existe el archivo `licencia.key` | Colocar el archivo en la carpeta correcta |
| LICENCIA INVÁLIDA | El archivo fue copiado de otro PC o modificado | Generar una licencia nueva para ese PC |
| LICENCIA INVÁLIDA | El cliente copió la carpeta entera a otro equipo | Generar licencia nueva con el ID del nuevo PC |

---

## Reglas importantes

- Cada `licencia.key` es única para cada PC. **No funciona en otro equipo.**
- Si el cliente cambia de PC, hay que generar una licencia nueva.
- Si el cliente formatea el PC y la MAC address cambia, hay que generar licencia nueva.
- **No compartas** la herramienta `tools/generar_licencia.py` ni la carpeta `tools/` con el cliente.
- El modo desarrollo (`.env` con `FLASK_DEBUG=1`) no requiere licencia — es solo para cuando vos estás programando.

---

## Referencia rápida

```
# Generar licencia
cd "d:\juan\juan perso\Pos_Macromed"
.\.venv\Scripts\python.exe tools/generar_licencia.py

# Archivo generado
tools\licencia.key

# Dónde va en el PC del cliente
POS_Macromed\licencia.key   (junto al .exe)
```
