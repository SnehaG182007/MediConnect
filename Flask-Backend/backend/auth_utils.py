import hmac
import os
from functools import wraps
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
from flask import request, jsonify
from database import get_db_connection


def is_valid_internal_key():
    expected = (os.getenv("INTERNAL_API_KEY") or "").strip()
    if not expected:
        return False
    provided = (request.headers.get("X-Internal-Key") or "").strip()
    return bool(provided) and hmac.compare_digest(provided, expected)


def get_serializer():
    secret = (os.getenv("AUTH_SECRET_KEY") or "").strip()
    if not secret:
        raise RuntimeError("AUTH_SECRET_KEY is not configured.")
    if os.getenv("FLASK_ENV", "").lower() == "production" and len(secret) < 24:
        raise RuntimeError(
            "AUTH_SECRET_KEY must be at least 24 characters in production."
        )
    return URLSafeTimedSerializer(secret, salt="mediconnect-auth-v1")


def create_token(user_id):
    return get_serializer().dumps({"user_id": user_id})


def get_current_user():
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None

    token = header[7:].strip()
    if not token:
        return None

    try:
        payload = get_serializer().loads(token, max_age=8 * 60 * 60)
    except (BadSignature, SignatureExpired):
        return None

    connection = get_db_connection()
    try:
        user = connection.execute(
            """
            SELECT id, username, role, patient_id, display_name,
                   department, doctor_name, active
            FROM users
            WHERE id = ?
            """,
            (payload.get("user_id"),)
        ).fetchone()

        if not user or not user["active"]:
            return None

        return dict(user)
    finally:
        connection.close()


def login_required(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({
                "success": False,
                "error": "Authentication required or session expired."
            }), 401

        request.current_user = user
        return function(*args, **kwargs)

    return wrapper


def roles_required(*allowed_roles):
    def decorator(function):
        @wraps(function)
        def wrapper(*args, **kwargs):
            user = get_current_user()
            if not user:
                return jsonify({
                    "success": False,
                    "error": "Authentication required or session expired."
                }), 401

            if user["role"] not in allowed_roles:
                return jsonify({
                    "success": False,
                    "error": "You are not authorized to access this resource."
                }), 403

            request.current_user = user
            return function(*args, **kwargs)

        return wrapper
    return decorator


def internal_or_roles_required(*allowed_roles):
    """Allow requests carrying a valid internal service key OR an authenticated user with an allowed role."""
    def decorator(function):
        @wraps(function)
        def wrapper(*args, **kwargs):
            if is_valid_internal_key():
                request.current_user = {"role": "internal", "username": "internal-service"}
                return function(*args, **kwargs)

            # In production, strictly require authentication when INTERNAL_API_KEY is configured
            enforce = bool((os.getenv("INTERNAL_API_KEY") or "").strip()) or (
                os.getenv("FLASK_ENV", "").lower() == "production"
            )
            user = get_current_user()
            if user:
                if user["role"] not in allowed_roles:
                    return jsonify({
                        "success": False,
                        "error": "You are not authorized to access this resource."
                    }), 403
                request.current_user = user
                return function(*args, **kwargs)

            if enforce:
                return jsonify({
                    "success": False,
                    "error": "Authentication required or session expired."
                }), 401

            return function(*args, **kwargs)

        return wrapper
    return decorator
