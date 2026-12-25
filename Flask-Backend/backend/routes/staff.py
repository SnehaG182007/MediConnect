
from datetime import date

from flask import Blueprint, jsonify, request

from auth_utils import roles_required
from database import get_db_connection, log_action

staff_bp = Blueprint("staff", __name__)

ALLOWED_STATUSES = [
    "Waiting",
    "Called",
    "In Service",
    "Completed",
    "Cancelled"
]


# --------------------------------------------------
# STAFF DASHBOARD
# --------------------------------------------------

@staff_bp.route("/api/staff/dashboard", methods=["GET"])
@roles_required("staff")
def staff_dashboard():

    user = request.current_user
    department = (user.get("department") or "").strip()

    if not department:
        return jsonify({
            "success": False,
            "error": "No department assigned to this staff account."
        }), 400

    today = date.today().isoformat()
    connection = get_db_connection()

    try:
        appointments = connection.execute(
            """
            SELECT a.id, a.patient_id, p.name AS patient_name,
                   a.department, a.doctor_name,
                   a.appointment_date, a.appointment_time, a.status
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            WHERE LOWER(a.department) = LOWER(?)
              AND a.appointment_date = ?
            ORDER BY a.appointment_time, a.id
            """,
            (department, today)
        ).fetchall()

        patients = connection.execute(
            """
            SELECT DISTINCT p.id, p.name
            FROM patients p
            JOIN appointments a ON a.patient_id = p.id
            WHERE LOWER(a.department) = LOWER(?)
            ORDER BY p.name
            """,
            (department,)
        ).fetchall()

        queue = connection.execute(
            """
            SELECT q.id, q.patient_id, p.name AS patient_name,
                   q.appointment_id, q.department,
                   q.queue_number, q.queue_date, q.status
            FROM queue_entries q
            JOIN patients p ON p.id = q.patient_id
            WHERE LOWER(q.department) = LOWER(?)
              AND q.queue_date = ?
            ORDER BY q.queue_number
            """,
            (department, today)
        ).fetchall()

        return jsonify({
            "success": True,
            "date": today,
            "department": department,
            "appointments": [dict(row) for row in appointments],
            "patients": [dict(row) for row in patients],
            "queue": [dict(row) for row in queue]
        })

    finally:
        connection.close()


# --------------------------------------------------
# STAFF CHECK-IN
# --------------------------------------------------

@staff_bp.route("/api/staff/check-in", methods=["POST"])
@roles_required("staff")
def staff_check_in():

    user = request.current_user
    department = (user.get("department") or "").strip()

    if not department:
        return jsonify({
            "success": False,
            "error": "No department assigned."
        }), 400

    data = request.get_json(silent=True) or {}
    appointment_id = data.get("appointment_id")

    if not appointment_id:
        return jsonify({
            "success": False,
            "error": "Appointment ID is required."
        }), 400

    today = date.today().isoformat()
    connection = get_db_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        appointment = connection.execute(
            """
            SELECT id, patient_id, department, status
            FROM appointments
            WHERE id = ?
              AND LOWER(department) = LOWER(?)
              AND appointment_date = ?
            """,
            (appointment_id, department, today)
        ).fetchone()

        if not appointment:
            connection.rollback()
            return jsonify({
                "success": False,
                "error": "Today's appointment was not found in your department."
            }), 404

        if (appointment["status"] or "").lower() == "cancelled":
            connection.rollback()
            return jsonify({
                "success": False,
                "error": "Cancelled appointments cannot be checked in."
            }), 400
        duplicate = connection.execute(
            """
            SELECT id, queue_number, status
            FROM queue_entries
            WHERE appointment_id = ?
              AND LOWER(department) = LOWER(?)
              AND queue_date = ?
            """,
            (appointment["id"], department, today)
        ).fetchone()

        if duplicate:
            connection.rollback()
            return jsonify({
                "success": False,
                "error": "This appointment has already been checked in.",
                "queue_id": duplicate["id"],
                "queue_number": duplicate["queue_number"],
                "status": duplicate["status"]
            }), 409
                

        last_number = connection.execute(
            """
            SELECT MAX(queue_number)
            FROM queue_entries
            WHERE LOWER(department) = LOWER(?)
              AND queue_date = ?
            """,
            (department, today)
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
                appointment["patient_id"],
                appointment["id"],
                department,
                queue_number,
                today
            )
        )

        queue_id = cursor.lastrowid

        connection.execute(
            """
            INSERT INTO patient_journey (
                patient_id, appointment_id, stage, status, notes
            )
            VALUES (?, ?, 'Check-in', 'Completed', ?)
            """,
            (
                appointment["patient_id"],
                appointment["id"],
                f"Checked in by staff ({department}), queue #{queue_number}."
            )
        )

        connection.commit()

        log_action(
            "Staff Patient Check-in",
            f"Staff {user.get('username')} checked in "
            f"appointment {appointment_id}. Queue number {queue_number}."
        )

        return jsonify({
            "success": True,
            "message": "Patient checked in successfully.",
            "queue_id": queue_id,
            "appointment_id": appointment_id,
            "patient_id": appointment["patient_id"],
            "department": department,
            "queue_number": queue_number,
            "status": "Waiting"
        }), 201

    except Exception:
        connection.rollback()
        return jsonify({
            "success": False,
            "error": "Unable to check in patient."
        }), 500

    finally:
        connection.close()


# --------------------------------------------------
# STAFF QUEUE STATUS UPDATE
# --------------------------------------------------

@staff_bp.route(
    "/api/staff/queue/<int:queue_id>/status",
    methods=["PUT"]
)
@roles_required("staff")
def staff_update_queue_status(queue_id):

    user = request.current_user
    department = (user.get("department") or "").strip()

    if not department:
        return jsonify({
            "success": False,
            "error": "No department assigned."
        }), 400

    data = request.get_json(silent=True) or {}
    new_status = data.get("status")

    if new_status not in ALLOWED_STATUSES:
        return jsonify({
            "success": False,
            "error": "Invalid queue status.",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    connection = get_db_connection()

    try:
        queue_entry = connection.execute(
            """
            SELECT id, patient_id, appointment_id, status
            FROM queue_entries
            WHERE id = ?
              AND LOWER(department) = LOWER(?)
            """,
            (queue_id, department)
        ).fetchone()

        if not queue_entry:
            return jsonify({
                "success": False,
                "error": "Queue entry not found in your department."
            }), 404

        old_status = queue_entry["status"]

        connection.execute(
            """
            UPDATE queue_entries
            SET status = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND LOWER(department) = LOWER(?)
            """,
            (new_status, queue_id, department)
        )

        if new_status == "Completed" and queue_entry["appointment_id"]:
            connection.execute(
                """
                UPDATE appointments
                SET status = 'Completed'
                WHERE id = ? AND status != 'Cancelled'
                """,
                (queue_entry["appointment_id"],)
            )
            connection.execute(
                """
                INSERT INTO patient_journey (
                    patient_id, appointment_id, stage, status, notes
                )
                VALUES (?, ?, 'Completed', 'Completed', ?)
                """,
                (
                    queue_entry["patient_id"],
                    queue_entry["appointment_id"],
                    f"Visit completed ({department})."
                )
            )
        elif new_status == "In Service" and queue_entry["appointment_id"]:
            connection.execute(
                """
                INSERT INTO patient_journey (
                    patient_id, appointment_id, stage, status, notes
                )
                VALUES (?, ?, 'Consultation', 'In Progress', ?)
                """,
                (
                    queue_entry["patient_id"],
                    queue_entry["appointment_id"],
                    f"Patient called in for consultation ({department})."
                )
            )

        connection.commit()

        log_action(
            "Staff Queue Status Updated",
            f"Staff {user.get('username')} updated queue {queue_id}: "
            f"{old_status} -> {new_status}"
        )

        return jsonify({
            "success": True,
            "message": "Queue status updated successfully.",
            "queue_id": queue_id,
            "old_status": old_status,
            "new_status": new_status
        }), 200

    except Exception:
        connection.rollback()
        return jsonify({
            "success": False,
            "error": "Unable to update queue status."
        }), 500

    finally:
        connection.close()
