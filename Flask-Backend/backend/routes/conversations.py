
from flask import Blueprint, jsonify, request
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action

conversations_bp = Blueprint("conversations", __name__)

ALLOWED_STATUSES = ["Active", "Completed", "Escalated"]


# --------------------------------------------------
# 1. CREATE CONVERSATION SESSION
# --------------------------------------------------

@conversations_bp.route("/api/conversations", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def create_conversation():

    data = request.get_json(silent=True) or {}

    session_id = data.get("session_id")
    patient_id = data.get("patient_id")

    if not session_id or not str(session_id).strip():
        return jsonify({"error": "Session ID is required"}), 400

    conn = get_db_connection()

    try:

        if patient_id is not None:
            patient = conn.execute(
                "SELECT id FROM patients WHERE id = ?",
                (patient_id,)
            ).fetchone()

            if patient is None:
                return jsonify({"error": "Patient not found"}), 404

        conn.execute("""
            INSERT INTO conversation_sessions
            (session_id, patient_id)
            VALUES (?, ?)
        """, (session_id, patient_id))

        conn.commit()

        log_action(
            "Conversation Started",
            f"Session ID: {session_id}"
        )

        return jsonify({
            "message": "Conversation session created successfully",
            "session_id": session_id
        }), 201

    except Exception as error:

        if "UNIQUE constraint failed" in str(error):
            return jsonify({
                "error": "Session ID already exists"
            }), 409

        return jsonify({
            "error": "Unable to create conversation session"
        }), 500

    finally:
        conn.close()


# --------------------------------------------------
# 2. GET ALL CONVERSATIONS
# --------------------------------------------------

@conversations_bp.route("/api/conversations", methods=["GET"])
@internal_or_roles_required("supervisor", "staff")
def get_conversations():

    conn = get_db_connection()

    try:

        conversations = conn.execute("""
            SELECT
                cs.*,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM conversation_sessions cs
            LEFT JOIN patients p
            ON cs.patient_id = p.id
            ORDER BY cs.started_at DESC
        """).fetchall()

        return jsonify([
            dict(row) for row in conversations
        ]), 200

    finally:
        conn.close()


# --------------------------------------------------
# 3. UPDATE CONVERSATION STATUS
# --------------------------------------------------

@conversations_bp.route(
    "/api/conversations/<int:conversation_id>/status",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def update_conversation_status(conversation_id):

    data = request.get_json(silent=True) or {}
    status = data.get("status")

    if status not in ALLOWED_STATUSES:
        return jsonify({
            "error": "Invalid status",
            "allowed_statuses": ALLOWED_STATUSES
        }), 400

    conn = get_db_connection()

    try:

        conversation = conn.execute("""
            SELECT session_id, status
            FROM conversation_sessions
            WHERE id = ?
        """, (conversation_id,)).fetchone()

        if conversation is None:
            return jsonify({
                "error": "Conversation not found"
            }), 404

        conn.execute("""
            UPDATE conversation_sessions
            SET status = ?
            WHERE id = ?
        """, (status, conversation_id))

        conn.commit()

        log_action(
            "Conversation Status Updated",
            f"Session ID: {conversation['session_id']}, "
            f"Status: {conversation['status']} -> {status}"
        )

        return jsonify({
            "message": "Conversation status updated successfully",
            "session_id": conversation["session_id"],
            "status": status
        }), 200

    finally:
        conn.close()


# --------------------------------------------------
# 4. END CONVERSATION AND SAVE SUMMARY
# --------------------------------------------------

@conversations_bp.route(
    "/api/conversations/<int:conversation_id>/end",
    methods=["PUT"]
)
@internal_or_roles_required("supervisor", "staff")
def end_conversation(conversation_id):

    data = request.get_json(silent=True) or {}
    summary = data.get("summary", "")

    conn = get_db_connection()

    try:

        conversation = conn.execute("""
            SELECT session_id, status
            FROM conversation_sessions
            WHERE id = ?
        """, (conversation_id,)).fetchone()

        if conversation is None:
            return jsonify({
                "error": "Conversation not found"
            }), 404

        if conversation["status"] == "Completed":
            return jsonify({
                "error": "Conversation is already completed"
            }), 400

        conn.execute("""
            UPDATE conversation_sessions
            SET status = 'Completed',
                summary = ?,
                ended_at = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (summary, conversation_id))

        conn.commit()

        log_action(
            "Conversation Ended",
            f"Session ID: {conversation['session_id']}"
        )

        return jsonify({
            "message": "Conversation ended successfully",
            "session_id": conversation["session_id"],
            "status": "Completed",
            "summary": summary
        }), 200

    finally:
        conn.close()
