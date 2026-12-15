"""
auth.py — JWT ligero + decoradores de acceso para el POS.
No depende de librerías externas pesadas (PyJWT, etc.)
"""
import hashlib
import hmac
import base64
import json
import secrets
import time
from functools import wraps
from flask import request, jsonify, current_app
import bcrypt


# ─────────────────────────────────────────────
# JWT helpers
# ─────────────────────────────────────────────

def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _sign(header_payload: str, secret: str) -> str:
    sig = hmac.new(secret.encode(), header_payload.encode(), hashlib.sha256).digest()
    return _b64url(sig)


def generate_token(user_id: int, nombre: str, rol: str) -> str:
    secret  = current_app.config["JWT_SECRET"]
    expiry  = current_app.config["JWT_EXPIRY"]
    header  = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = _b64url(json.dumps({
        "sub":    user_id,
        "nombre": nombre,
        "rol":    rol,
        "exp":    int(time.time()) + expiry,
        "jti":    secrets.token_urlsafe(32),
    }).encode())
    sig = _sign(f"{header}.{payload}", secret)
    return f"{header}.{payload}.{sig}"


def verify_token(token: str) -> dict | None:
    try:
        secret = current_app.config["JWT_SECRET"]
        header, payload, sig = token.split(".")
        if not hmac.compare_digest(sig, _sign(f"{header}.{payload}", secret)):
            return None
        data = json.loads(base64.urlsafe_b64decode(payload + "=="))
        # Validate claim types to reject forged tokens
        if not isinstance(data.get("sub"), int):
            return None
        if not isinstance(data.get("nombre"), str):
            return None
        if data.get("rol") not in ("admin", "cajero"):
            return None
        if not isinstance(data.get("exp"), (int, float)):
            return None
        if data["exp"] < time.time():
            return None
        # If a 'type' claim is present it must equal "access"
        if "type" in data and data["type"] != "access":
            return None
        return data
    except Exception:
        return None


# ─────────────────────────────────────────────
# Decoradores
# ─────────────────────────────────────────────

def login_required(f):
    """Valida el Bearer token. Inyecta request.user_id, .user_nombre, .user_rol."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return jsonify({"error": "Token requerido"}), 401
        data = verify_token(auth[7:])
        if not data:
            return jsonify({"error": "Token inválido o expirado"}), 401
        if not isinstance(data.get("jti"), str) or not data["jti"]:
            return jsonify({"error": "Sesión antigua; inicia sesión nuevamente"}), 401
        from .database import get_db

        with get_db().cursor() as cur:
            cur.execute(
                "SELECT EXISTS(SELECT 1 FROM tokens_revocados WHERE jti = %s) AS revocado",
                (data["jti"],),
            )
            if cur.fetchone()["revocado"]:
                return jsonify({"error": "La sesión fue cerrada"}), 401
        request.user_id     = data["sub"]
        request.user_nombre = data["nombre"]
        request.user_rol    = data["rol"]
        request.auth_jti    = data["jti"]
        request.auth_exp    = data["exp"]
        return f(*args, **kwargs)
    return wrapper


def admin_required(f):
    """Exige rol 'admin'. Debe ir DESPUÉS de @login_required."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        if getattr(request, "user_rol", None) != "admin":
            return jsonify({"error": "Se requiere rol administrador"}), 403
        return f(*args, **kwargs)
    return wrapper


# ─────────────────────────────────────────────
# Hash de PIN
# ─────────────────────────────────────────────

def hash_pin(pin: str) -> str:
    """Hash a PIN with bcrypt. Returns the hash as a str for DB storage."""
    return bcrypt.hashpw(pin.encode("utf-8"), bcrypt.gensalt()).decode()


def check_pin(pin: str, stored_hash: str) -> bool:
    """
    Verify a PIN against a stored hash.
    Handles bcrypt hashes (new, start with $2b$ or $2y$) and legacy SHA-256
    hashes (exactly 64 hex chars). The len==64 heuristic is safe because
    bcrypt.hashpw with gensalt() always produces 60-char output.
    """
    if len(stored_hash) == 64:
        # Legacy SHA-256 (no salt) — verify and let the login route upgrade to bcrypt
        return hmac.compare_digest(
            hashlib.sha256(pin.encode("utf-8")).hexdigest(),
            stored_hash,
        )
    try:
        return bcrypt.checkpw(pin.encode("utf-8"), stored_hash.encode("utf-8"))
    except Exception:
        return False
