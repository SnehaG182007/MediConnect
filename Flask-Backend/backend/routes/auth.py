
import secrets
import threading
from datetime import datetime, timezone, timedelta

from flask import Blueprint, request, jsonify
from werkzeug.security import check_password_hash, generate_password_hash

from database import get_db_connection
from auth_utils import create_token, login_required


auth_bp = Blueprint("auth", __name__)

# DEMO ONLY: OTPs are stored temporarily in server memory.
# Restarting Flask clears all pending OTPs.
demo_otps = {}
otp_lock = threading.Lock()


@auth_bp.route("/api/auth/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}

    username = str(data.get("username", "")).strip()
    password = data.get("password", "")

    if not username or not isinstance(password, str) or not password:
        return jsonify({
            "success": False,
            "error": "Username and password are required."
        }), 400

    connection = get_db_connection()

    try:
        user = connection.execute(
            """
            SELECT id, username, password_hash, role, patient_id,
                   display_name, department, doctor_name, active
            FROM users
            WHERE username = ?
            """,
            (username,)
        ).fetchone()

        if (
            not user
            or not user["active"]
            or not check_password_hash(user["password_hash"], password)
        ):
            return jsonify({
                "success": False,
                "error": "Invalid username or password."
            }), 401

        token = create_token(user["id"])

        return jsonify({
            "success": True,
            "token": token,
            "user": {
                "id": user["id"],
                "username": user["username"],
                "role": user["role"],
                "patient_id": user["patient_id"],
                "display_name": user["display_name"],
                "department": user["department"],
                "doctor_name": user["doctor_name"]
            }
        })

    finally:
        connection.close()


@auth_bp.route("/api/auth/me", methods=["GET"])
@login_required
def current_user():
    user = request.current_user

    patient = None

    if user["role"] == "patient" and user["patient_id"]:
        connection = get_db_connection()

        try:
            patient = connection.execute(
                """
                SELECT id, name, phone, age
                FROM patients
                WHERE id = ?
                """,
                (user["patient_id"],)
            ).fetchone()

        finally:
            connection.close()

    return jsonify({
        "success": True,
        "user": {
            "id": user["id"],
            "username": user["username"],
            "role": user["role"],
            "patient_id": user["patient_id"],
            "display_name": (
                patient["name"] if patient else user["display_name"]
            ),
            "phone": patient["phone"] if patient else None,
            "age": patient["age"] if patient else None,
            "department": user["department"],
            "doctor_name": user["doctor_name"]
        }
    })
@auth_bp.route("/api/auth/send-demo-otp", methods=["POST"])
def send_demo_otp():
    data = request.get_json(silent=True) or {}

    phone = str(data.get("phone", "")).strip()

    if not phone.isdigit() or not 10 <= len(phone) <= 15:
        return jsonify({
            "success": False,
            "error": "Enter a valid phone number."
        }), 400

    connection = get_db_connection()

    try:
        existing = connection.execute(
            "SELECT id FROM patients WHERE phone = ?",
            (phone,)
        ).fetchone()

        if existing:
            return jsonify({
                "success": False,
                "error": "This phone number is already registered. Please contact hospital staff to link an existing patient record."
            }), 409

    finally:
        connection.close()

    otp = f"{secrets.randbelow(1000000):06d}"

    with otp_lock:
        demo_otps[phone] = {
            "otp": otp,
            "expires": datetime.now(timezone.utc) + timedelta(minutes=5),
            "attempts": 0
        }

    # DEMO ONLY: returning the OTP allows the frontend to display it.
    # Never expose OTPs this way in a real deployment.
    return jsonify({
        "success": True,
        "message": "Demo OTP generated. It expires in 5 minutes.",
        "demo_otp": otp
    })


@auth_bp.route("/api/auth/register-patient", methods=["POST"])
def register_patient():
    data = request.get_json(silent=True) or {}

    name = str(data.get("name", "")).strip()
    phone = str(data.get("phone", "")).strip()
    username = str(data.get("username", "")).strip()
    password = data.get("password", "")
    otp = str(data.get("otp", "")).strip()
    age_value = data.get("age")

    if not name or len(name) > 100:
        return jsonify({
            "success": False,
            "error": "Enter a valid patient name."
        }), 400

    if not phone.isdigit() or not 10 <= len(phone) <= 15:
        return jsonify({
            "success": False,
            "error": "Enter a valid phone number."
        }), 400

    if len(username) < 3 or len(username) > 40:
        return jsonify({
            "success": False,
            "error": "Username must contain 3 to 40 characters."
        }), 400

    if not isinstance(password, str) or len(password) < 12:
        return jsonify({
            "success": False,
            "error": "Password must contain at least 12 characters."
        }), 400

    if len(otp) != 6 or not otp.isdigit():
        return jsonify({
            "success": False,
            "error": "Enter the six-digit demo OTP."
        }), 400

    age = None

    if age_value not in (None, ""):
        try:
            age = int(age_value)
        except (ValueError, TypeError):
            return jsonify({
                "success": False,
                "error": "Age must be a valid number."
            }), 400

        if not 0 <= age <= 120:
            return jsonify({
                "success": False,
                "error": "Enter a valid age."
            }), 400

    # Verify OTP and reserve it for this registration attempt.
    with otp_lock:
        record = demo_otps.get(phone)

        if not record:
            return jsonify({
                "success": False,
                "error": "Please generate a new demo OTP."
            }), 400

        if datetime.now(timezone.utc) >= record["expires"]:
            demo_otps.pop(phone, None)

            return jsonify({
                "success": False,
                "error": "Demo OTP expired. Generate a new one."
            }), 400

        if record["attempts"] >= 5:
            demo_otps.pop(phone, None)

            return jsonify({
                "success": False,
                "error": "Too many incorrect attempts. Generate a new OTP."
            }), 429

        if not secrets.compare_digest(record["otp"], otp):
            record["attempts"] += 1

            return jsonify({
                "success": False,
                "error": "Incorrect demo OTP."
            }), 400

        # Consume OTP before creating the account.
        demo_otps.pop(phone, None)

    connection = get_db_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        existing_phone = connection.execute(
            "SELECT id FROM patients WHERE phone = ?",
            (phone,)
        ).fetchone()

        if existing_phone:
            connection.rollback()

            return jsonify({
                "success": False,
                "error": "This phone number is already registered."
            }), 409

        existing_username = connection.execute(
            "SELECT id FROM users WHERE username = ?",
            (username,)
        ).fetchone()

        if existing_username:
            connection.rollback()

            return jsonify({
                "success": False,
                "error": "This username is already taken."
            }), 409

        patient_cursor = connection.execute(
            """
            INSERT INTO patients (name, phone, age)
            VALUES (?, ?, ?)
            """,
            (name, phone, age)
        )

        patient_id = patient_cursor.lastrowid

        password_hash = generate_password_hash(password)

        user_cursor = connection.execute(
            """
            INSERT INTO users (
                username, password_hash, role,
                patient_id, display_name
            )
            VALUES (?, ?, 'patient', ?, ?)
            """,
            (username, password_hash, patient_id, name)
        )

        user_id = user_cursor.lastrowid

        connection.commit()

        token = create_token(user_id)

        return jsonify({
            "success": True,
            "message": "Patient account created successfully.",
            "token": token,
            "user": {
                "id": user_id,
                "username": username,
                "role": "patient",
                "patient_id": patient_id,
                "display_name": name,
                "department": None,
                "doctor_name": None
            }
        }), 201

    except Exception as error:
        connection.rollback()

        if "UNIQUE constraint failed" in str(error):
            return jsonify({
                "success": False,
                "error": "This username or phone number is already registered."
            }), 409

        print("Patient registration error:", str(error))

        return jsonify({
            "success": False,
            "error": "Unable to complete patient registration."
        }), 500

    finally:
        connection.close()

