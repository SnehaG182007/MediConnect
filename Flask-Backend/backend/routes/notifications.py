
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

notifications_bp = Blueprint("notifications", __name__)


# --------------------------------------------------
# INITIALIZE NOTIFICATION AND HANDOFF TABLES
# --------------------------------------------------

def initialize_notification_tables():

    connection = get_db_connection()

    try:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS staff_notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER,
                escalation_id INTEGER,
                message TEXT NOT NULL,
                priority TEXT DEFAULT 'Normal',
                status TEXT DEFAULT 'Unread',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id),
                FOREIGN KEY (escalation_id) REFERENCES escalations(id)
            )
        """)

        existing_columns = {
            row["name"]
            for row in connection.execute(
                "PRAGMA table_info(escalations)"
            ).fetchall()
        }

        if "handoff_summary" not in existing_columns:
            connection.execute(
                "ALTER TABLE escalations ADD COLUMN handoff_summary TEXT"
            )

        if "collected_information" not in existing_columns:
            connection.execute(
                "ALTER TABLE escalations ADD COLUMN collected_information TEXT"
            )

        if "urgency_level" not in existing_columns:
            connection.execute(
                "ALTER TABLE escalations ADD COLUMN urgency_level TEXT"
            )

        connection.commit()

    finally:
        connection.close()


initialize_notification_tables()


# --------------------------------------------------
# CREATE STAFF NOTIFICATION
# --------------------------------------------------

@notifications_bp.route("/api/notifications", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def create_notification():

    data = request.get_json(silent=True) or {}

    message = data.get("message")
    patient_id = data.get("patient_id")
    escalation_id = data.get("escalation_id")
    priority = data.get("priority", "Normal")

    if not message:
        return jsonify({"error": "message is required"}), 400

    if priority not in ["Normal", "High", "Urgent"]:
        return jsonify({"error": "Invalid priority"}), 400

    connection = get_db_connection()

    try:
        if patient_id:
            patient = connection.execute(
                "SELECT id FROM patients WHERE id = ?",
                (patient_id,)
            ).fetchone()

            if not patient:
                return jsonify({"error": "Patient not found"}), 404

        if escalation_id:
            escalation = connection.execute(
                "SELECT id, patient_id FROM escalations WHERE id = ?",
                (escalation_id,)
            ).fetchone()

            if not escalation:
                return jsonify({"error": "Escalation not found"}), 404

            if patient_id and escalation["patient_id"] != patient_id:
                return jsonify({
                    "error": "Escalation does not belong to this patient"
                }), 400

            if not patient_id:
                patient_id = escalation["patient_id"]

        cursor = connection.execute(
            """
            INSERT INTO staff_notifications
            (patient_id, escalation_id, message, priority)
            VALUES (?, ?, ?, ?)
            """,
            (patient_id, escalation_id, message, priority)
        )

        notification_id = cursor.lastrowid
        connection.commit()

        log_action(
            "Staff Notification Created",
            f"Notification {notification_id}: {message}"
        )

        return jsonify({
            "message": "Staff notification created successfully",
            "notification_id": notification_id,
            "priority": priority,
            "status": "Unread"
        }), 201

    except Exception as error:
        connection.rollback()
        return jsonify({"error": str(error)}), 500

    finally:
        connection.close()


# --------------------------------------------------
# GET STAFF NOTIFICATIONS
# --------------------------------------------------

@notifications_bp.route("/api/notifications", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_notifications():

    connection = get_db_connection()

    try:
        rows = connection.execute("""
            SELECT
                n.*,
                p.name AS patient_name
            FROM staff_notifications n
            LEFT JOIN patients p ON n.patient_id = p.id
            ORDER BY
                CASE n.priority
                    WHEN 'Urgent' THEN 1
                    WHEN 'High' THEN 2
                    ELSE 3
                END,
                n.created_at DESC
        """).fetchall()

        return jsonify({
            "total": len(rows),
            "notifications": [dict(row) for row in rows]
        }), 200

    finally:
        connection.close()


# --------------------------------------------------
# UPDATE NOTIFICATION STATUS
# --------------------------------------------------

@notifications_bp.route(
    "/api/notifications/<int:notification_id>",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_notification(notification_id):

    data = request.get_json(silent=True) or {}
    status = data.get("status")

    allowed = ["Unread", "Read", "Resolved"]

    if status not in allowed:
        return jsonify({
            "error": "Invalid status",
            "allowed_statuses": allowed
        }), 400

    connection = get_db_connection()

    try:
        record = connection.execute(
            "SELECT id FROM staff_notifications WHERE id = ?",
            (notification_id,)
        ).fetchone()

        if not record:
            return jsonify({"error": "Notification not found"}), 404

        connection.execute(
            """
            UPDATE staff_notifications
            SET status = ?
            WHERE id = ?
            """,
            (status, notification_id)
        )

        connection.commit()

        log_action(
            "Notification Status Updated",
            f"Notification {notification_id} changed to {status}"
        )

        return jsonify({
            "message": "Notification updated successfully",
            "notification_id": notification_id,
            "status": status
        }), 200

    finally:
        connection.close()


# --------------------------------------------------
# CREATE HUMAN HANDOFF SUMMARY
# --------------------------------------------------

@notifications_bp.route(
    "/api/escalations/<int:escalation_id>/handoff-summary",
    methods=["POST"]
)
@internal_or_roles_required("supervisor", "staff")
def create_handoff_summary(escalation_id):

    data = request.get_json(silent=True) or {}

    summary = data.get("handoff_summary")
    collected_information = data.get("collected_information", {})
    urgency_level = data.get("urgency_level")

    if not summary or not urgency_level:
        return jsonify({
            "error": "handoff_summary and urgency_level are required"
        }), 400

    if urgency_level not in ["Normal", "High", "Urgent"]:
        return jsonify({"error": "Invalid urgency level"}), 400

    if not isinstance(collected_information, dict):
        return jsonify({
            "error": "collected_information must be a JSON object"
        }), 400

    connection = get_db_connection()

    try:
        escalation = connection.execute(
            """
            SELECT patient_id, reason
            FROM escalations
            WHERE id = ?
            """,
            (escalation_id,)
        ).fetchone()

        if not escalation:
            return jsonify({"error": "Escalation not found"}), 404

        import json

        information_json = json.dumps(collected_information)

        connection.execute(
            """
            UPDATE escalations
            SET handoff_summary = ?,
                collected_information = ?,
                urgency_level = ?
            WHERE id = ?
            """,
            (
                summary,
                information_json,
                urgency_level,
                escalation_id
            )
        )

        connection.execute(
            """
            INSERT INTO staff_notifications
            (patient_id, escalation_id, message, priority)
            VALUES (?, ?, ?, ?)
            """,
            (
                escalation["patient_id"],
                escalation_id,
                "Human handoff required: " + summary,
                urgency_level
            )
        )

        connection.commit()

        log_action(
            "Human Handoff Summary Created",
            f"Handoff summary created for escalation {escalation_id}"
        )

        return jsonify({
            "message": "Human handoff summary saved and staff notification created",
            "escalation_id": escalation_id,
            "urgency_level": urgency_level,
            "handoff_summary": summary,
            "collected_information": collected_information
        }), 201

    except Exception as error:
        connection.rollback()
        return jsonify({"error": str(error)}), 500

    finally:
        connection.close()


# --------------------------------------------------
# GET HUMAN HANDOFF SUMMARY
# --------------------------------------------------

@notifications_bp.route(
    "/api/escalations/<int:escalation_id>/handoff-summary",
    methods=["GET"]
)
@internal_or_roles_required("supervisor", "staff")
def get_handoff_summary(escalation_id):

    import json

    connection = get_db_connection()

    try:
        record = connection.execute(
            """
            SELECT
                id,
                patient_id,
                reason,
                priority,
                handoff_summary,
                collected_information,
                urgency_level,
                handoff_status
            FROM escalations
            WHERE id = ?
            """,
            (escalation_id,)
        ).fetchone()

        if not record:
            return jsonify({"error": "Escalation not found"}), 404

        result = dict(record)

        try:
            result["collected_information"] = (
                json.loads(result["collected_information"])
                if result["collected_information"]
                else {}
            )
        except (ValueError, TypeError):
            result["collected_information"] = {}

        return jsonify(result), 200

    finally:
        connection.close()
