
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

journey_bp = Blueprint("journey", __name__)

ALLOWED_STAGES = [
    "Registration",
    "Appointment",
    "Check-in",
    "Waiting",
    "Consultation",
    "Billing",
    "Reports",
    "Completed"
]

ALLOWED_STATUSES = [
    "Pending",
    "In Progress",
    "Completed",
    "Cancelled",
    "On Hold"
]


# --------------------------------------------------
# ADD PATIENT JOURNEY UPDATE
# --------------------------------------------------

@journey_bp.route("/api/journey", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def add_journey():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    appointment_id = data.get("appointment_id")
    stage = data.get("stage")
    status = data.get("status")
    notes = data.get("notes", "")

    if not patient_id or not stage or not status:
        return jsonify({
            "error": "patient_id, stage and status are required"
        }), 400

    if stage not in ALLOWED_STAGES:
        return jsonify({
            "error": "Invalid stage",
            "allowed_stages": ALLOWED_STAGES
        }), 400

    if status not in ALLOWED_STATUSES:
        return jsonify({
            "error": "Invalid status",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    if not isinstance(notes, str):
        return jsonify({"error": "Notes must be text"}), 400

    connection = get_db_connection()

    try:

        patient = connection.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        ).fetchone()

        if not patient:
            return jsonify({"error": "Patient not found"}), 404

        if appointment_id is not None:

            appointment = connection.execute(
                """
                SELECT id, patient_id
                FROM appointments
                WHERE id = ?
                """,
                (appointment_id,)
            ).fetchone()

            if not appointment:
                return jsonify({"error": "Appointment not found"}), 404

            if appointment["patient_id"] != patient_id:
                return jsonify({
                    "error": "Appointment does not belong to this patient"
                }), 400

        cursor = connection.execute(
            """
            INSERT INTO patient_journey
            (patient_id, appointment_id, stage, status, notes)
            VALUES (?, ?, ?, ?, ?)
            """,
            (patient_id, appointment_id, stage, status, notes)
        )

        journey_id = cursor.lastrowid

        connection.commit()

        log_action(
            "Patient journey updated",
            f"Journey ID: {journey_id}, Patient ID: {patient_id}, "
            f"Stage: {stage}, Status: {status}"
        )

        return jsonify({
            "message": "Patient journey update added successfully",
            "journey_id": journey_id,
            "patient_id": patient_id,
            "appointment_id": appointment_id,
            "stage": stage,
            "status": status
        }), 201

    except Exception:
        connection.rollback()
        return jsonify({
            "error": "Unable to add patient journey update"
        }), 500

    finally:
        connection.close()


# --------------------------------------------------
# GET ALL PATIENT JOURNEY RECORDS
# --------------------------------------------------

@journey_bp.route("/api/journey", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_all_journeys():

    connection = get_db_connection()

    try:

        records = connection.execute(
            """
            SELECT
                j.*,
                p.name AS patient_name
            FROM patient_journey j
            JOIN patients p ON j.patient_id = p.id
            ORDER BY j.created_at DESC, j.id DESC
            """
        ).fetchall()

        return jsonify([
            dict(record) for record in records
        ]), 200

    finally:
        connection.close()


# --------------------------------------------------
# GET JOURNEY FOR ONE PATIENT
# --------------------------------------------------

@journey_bp.route(
    "/api/journey/patient/<int:patient_id>",
    methods=["GET"]
)
@internal_or_roles_required("supervisor", "staff")
def get_patient_journey(patient_id):

    connection = get_db_connection()

    try:

        patient = connection.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        ).fetchone()

        if not patient:
            return jsonify({
                "error": "Patient not found"
            }), 404

        records = connection.execute(
            """
            SELECT *
            FROM patient_journey
            WHERE patient_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (patient_id,)
        ).fetchall()

        return jsonify([
            dict(record) for record in records
        ]), 200

    finally:
        connection.close()


# --------------------------------------------------
# UPDATE A JOURNEY RECORD
# --------------------------------------------------

@journey_bp.route(
    "/api/journey/<int:journey_id>",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_journey(journey_id):

    data = request.get_json(silent=True) or {}

    allowed_fields = ["stage", "status", "notes"]

    updates = {
        field: data[field]
        for field in allowed_fields
        if field in data
    }

    if not updates:
        return jsonify({
            "error": "Provide at least one field to update"
        }), 400

    if "stage" in updates and updates["stage"] not in ALLOWED_STAGES:
        return jsonify({
            "error": "Invalid stage",
            "allowed_stages": ALLOWED_STAGES
        }), 400

    if "status" in updates and updates["status"] not in ALLOWED_STATUSES:
        return jsonify({
            "error": "Invalid status",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    if "notes" in updates and not isinstance(updates["notes"], str):
        return jsonify({"error": "Notes must be text"}), 400

    connection = get_db_connection()

    try:

        existing = connection.execute(
            "SELECT * FROM patient_journey WHERE id = ?",
            (journey_id,)
        ).fetchone()

        if not existing:
            return jsonify({
                "error": "Journey record not found"
            }), 404

        set_clause = ", ".join(
            f"{field} = ?" for field in updates
        )

        values = list(updates.values())
        values.append(journey_id)

        connection.execute(
            f"""
            UPDATE patient_journey
            SET {set_clause}
            WHERE id = ?
            """,
            values
        )

        connection.commit()

        log_action(
            "Patient journey record edited",
            f"Journey ID: {journey_id}, "
            f"Updated fields: {', '.join(updates.keys())}"
        )

        return jsonify({
            "message": "Patient journey updated successfully",
            "journey_id": journey_id,
            "updated_fields": updates
        }), 200

    except Exception:
        connection.rollback()
        return jsonify({
            "error": "Unable to update patient journey"
        }), 500

    finally:
        connection.close()
