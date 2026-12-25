
from flask import Blueprint, jsonify, request
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action


escalation_bp = Blueprint("escalation", __name__)


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

ALLOWED_PRIORITIES = ["Normal", "High", "Urgent"]

ALLOWED_STATUSES = [
    "Pending",
    "Assigned",
    "In Progress",
    "Resolved"
]

ALLOWED_HANDOFF_STATUSES = [
    "Not Required",
    "Requested",
    "Accepted",
    "Completed"
]


# --------------------------------------------------
# HELPER FUNCTIONS
# --------------------------------------------------

def validate_text(value, field_name, max_length=1000):

    if not isinstance(value, str) or not value.strip():
        return f"{field_name} is required"

    if len(value.strip()) > max_length:
        return f"{field_name} must not exceed {max_length} characters"

    return None


def validate_patient(cursor, patient_id):

    cursor.execute(
        "SELECT id FROM patients WHERE id = ?",
        (patient_id,)
    )

    return cursor.fetchone() is not None


def get_escalation(cursor, escalation_id):

    cursor.execute("""
        SELECT
            e.*,
            p.name AS patient_name,
            p.phone AS patient_phone
        FROM escalations e
        LEFT JOIN patients p
            ON e.patient_id = p.id
        WHERE e.id = ?
    """, (escalation_id,))

    result = cursor.fetchone()

    return dict(result) if result else None


# --------------------------------------------------
# 1. CREATE ESCALATION
# --------------------------------------------------

@escalation_bp.route("/api/escalations", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def create_escalation():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    reason = data.get("reason")
    priority = data.get("priority", "Normal")

    if not patient_id:
        return jsonify({
            "error": "Patient ID is required"
        }), 400

    error = validate_text(reason, "Escalation reason")

    if error:
        return jsonify({"error": error}), 400

    if priority not in ALLOWED_PRIORITIES:
        return jsonify({
            "error": "Invalid priority",
            "allowed_priorities": ALLOWED_PRIORITIES
        }), 400

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        if not validate_patient(cursor, patient_id):
            return jsonify({
                "error": "Patient not found"
            }), 404

        cursor.execute("""
            INSERT INTO escalations
            (patient_id, reason, priority, status, handoff_status)
            VALUES (?, ?, ?, 'Pending', 'Not Required')
        """, (
            patient_id,
            reason.strip(),
            priority
        ))

        escalation_id = cursor.lastrowid
        conn.commit()

        log_action(
            "Escalation Created",
            f"Escalation ID: {escalation_id}, "
            f"Patient ID: {patient_id}, "
            f"Priority: {priority}"
        )

        return jsonify({
            "message": "Escalation created successfully",
            "escalation_id": escalation_id,
            "priority": priority,
            "status": "Pending",
            "handoff_status": "Not Required"
        }), 201

    finally:
        conn.close()


# --------------------------------------------------
# 2. CREATE ESCALATION FROM AI DETECTION
# --------------------------------------------------

@escalation_bp.route(
    "/api/escalations/ai-detected",
    methods=["POST"]
)
@internal_or_roles_required("supervisor", "staff")
def ai_detected_escalation():

    data = request.get_json(silent=True) or {}

    patient_id = data.get("patient_id")
    reason = data.get("reason")
    priority = data.get("priority", "High")
    session_id = data.get("session_id")
    detected_by = data.get("detected_by", "AI Receptionist")

    if not patient_id:
        return jsonify({
            "error": "Patient ID is required"
        }), 400

    error = validate_text(reason, "Detection reason")

    if error:
        return jsonify({"error": error}), 400

    if priority not in ["High", "Urgent"]:
        return jsonify({
            "error": "AI-detected escalations must use High or Urgent priority"
        }), 400

    if not isinstance(detected_by, str) or not detected_by.strip():
        return jsonify({
            "error": "Detected by field is invalid"
        }), 400

    if len(detected_by) > 150:
        return jsonify({
            "error": "Detected by must not exceed 150 characters"
        }), 400

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        if not validate_patient(cursor, patient_id):
            return jsonify({
                "error": "Patient not found"
            }), 404

        if session_id:

            cursor.execute("""
                SELECT id
                FROM conversation_sessions
                WHERE session_id = ?
            """, (session_id,))

            if cursor.fetchone() is None:
                return jsonify({
                    "error": "Conversation session not found"
                }), 404

        full_reason = (
            f"{reason.strip()} | "
            f"Detected by: {detected_by.strip()}"
        )

        cursor.execute("""
            INSERT INTO escalations
            (
                patient_id,
                reason,
                priority,
                status,
                handoff_status
            )
            VALUES (?, ?, ?, 'Pending', 'Requested')
        """, (
            patient_id,
            full_reason,
            priority
        ))

        escalation_id = cursor.lastrowid
        conn.commit()

        log_action(
            "AI Escalation Detected",
            f"Escalation ID: {escalation_id}, "
            f"Patient ID: {patient_id}, "
            f"Priority: {priority}, "
            f"Session ID: {session_id}"
        )

        return jsonify({
            "message": "AI escalation created successfully",
            "escalation_id": escalation_id,
            "patient_id": patient_id,
            "priority": priority,
            "status": "Pending",
            "handoff_status": "Requested",
            "requires_human_attention": True
        }), 201

    finally:
        conn.close()


# --------------------------------------------------
# 3. GET ALL ESCALATIONS
# --------------------------------------------------

@escalation_bp.route("/api/escalations", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_escalations():

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        cursor.execute("""
            SELECT
                e.*,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM escalations e
            LEFT JOIN patients p
                ON e.patient_id = p.id
            ORDER BY
                CASE e.priority
                    WHEN 'Urgent' THEN 1
                    WHEN 'High' THEN 2
                    ELSE 3
                END,
                e.created_at DESC
        """)

        escalations = [
            dict(row) for row in cursor.fetchall()
        ]

        return jsonify(escalations), 200

    finally:
        conn.close()


# --------------------------------------------------
# 4. GET ONE ESCALATION
# --------------------------------------------------

@escalation_bp.route(
    "/api/escalations/<int:escalation_id>",
    methods=["GET"]
)
@internal_or_roles_required("supervisor", "staff")
def get_single_escalation(escalation_id):

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        escalation = get_escalation(cursor, escalation_id)

        if escalation is None:
            return jsonify({
                "error": "Escalation not found"
            }), 404

        return jsonify(escalation), 200

    finally:
        conn.close()


# --------------------------------------------------
# 5. ASSIGN STAFF TO ESCALATION
# --------------------------------------------------

@escalation_bp.route(
    "/api/escalations/<int:escalation_id>/assign",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def assign_staff(escalation_id):

    data = request.get_json(silent=True) or {}

    staff_name = data.get("staff_name")
    staff_id = data.get("staff_id")

    error = validate_text(
        staff_name,
        "Staff name",
        150
    )

    if error:
        return jsonify({"error": error}), 400

    if staff_id is not None:
        if not isinstance(staff_id, (str, int)):
            return jsonify({
                "error": "Invalid staff ID"
            }), 400

        staff_id = str(staff_id).strip()

        if not staff_id or len(staff_id) > 100:
            return jsonify({
                "error": "Staff ID must contain 1 to 100 characters"
            }), 400

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        escalation = get_escalation(cursor, escalation_id)

        if escalation is None:
            return jsonify({
                "error": "Escalation not found"
            }), 404

        if escalation["status"] == "Resolved":
            return jsonify({
                "error": "Cannot assign staff to a resolved escalation"
            }), 400

        cursor.execute("""
            UPDATE escalations
            SET assigned_staff_name = ?,
                assigned_staff_id = ?,
                assigned_at = CURRENT_TIMESTAMP,
                status = 'Assigned',
                handoff_status = 'Requested',
                handoff_updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (
            staff_name.strip(),
            staff_id,
            escalation_id
        ))

        conn.commit()

        log_action(
            "Staff Assigned",
            f"Escalation ID: {escalation_id}, "
            f"Staff: {staff_name.strip()}, "
            f"Staff ID: {staff_id}"
        )

        return jsonify({
            "message": "Staff assigned successfully",
            "escalation_id": escalation_id,
            "staff_name": staff_name.strip(),
            "staff_id": staff_id,
            "status": "Assigned",
            "handoff_status": "Requested"
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 6. UPDATE HUMAN HANDOFF STATUS
# --------------------------------------------------

@escalation_bp.route(
    "/api/escalations/<int:escalation_id>/handoff",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_handoff(escalation_id):

    data = request.get_json(silent=True) or {}

    handoff_status = data.get("handoff_status")

    if handoff_status not in ALLOWED_HANDOFF_STATUSES:
        return jsonify({
            "error": "Invalid handoff status",
            "allowed_statuses": ALLOWED_HANDOFF_STATUSES
        }), 400

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        escalation = get_escalation(cursor, escalation_id)

        if escalation is None:
            return jsonify({
                "error": "Escalation not found"
            }), 404

        if (
            handoff_status in ["Accepted", "Completed"]
            and not escalation["assigned_staff_name"]
        ):
            return jsonify({
                "error": "Assign a staff member before accepting or completing handoff"
            }), 400

        if escalation["status"] == "Resolved" and handoff_status != "Completed":
            return jsonify({
                "error": "A resolved escalation cannot return to an active handoff"
            }), 400

        old_handoff_status = escalation["handoff_status"]

        cursor.execute("""
            UPDATE escalations
            SET handoff_status = ?,
                handoff_updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (
            handoff_status,
            escalation_id
        ))

        conn.commit()

        log_action(
            "Handoff Status Updated",
            f"Escalation ID: {escalation_id}, "
            f"Handoff: {old_handoff_status} -> {handoff_status}"
        )

        return jsonify({
            "message": "Handoff status updated successfully",
            "escalation_id": escalation_id,
            "old_handoff_status": old_handoff_status,
            "handoff_status": handoff_status
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 7. UPDATE ESCALATION STATUS
# --------------------------------------------------

@escalation_bp.route(
    "/api/escalations/<int:escalation_id>/status",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_escalation_status(escalation_id):

    data = request.get_json(silent=True) or {}
    status = data.get("status")

    if status not in ALLOWED_STATUSES:
        return jsonify({
            "error": "Invalid escalation status",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    conn = get_db_connection()
    cursor = conn.cursor()

    try:

        escalation = get_escalation(cursor, escalation_id)

        if escalation is None:
            return jsonify({
                "error": "Escalation not found"
            }), 404

        if status == "Assigned" and not escalation["assigned_staff_name"]:
            return jsonify({
                "error": "Assign a staff member before setting status to Assigned"
            }), 400

        old_status = escalation["status"]

        cursor.execute("""
            UPDATE escalations
            SET status = ?
            WHERE id = ?
        """, (
            status,
            escalation_id
        ))

        conn.commit()

        log_action(
            "Escalation Status Updated",
            f"Escalation ID: {escalation_id}, "
            f"Status: {old_status} -> {status}"
        )

        return jsonify({
            "message": "Escalation status updated successfully",
            "escalation_id": escalation_id,
            "old_status": old_status,
            "status": status
        }), 200

    finally:
        conn.close()
