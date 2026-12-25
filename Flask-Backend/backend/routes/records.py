
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

records_bp = Blueprint("records", __name__)


# --------------------------------------------------
# CREATE BILLING AND MEDICAL REPORT TABLES
# --------------------------------------------------

def initialize_records_tables():

    connection = get_db_connection()

    try:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS billing_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                appointment_id INTEGER,
                amount REAL DEFAULT 0,
                payment_status TEXT DEFAULT 'Pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id),
                FOREIGN KEY (appointment_id) REFERENCES appointments(id)
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS medical_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                appointment_id INTEGER,
                report_name TEXT NOT NULL,
                report_status TEXT DEFAULT 'Pending',
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id),
                FOREIGN KEY (appointment_id) REFERENCES appointments(id)
            )
        """)

        connection.commit()

    finally:
        connection.close()


initialize_records_tables()


# --------------------------------------------------
# BILLING APIs
# --------------------------------------------------

@records_bp.route("/api/billing", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def create_billing():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    amount = data.get("amount", 0)
    appointment_id = data.get("appointment_id")

    if not patient_id:
        return jsonify({"error": "patient_id is required"}), 400

    try:
        amount = float(amount)

        if amount < 0:
            return jsonify({"error": "Amount cannot be negative"}), 400

    except (ValueError, TypeError):
        return jsonify({"error": "Invalid amount"}), 400

    connection = get_db_connection()

    try:
        patient = connection.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        ).fetchone()

        if not patient:
            return jsonify({"error": "Patient not found"}), 404

        if appointment_id:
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
            INSERT INTO billing_records
            (patient_id, appointment_id, amount, payment_status)
            VALUES (?, ?, ?, 'Pending')
            """,
            (patient_id, appointment_id, amount)
        )

        billing_id = cursor.lastrowid
        connection.commit()

        log_action(
            "Billing Record Created",
            f"Billing record {billing_id} created for patient {patient_id}"
        )

        return jsonify({
            "message": "Billing record created successfully",
            "billing_id": billing_id,
            "patient_id": patient_id,
            "amount": amount,
            "payment_status": "Pending"
        }), 201

    except Exception as error:
        connection.rollback()
        return jsonify({"error": str(error)}), 500

    finally:
        connection.close()


@records_bp.route("/api/billing", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_billing():

    connection = get_db_connection()

    try:
        rows = connection.execute("""
            SELECT b.*, p.name AS patient_name
            FROM billing_records b
            JOIN patients p ON b.patient_id = p.id
            ORDER BY b.created_at DESC
        """).fetchall()

        return jsonify({
            "total": len(rows),
            "billing_records": [dict(row) for row in rows]
        }), 200

    finally:
        connection.close()


@records_bp.route("/api/billing/<int:billing_id>", methods=["PUT"])
@internal_or_roles_required("supervisor", "staff")
def update_billing(billing_id):

    data = request.get_json(silent=True) or {}
    status = data.get("payment_status")

    allowed = ["Pending", "Paid", "Failed", "Refunded"]

    if status not in allowed:
        return jsonify({
            "error": "Invalid payment status",
            "allowed_statuses": allowed
        }), 400

    connection = get_db_connection()

    try:
        record = connection.execute(
            "SELECT id FROM billing_records WHERE id = ?",
            (billing_id,)
        ).fetchone()

        if not record:
            return jsonify({"error": "Billing record not found"}), 404

        connection.execute(
            """
            UPDATE billing_records
            SET payment_status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (status, billing_id)
        )

        connection.commit()

        log_action(
            "Billing Status Updated",
            f"Billing record {billing_id} updated to {status}"
        )

        return jsonify({
            "message": "Billing status updated successfully",
            "billing_id": billing_id,
            "payment_status": status
        }), 200

    finally:
        connection.close()


# --------------------------------------------------
# MEDICAL REPORT APIs
# --------------------------------------------------

@records_bp.route("/api/reports", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def create_report():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    report_name = data.get("report_name")
    appointment_id = data.get("appointment_id")
    notes = data.get("notes")

    if not patient_id or not report_name:
        return jsonify({
            "error": "patient_id and report_name are required"
        }), 400

    connection = get_db_connection()

    try:
        patient = connection.execute(
            "SELECT id FROM patients WHERE id = ?",
            (patient_id,)
        ).fetchone()

        if not patient:
            return jsonify({"error": "Patient not found"}), 404

        if appointment_id:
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
            INSERT INTO medical_reports
            (patient_id, appointment_id, report_name, notes)
            VALUES (?, ?, ?, ?)
            """,
            (patient_id, appointment_id, report_name, notes)
        )

        report_id = cursor.lastrowid
        connection.commit()

        log_action(
            "Medical Report Created",
            f"Report {report_id} created for patient {patient_id}"
        )

        return jsonify({
            "message": "Medical report record created successfully",
            "report_id": report_id,
            "patient_id": patient_id,
            "report_name": report_name,
            "report_status": "Pending"
        }), 201

    except Exception as error:
        connection.rollback()
        return jsonify({"error": str(error)}), 500

    finally:
        connection.close()


@records_bp.route("/api/reports", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_reports():

    connection = get_db_connection()

    try:
        rows = connection.execute("""
            SELECT r.*, p.name AS patient_name
            FROM medical_reports r
            JOIN patients p ON r.patient_id = p.id
            ORDER BY r.created_at DESC
        """).fetchall()

        return jsonify({
            "total": len(rows),
            "reports": [dict(row) for row in rows]
        }), 200

    finally:
        connection.close()


@records_bp.route("/api/reports/<int:report_id>", methods=["PUT"])
@internal_or_roles_required("supervisor", "staff")
def update_report(report_id):

    data = request.get_json(silent=True) or {}
    status = data.get("report_status")

    allowed = ["Pending", "Processing", "Ready", "Delivered"]

    if status not in allowed:
        return jsonify({
            "error": "Invalid report status",
            "allowed_statuses": allowed
        }), 400

    connection = get_db_connection()

    try:
        record = connection.execute(
            "SELECT id FROM medical_reports WHERE id = ?",
            (report_id,)
        ).fetchone()

        if not record:
            return jsonify({"error": "Report not found"}), 404

        connection.execute(
            """
            UPDATE medical_reports
            SET report_status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (status, report_id)
        )

        connection.commit()

        log_action(
            "Medical Report Status Updated",
            f"Report {report_id} updated to {status}"
        )

        return jsonify({
            "message": "Report status updated successfully",
            "report_id": report_id,
            "report_status": status
        }), 200

    finally:
        connection.close()
