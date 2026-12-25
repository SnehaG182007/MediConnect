
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

queue_bp = Blueprint("queue", __name__)

ALLOWED_STATUSES = [
    "Waiting",
    "Called",
    "In Service",
    "Completed",
    "Cancelled"
]


# --------------------------------------------------
# ADD PATIENT TO QUEUE
# --------------------------------------------------

@queue_bp.route("/api/queue", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def add_to_queue():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    department = data.get("department")
    appointment_id = data.get("appointment_id")

    if not patient_id or not department:
        return jsonify({
            "error": "patient_id and department are required"
        }), 400

    if not isinstance(department, str) or not department.strip():
        return jsonify({"error": "Invalid department"}), 400

    department = department.strip()

    connection = get_db_connection()

    try:

        connection.execute("BEGIN IMMEDIATE")

        patient = connection.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        ).fetchone()

        if not patient:
            return jsonify({"error": "Patient not found"}), 404

        if appointment_id is not None:

            appointment = connection.execute(
                """
                SELECT id, patient_id, department
                FROM appointments
                WHERE id = ?
                """,
                (appointment_id,)
            ).fetchone()

            if not appointment:
                return jsonify({
                    "error": "Appointment not found"
                }), 404

            if appointment["patient_id"] != patient_id:
                return jsonify({
                    "error": "Appointment does not belong to this patient"
                }), 400

            if appointment["department"].strip().lower() != department.lower():
                return jsonify({
                    "error": "Department does not match the appointment"
                }), 400

        queue_date = connection.execute(
            "SELECT DATE('now', 'localtime')"
        ).fetchone()[0]

        duplicate = connection.execute(
            """
            SELECT id FROM queue_entries
            WHERE patient_id = ?
            AND LOWER(department) = LOWER(?)
            AND queue_date = ?
            AND status IN ('Waiting', 'Called', 'In Service')
            """,
            (patient_id, department, queue_date)
        ).fetchone()

        if duplicate:
            return jsonify({
                "error": "Patient is already in this department queue",
                "queue_id": duplicate["id"]
            }), 409

        last_number = connection.execute(
            """
            SELECT MAX(queue_number)
            FROM queue_entries
            WHERE LOWER(department) = LOWER(?)
            AND queue_date = ?
            """,
            (department, queue_date)
        ).fetchone()[0]

        queue_number = (last_number or 0) + 1

        cursor = connection.execute(
            """
            INSERT INTO queue_entries (
                patient_id,
                appointment_id,
                department,
                queue_number,
                queue_date,
                status
            )
            VALUES (?, ?, ?, ?, ?, 'Waiting')
            """,
            (
                patient_id,
                appointment_id,
                department,
                queue_number,
                queue_date
            )
        )

        queue_id = cursor.lastrowid

        connection.commit()

        log_action(
            "Patient Added To Queue",
            f"Patient {patient_id} added to {department}, "
            f"queue number {queue_number}"
        )

        return jsonify({
            "message": "Patient added to queue successfully",
            "queue_id": queue_id,
            "patient_id": patient_id,
            "department": department,
            "queue_number": queue_number,
            "queue_date": queue_date,
            "status": "Waiting"
        }), 201

    except Exception:
        connection.rollback()
        return jsonify({
            "error": "Unable to add patient to queue"
        }), 500

    finally:
        connection.close()


# --------------------------------------------------
# GET ALL QUEUE ENTRIES
# --------------------------------------------------

@queue_bp.route("/api/queue", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_queue():

    connection = get_db_connection()

    try:

        query = """
            SELECT
                q.*,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM queue_entries q
            JOIN patients p ON q.patient_id = p.id
            WHERE 1 = 1
        """

        parameters = []

        department = request.args.get("department")
        status = request.args.get("status")
        queue_date = request.args.get("queue_date")

        if department:
            query += " AND LOWER(q.department) = LOWER(?)"
            parameters.append(department)

        if status:
            if status not in ALLOWED_STATUSES:
                return jsonify({
                    "error": "Invalid status",
                    "allowed_statuses": ALLOWED_STATUSES
                }), 400

            query += " AND q.status = ?"
            parameters.append(status)

        if queue_date:
            query += " AND q.queue_date = ?"
            parameters.append(queue_date)

        query += " ORDER BY q.department, q.queue_number"

        rows = connection.execute(
            query, parameters
        ).fetchall()

        return jsonify({
            "total": len(rows),
            "queue": [dict(row) for row in rows]
        }), 200

    finally:
        connection.close()


# --------------------------------------------------
# GET ONE PATIENT'S QUEUE
# --------------------------------------------------

@queue_bp.route(
    "/api/queue/patient/<int:patient_id>",
    methods=["GET"]
)
@internal_or_roles_required("supervisor", "staff")
def get_patient_queue(patient_id):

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

        rows = connection.execute(
            """
            SELECT *
            FROM queue_entries
            WHERE patient_id = ?
            ORDER BY created_at DESC, id DESC
            """,
            (patient_id,)
        ).fetchall()

        return jsonify({
            "patient_id": patient_id,
            "total": len(rows),
            "queue_entries": [dict(row) for row in rows]
        }), 200

    finally:
        connection.close()


# --------------------------------------------------
# UPDATE QUEUE STATUS
# --------------------------------------------------

@queue_bp.route(
    "/api/queue/<int:queue_id>/status",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_queue_status(queue_id):

    data = request.get_json(silent=True) or {}
    new_status = data.get("status")

    if new_status not in ALLOWED_STATUSES:
        return jsonify({
            "error": "Invalid status",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    connection = get_db_connection()

    try:

        queue_entry = connection.execute(
            "SELECT * FROM queue_entries WHERE id = ?",
            (queue_id,)
        ).fetchone()

        if not queue_entry:
            return jsonify({
                "error": "Queue entry not found"
            }), 404

        old_status = queue_entry["status"]

        connection.execute(
            """
            UPDATE queue_entries
            SET status = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (new_status, queue_id)
        )

        connection.commit()

        log_action(
            "Queue Status Updated",
            f"Queue {queue_id}: {old_status} -> {new_status}"
        )

        return jsonify({
            "message": "Queue status updated successfully",
            "queue_id": queue_id,
            "old_status": old_status,
            "new_status": new_status
        }), 200

    except Exception:
        connection.rollback()
        return jsonify({
            "error": "Unable to update queue status"
        }), 500

    finally:
        connection.close()
