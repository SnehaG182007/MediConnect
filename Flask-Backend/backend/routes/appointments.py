
import sqlite3
from flask import Blueprint, jsonify, request
from database import get_db_connection, log_action
from datetime import datetime, date
from auth_utils import roles_required, internal_or_roles_required


appointments_bp = Blueprint("appointments", __name__)


def record_journey_event(cursor, patient_id, appointment_id, stage, status, notes=""):
    cursor.execute("""
        INSERT INTO patient_journey (patient_id, appointment_id, stage, status, notes)
        VALUES (?, ?, ?, ?, ?)
    """, (patient_id, appointment_id, stage, status, notes))


# --------------------------------------------------
# HOSPITAL DATA
# --------------------------------------------------

HOSPITAL_DATA = {
    "Cardiology": ["Dr. Sharma", "Dr. Mehta"],
    "Neurology": ["Dr. Kumar", "Dr. Rao"],
    "Orthopedics": ["Dr. Reddy", "Dr. Patel"],
    "General Medicine": ["Dr. Priya", "Dr. Arjun"],
    "Dermatology": ["Dr. Ananya", "Dr. Verma"]
}

TIME_SLOTS = [
    "09:00 AM",
    "09:30 AM",
    "10:00 AM",
    "10:30 AM",
    "11:00 AM",
    "11:30 AM",
    "02:00 PM",
    "02:30 PM",
    "03:00 PM",
    "03:30 PM"
]


# --------------------------------------------------
# HELPER FUNCTIONS
# --------------------------------------------------

def normalize_time(time_value):
    if not time_value:
        return None

    for fmt in ("%I:%M %p", "%H:%M"):
        try:
            parsed = datetime.strptime(time_value.strip(), fmt)
            return parsed.strftime("%I:%M %p")
        except ValueError:
            continue

    return None


def validate_appointment_date(date_value):
    if not date_value:
        return False

    try:
        appointment_date = datetime.strptime(
            date_value, "%Y-%m-%d"
        ).date()

        return appointment_date >= date.today()

    except (ValueError, TypeError):
        return False


def validate_doctor(department, doctor_name):
    if department not in HOSPITAL_DATA:
        return False

    return doctor_name in HOSPITAL_DATA[department]


def is_slot_available(
    cursor,
    doctor_name,
    appointment_date,
    appointment_time,
    exclude_id=None
):
    query = """
        SELECT COUNT(*)
        FROM appointments
        WHERE doctor_name = ?
        AND appointment_date = ?
        AND appointment_time = ?
        AND status IN ('Booked', 'Confirmed')
    """

    params = [
        doctor_name,
        appointment_date,
        appointment_time
    ]

    if exclude_id is not None:
        query += " AND id != ?"
        params.append(exclude_id)

    cursor.execute(query, params)

    return cursor.fetchone()[0] == 0


def get_patient_id():
    return request.current_user.get("patient_id")


# --------------------------------------------------
# 1. GET DEPARTMENTS
# --------------------------------------------------

@appointments_bp.route("/api/departments", methods=["GET"])
def get_departments():
    return jsonify({
        "departments": list(HOSPITAL_DATA.keys())
    }), 200


# --------------------------------------------------
# 2. GET DOCTORS
# --------------------------------------------------

@appointments_bp.route("/api/doctors", methods=["GET"])
def get_doctors():
    department = request.args.get("department")

    if department:
        if department not in HOSPITAL_DATA:
            return jsonify({
                "error": "Department not found"
            }), 404

        return jsonify({
            "department": department,
            "doctors": HOSPITAL_DATA[department]
        }), 200

    return jsonify({
        "doctors": HOSPITAL_DATA
    }), 200


# --------------------------------------------------
# 3. GET AVAILABLE APPOINTMENT SLOTS
# --------------------------------------------------

@appointments_bp.route("/api/availability", methods=["GET"])
def get_available_slots():
    doctor_name = request.args.get("doctor_name")
    department = request.args.get("department")
    appointment_date = request.args.get("appointment_date")

    if not doctor_name or not department or not appointment_date:
        return jsonify({
            "error": "Doctor name, department and appointment date are required"
        }), 400

    if not validate_doctor(department, doctor_name):
        return jsonify({
            "error": "Invalid doctor or department"
        }), 400

    if not validate_appointment_date(appointment_date):
        return jsonify({
            "error": "Invalid or past appointment date. Use YYYY-MM-DD."
        }), 400

    conn = get_db_connection()

    try:
        cursor = conn.cursor()

        cursor.execute("""
            SELECT appointment_time
            FROM appointments
            WHERE doctor_name = ?
            AND appointment_date = ?
            AND status IN ('Booked', 'Confirmed')
        """, (doctor_name, appointment_date))

        booked_slots = [
            normalize_time(row["appointment_time"])
            for row in cursor.fetchall()
        ]

        available_slots = [
            slot for slot in TIME_SLOTS
            if slot not in booked_slots
        ]

        return jsonify({
            "doctor": doctor_name,
            "department": department,
            "date": appointment_date,
            "available_slots": available_slots,
            "booked_slots": booked_slots
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 4. LEGACY BOOK APPOINTMENT - VOICE RECEPTIONIST
# --------------------------------------------------

@appointments_bp.route("/api/appointments", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def book_appointment():
    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    department = data.get("department")
    doctor_name = data.get("doctor_name")
    appointment_date = data.get("appointment_date")
    appointment_time = normalize_time(
        data.get("appointment_time")
    )

    if not all([
        patient_id,
        department,
        appointment_date,
        appointment_time
    ]):
        return jsonify({
            "error": "Patient ID, department, date and time are required"
        }), 400

    if department not in HOSPITAL_DATA:
        return jsonify({"error": "Invalid department"}), 400

    if not validate_appointment_date(appointment_date):
        return jsonify({
            "error": "Invalid or past appointment date. Use YYYY-MM-DD."
        }), 400

    if appointment_time not in TIME_SLOTS:
        return jsonify({"error": "Invalid appointment time slot"}), 400

    if not doctor_name:
        doctor_name = HOSPITAL_DATA[department][0]

    if not validate_doctor(department, doctor_name):
        return jsonify({
            "error": "Doctor does not belong to this department"
        }), 400

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        cursor.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        )

        if cursor.fetchone() is None:
            conn.rollback()
            return jsonify({"error": "Patient not found"}), 404

        if not is_slot_available(
            cursor,
            doctor_name,
            appointment_date,
            appointment_time
        ):
            conn.rollback()
            return jsonify({
                "error": "This appointment slot is already booked"
            }), 409

        cursor.execute("""
            INSERT INTO appointments (
                patient_id,
                department,
                doctor_name,
                appointment_date,
                appointment_time
            )
            VALUES (?, ?, ?, ?, ?)
        """, (
            patient_id,
            department,
            doctor_name,
            appointment_date,
            appointment_time
        ))

        appointment_id = cursor.lastrowid
        record_journey_event(
            cursor,
            patient_id,
            appointment_id,
            "Appointment",
            "Completed",
            f"Appointment booked with {doctor_name} ({department}) on {appointment_date} at {appointment_time}."
        )
        conn.commit()

        log_action(
            "Appointment Booked",
            f"Appointment ID: {appointment_id}, Patient ID: {patient_id}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment booked successfully",
            "appointment_id": appointment_id,
            "department": department,
            "doctor_name": doctor_name,
            "appointment_date": appointment_date,
            "appointment_time": appointment_time,
            "status": "Booked",
            "journey_logged": True
        }), 201

    except sqlite3.IntegrityError:
        conn.rollback()
        return jsonify({
            "error": "This appointment slot is already booked"
        }), 409

    finally:
        conn.close()


# --------------------------------------------------
# 5. LEGACY GET ALL APPOINTMENTS - EXISTING DASHBOARD
# --------------------------------------------------

@appointments_bp.route("/api/appointments", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_appointments():
    conn = get_db_connection()

    try:
        cursor = conn.cursor()

        cursor.execute("""
            SELECT
                appointments.*,
                patients.name AS patient_name,
                patients.phone AS patient_phone
            FROM appointments
            JOIN patients
                ON appointments.patient_id = patients.id
            ORDER BY appointments.created_at DESC
        """)

        appointments = [
            dict(row) for row in cursor.fetchall()
        ]

        return jsonify(appointments), 200

    finally:
        conn.close()


# --------------------------------------------------
# 6. LEGACY RESCHEDULE APPOINTMENT
# --------------------------------------------------

@appointments_bp.route(
    "/api/appointments/<int:appointment_id>/reschedule",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def reschedule_appointment(appointment_id):
    data = request.get_json(silent=True) or {}

    appointment_date = data.get("appointment_date")
    appointment_time = normalize_time(
        data.get("appointment_time")
    )

    if not appointment_date or not appointment_time:
        return jsonify({
            "error": "New appointment date and time are required"
        }), 400

    if not validate_appointment_date(appointment_date):
        return jsonify({
            "error": "Invalid or past appointment date"
        }), 400

    if appointment_time not in TIME_SLOTS:
        return jsonify({
            "error": "Invalid appointment time slot"
        }), 400

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        cursor.execute("""
            SELECT *
            FROM appointments
            WHERE id = ?
        """, (appointment_id,))

        appointment = cursor.fetchone()

        if appointment is None:
            conn.rollback()
            return jsonify({"error": "Appointment not found"}), 404

        if appointment["status"] not in ("Booked", "Confirmed"):
            conn.rollback()
            return jsonify({
                "error": "Only booked or confirmed appointments can be rescheduled"
            }), 400

        doctor_name = data.get(
            "doctor_name",
            appointment["doctor_name"]
        )

        department = data.get(
            "department",
            appointment["department"]
        )

        if not validate_doctor(department, doctor_name):
            conn.rollback()
            return jsonify({
                "error": "Invalid doctor or department"
            }), 400

        if not is_slot_available(
            cursor,
            doctor_name,
            appointment_date,
            appointment_time,
            exclude_id=appointment_id
        ):
            conn.rollback()
            return jsonify({
                "error": "The requested appointment slot is already booked"
            }), 409

        old_date = appointment["appointment_date"]
        old_time = appointment["appointment_time"]

        cursor.execute("""
            UPDATE appointments
            SET department = ?,
                doctor_name = ?,
                appointment_date = ?,
                appointment_time = ?
            WHERE id = ?
        """, (
            department,
            doctor_name,
            appointment_date,
            appointment_time,
            appointment_id
        ))

        record_journey_event(
            cursor,
            appointment["patient_id"],
            appointment_id,
            "Appointment",
            "In Progress",
            f"Appointment rescheduled from {old_date} {old_time} to {appointment_date} {appointment_time}."
        )

        conn.commit()

        log_action(
            "Appointment Rescheduled",
            f"Appointment ID: {appointment_id}, "
            f"Old: {old_date} {old_time}, "
            f"New: {appointment_date} {appointment_time}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment rescheduled successfully",
            "appointment_id": appointment_id,
            "appointment_date": appointment_date,
            "appointment_time": appointment_time,
            "doctor_name": doctor_name,
            "department": department,
            "journey_logged": True
        }), 200

    except sqlite3.IntegrityError:
        conn.rollback()
        return jsonify({
            "error": "The requested appointment slot is already booked"
        }), 409

    finally:
        conn.close()


# --------------------------------------------------
# 7. LEGACY UPDATE APPOINTMENT STATUS
# --------------------------------------------------

@appointments_bp.route(
    "/api/appointments/<int:appointment_id>/status",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_appointment_status(appointment_id):
    data = request.get_json(silent=True) or {}
    status = data.get("status")

    allowed_statuses = [
        "Booked",
        "Confirmed",
        "Cancelled",
        "Completed"
    ]

    if status not in allowed_statuses:
        return jsonify({
            "error": "Invalid appointment status",
            "allowed_statuses": allowed_statuses
        }), 400

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        cursor.execute("""
            SELECT patient_id, status
            FROM appointments
            WHERE id = ?
        """, (appointment_id,))

        appointment = cursor.fetchone()

        if appointment is None:
            conn.rollback()
            return jsonify({"error": "Appointment not found"}), 404

        old_status = appointment["status"]

        cursor.execute("""
            UPDATE appointments
            SET status = ?
            WHERE id = ?
        """, (status, appointment_id))

        if status != old_status:
            stage = "Completed" if status == "Completed" else "Appointment"
            journey_status = (
                "Cancelled" if status == "Cancelled"
                else "Completed" if status in ("Confirmed", "Completed")
                else "Pending"
            )
            record_journey_event(
                cursor,
                appointment["patient_id"],
                appointment_id,
                stage,
                journey_status,
                f"Appointment status changed from {old_status} to {status}."
            )

        conn.commit()

        log_action(
            "Appointment Status Updated",
            f"Appointment ID: {appointment_id}, "
            f"Status: {old_status} -> {status}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment status updated successfully",
            "status": status,
            "journey_logged": True
        }), 200

    except sqlite3.IntegrityError:
        conn.rollback()
        return jsonify({
            "error": "Cannot activate this appointment because the slot is already booked"
        }), 409

    finally:
        conn.close()


# ==================================================
# PATIENT DASHBOARD - AUTHENTICATED ROUTES
# ==================================================


# --------------------------------------------------
# 8. GET ONLY LOGGED-IN PATIENT'S APPOINTMENTS
# --------------------------------------------------

@appointments_bp.route(
    "/api/patient/appointments",
    methods=["GET"]
)
@roles_required("patient")
def get_patient_appointments():
    patient_id = get_patient_id()

    if not patient_id:
        return jsonify({
            "success": False,
            "error": "No patient record is linked to this account."
        }), 403

    conn = get_db_connection()

    try:
        appointments = conn.execute("""
            SELECT
                appointments.id,
                appointments.department,
                appointments.doctor_name,
                appointments.appointment_date,
                appointments.appointment_time,
                appointments.status,
                appointments.created_at,
                patients.name AS patient_name,
                (
                    SELECT q.status
                    FROM queue_entries q
                    WHERE q.appointment_id = appointments.id
                    ORDER BY q.id DESC
                    LIMIT 1
                ) AS queue_status,
                (
                    SELECT q.queue_number
                    FROM queue_entries q
                    WHERE q.appointment_id = appointments.id
                    ORDER BY q.id DESC
                    LIMIT 1
                ) AS queue_number
            FROM appointments
            JOIN patients
                ON appointments.patient_id = patients.id
            WHERE appointments.patient_id = ?
            ORDER BY
                appointments.appointment_date DESC,
                appointments.appointment_time DESC
        """, (patient_id,)).fetchall()

        return jsonify({
            "success": True,
            "appointments": [
                dict(appointment) for appointment in appointments
            ]
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 9. PATIENT BOOKS AN APPOINTMENT
# --------------------------------------------------

@appointments_bp.route(
    "/api/patient/appointments",
    methods=["POST"]
)
@roles_required("patient")
def patient_book_appointment():
    patient_id = get_patient_id()

    if not patient_id:
        return jsonify({
            "success": False,
            "error": "No patient record is linked to this account."
        }), 403

    data = request.get_json(silent=True) or {}

    department = data.get("department")
    doctor_name = data.get("doctor_name")
    appointment_date = data.get("appointment_date")
    appointment_time = normalize_time(
        data.get("appointment_time")
    )

    if not all([
        department,
        appointment_date,
        appointment_time
    ]):
        return jsonify({
            "success": False,
            "error": "Department, date and time are required."
        }), 400

    if department not in HOSPITAL_DATA:
        return jsonify({
            "success": False,
            "error": "Invalid department."
        }), 400

    if not doctor_name:
        doctor_name = HOSPITAL_DATA[department][0]

    if not validate_doctor(department, doctor_name):
        return jsonify({
            "success": False,
            "error": "Invalid doctor for this department."
        }), 400

    if not validate_appointment_date(appointment_date):
        return jsonify({
            "success": False,
            "error": "Invalid or past appointment date."
        }), 400

    if appointment_time not in TIME_SLOTS:
        return jsonify({
            "success": False,
            "error": "Invalid appointment time."
        }), 400

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        if not is_slot_available(
            cursor,
            doctor_name,
            appointment_date,
            appointment_time
        ):
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "This appointment slot is already booked."
            }), 409

        cursor.execute("""
            INSERT INTO appointments (
                patient_id,
                department,
                doctor_name,
                appointment_date,
                appointment_time
            )
            VALUES (?, ?, ?, ?, ?)
        """, (
            patient_id,
            department,
            doctor_name,
            appointment_date,
            appointment_time
        ))

        appointment_id = cursor.lastrowid
        record_journey_event(
            cursor,
            patient_id,
            appointment_id,
            "Appointment",
            "Completed",
            f"Appointment booked with {doctor_name} ({department}) on {appointment_date} at {appointment_time}."
        )
        conn.commit()

        log_action(
            "Patient Dashboard Appointment Booked",
            f"Appointment ID: {appointment_id}, Patient ID: {patient_id}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment booked successfully.",
            "appointment_id": appointment_id,
            "department": department,
            "doctor_name": doctor_name,
            "appointment_date": appointment_date,
            "appointment_time": appointment_time,
            "status": "Booked"
        }), 201

    except sqlite3.IntegrityError:
        conn.rollback()
        return jsonify({
            "success": False,
            "error": "This appointment slot is already booked."
        }), 409

    finally:
        conn.close()


# --------------------------------------------------
# 10. PATIENT RESCHEDULES OWN APPOINTMENT
# --------------------------------------------------

@appointments_bp.route(
    "/api/patient/appointments/<int:appointment_id>/reschedule",
    methods=["PUT"]
)
@roles_required("patient")
def patient_reschedule_appointment(appointment_id):
    patient_id = get_patient_id()

    if not patient_id:
        return jsonify({
            "success": False,
            "error": "No patient record is linked to this account."
        }), 403

    data = request.get_json(silent=True) or {}

    appointment_date = data.get("appointment_date")
    appointment_time = normalize_time(
        data.get("appointment_time")
    )

    if not appointment_date or not appointment_time:
        return jsonify({
            "success": False,
            "error": "New appointment date and time are required."
        }), 400

    if not validate_appointment_date(appointment_date):
        return jsonify({
            "success": False,
            "error": "Invalid or past appointment date."
        }), 400

    if appointment_time not in TIME_SLOTS:
        return jsonify({
            "success": False,
            "error": "Invalid appointment time."
        }), 400

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        cursor.execute("""
            SELECT *
            FROM appointments
            WHERE id = ?
            AND patient_id = ?
        """, (appointment_id, patient_id))

        appointment = cursor.fetchone()

        if appointment is None:
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "Appointment not found."
            }), 404

        if appointment["status"] not in ("Booked", "Confirmed"):
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "Only booked or confirmed appointments can be rescheduled."
            }), 400

        doctor_name = appointment["doctor_name"]
        department = appointment["department"]

        if not is_slot_available(
            cursor,
            doctor_name,
            appointment_date,
            appointment_time,
            exclude_id=appointment_id
        ):
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "The requested appointment slot is already booked."
            }), 409

        old_date = appointment["appointment_date"]
        old_time = appointment["appointment_time"]

        cursor.execute("""
            UPDATE appointments
            SET appointment_date = ?,
                appointment_time = ?
            WHERE id = ?
            AND patient_id = ?
        """, (
            appointment_date,
            appointment_time,
            appointment_id,
            patient_id
        ))

        record_journey_event(
            cursor,
            patient_id,
            appointment_id,
            "Appointment",
            "In Progress",
            f"Appointment rescheduled from {old_date} {old_time} to {appointment_date} {appointment_time}."
        )

        conn.commit()

        log_action(
            "Patient Dashboard Appointment Rescheduled",
            f"Appointment ID: {appointment_id}, "
            f"Patient ID: {patient_id}, "
            f"Old: {old_date} {old_time}, "
            f"New: {appointment_date} {appointment_time}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment rescheduled successfully.",
            "appointment_id": appointment_id,
            "department": department,
            "doctor_name": doctor_name,
            "appointment_date": appointment_date,
            "appointment_time": appointment_time
        }), 200

    except sqlite3.IntegrityError:
        conn.rollback()
        return jsonify({
            "success": False,
            "error": "The requested appointment slot is already booked."
        }), 409

    finally:
        conn.close()


# --------------------------------------------------
# 11. PATIENT CANCELS OWN APPOINTMENT
# --------------------------------------------------

@appointments_bp.route(
    "/api/patient/appointments/<int:appointment_id>/cancel",
    methods=["PUT"]
)
@roles_required("patient")
def patient_cancel_appointment(appointment_id):
    patient_id = get_patient_id()

    if not patient_id:
        return jsonify({
            "success": False,
            "error": "No patient record is linked to this account."
        }), 403

    conn = get_db_connection()

    try:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.cursor()

        cursor.execute("""
            SELECT status
            FROM appointments
            WHERE id = ?
            AND patient_id = ?
        """, (appointment_id, patient_id))

        appointment = cursor.fetchone()

        if appointment is None:
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "Appointment not found."
            }), 404

        if appointment["status"] not in ("Booked", "Confirmed"):
            conn.rollback()
            return jsonify({
                "success": False,
                "error": "This appointment cannot be cancelled."
            }), 400

        cursor.execute("""
            UPDATE appointments
            SET status = 'Cancelled'
            WHERE id = ?
            AND patient_id = ?
        """, (appointment_id, patient_id))

        record_journey_event(
            cursor,
            patient_id,
            appointment_id,
            "Appointment",
            "Cancelled",
            "Appointment cancelled by patient."
        )

        conn.commit()

        log_action(
            "Patient Dashboard Appointment Cancelled",
            f"Appointment ID: {appointment_id}, Patient ID: {patient_id}"
        )

        return jsonify({
            "success": True,
            "message": "Appointment cancelled successfully.",
            "appointment_id": appointment_id,
            "status": "Cancelled"
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 12. PATIENT CARE JOURNEY (AUTHENTICATED, ISOLATED)
# --------------------------------------------------

@appointments_bp.route("/api/patient/journey", methods=["GET"])
@roles_required("patient")
def get_patient_own_journey():
    patient_id = get_patient_id()

    if not patient_id:
        return jsonify({
            "success": False,
            "error": "No patient record is linked to this account."
        }), 403

    conn = get_db_connection()

    try:
        journey_rows = conn.execute("""
            SELECT id, patient_id, appointment_id, stage, status, notes, created_at
            FROM patient_journey
            WHERE patient_id = ?
            ORDER BY created_at DESC, id DESC
        """, (patient_id,)).fetchall()

        queue_rows = conn.execute("""
            SELECT id, appointment_id, department, queue_number, queue_date, status, updated_at
            FROM queue_entries
            WHERE patient_id = ?
            ORDER BY queue_date DESC, id DESC
        """, (patient_id,)).fetchall()

        return jsonify({
            "success": True,
            "patient_id": patient_id,
            "journey_entries": [dict(row) for row in journey_rows],
            "queue_entries": [dict(row) for row in queue_rows]
        }), 200

    finally:
        conn.close()
