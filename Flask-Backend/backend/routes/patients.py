
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

patients_bp = Blueprint("patients", __name__)


# --------------------------------------------------
# 1. REGISTER A NEW PATIENT
# --------------------------------------------------

@patients_bp.route("/api/patients", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def register_patient():

    data = request.get_json(silent=True) or {}

    name = data.get("name")
    phone = data.get("phone")
    age = data.get("age")

    if not name or not phone:
        return jsonify({
            "error": "Name and phone are required"
        }), 400

    connection = get_db_connection()

    try:

        cursor = connection.execute(
            """
            INSERT INTO patients (name, phone, age)
            VALUES (?, ?, ?)
            """,
            (name, phone, age)
        )

        connection.commit()
        patient_id = cursor.lastrowid

        log_action(
            "Patient Registered",
            f"Patient ID: {patient_id}"
        )

        return jsonify({
            "message": "Patient registered successfully",
            "patient_id": patient_id
        }), 201

    except Exception as error:

        if "UNIQUE constraint failed" in str(error):
            return jsonify({
                "error": "This phone number is already registered"
            }), 409

        return jsonify({
            "error": "Unable to register patient"
        }), 500

    finally:
        connection.close()


# --------------------------------------------------
# 2. GET ALL REGISTERED PATIENTS
# --------------------------------------------------

@patients_bp.route("/api/patients", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_patients():

    connection = get_db_connection()

    try:

        patients = connection.execute(
            """
            SELECT id, name, phone, age, created_at
            FROM patients
            ORDER BY id DESC
            """
        ).fetchall()

        return jsonify([
            dict(patient) for patient in patients
        ]), 200

    finally:
        connection.close()


# --------------------------------------------------
# 3. VERIFY EXISTING PATIENT USING PHONE NUMBER
# --------------------------------------------------

@patients_bp.route("/api/patients/verify", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def verify_patient():

    phone = request.args.get("phone", "").strip()

    if not phone:
        return jsonify({
            "error": "Phone number is required"
        }), 400

    connection = get_db_connection()

    try:

        patient = connection.execute(
            """
            SELECT id, name, phone, age
            FROM patients
            WHERE phone = ?
            """,
            (phone,)
        ).fetchone()

        if patient is None:
            return jsonify({
                "exists": False,
                "message": "Patient not found. Registration required."
            }), 404

        return jsonify({
            "exists": True,
            "message": "Patient verified successfully",
            "patient": dict(patient)
        }), 200

    finally:
        connection.close()
