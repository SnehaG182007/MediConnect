
from flask import Blueprint, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection

supervisor_bp = Blueprint("supervisor", __name__)


# Supervisor dashboard API
@supervisor_bp.route("/api/supervisor/dashboard", methods=["GET"])
@internal_or_roles_required("supervisor")
def supervisor_dashboard():

    conn = get_db_connection()
    cursor = conn.cursor()

    try:
        # Patient count
        cursor.execute("SELECT COUNT(*) FROM patients")
        total_patients = cursor.fetchone()[0]

        # Appointment count
        cursor.execute("SELECT COUNT(*) FROM appointments")
        total_appointments = cursor.fetchone()[0]

        # Pending escalations
        cursor.execute("""
            SELECT COUNT(*) FROM escalations
            WHERE status = 'Pending'
        """)
        pending_escalations = cursor.fetchone()[0]

        # Urgent unresolved escalations
        cursor.execute("""
            SELECT COUNT(*) FROM escalations
            WHERE priority = 'Urgent'
            AND status != 'Resolved'
        """)
        urgent_escalations = cursor.fetchone()[0]

        # Total conversations
        cursor.execute("""
            SELECT COUNT(*) FROM conversation_sessions
        """)
        total_conversations = cursor.fetchone()[0]

        # Active conversations
        cursor.execute("""
            SELECT COUNT(*) FROM conversation_sessions
            WHERE status = 'Active'
        """)
        active_conversations = cursor.fetchone()[0]

        # Completed conversations
        cursor.execute("""
            SELECT COUNT(*) FROM conversation_sessions
            WHERE status = 'Completed'
        """)
        completed_conversations = cursor.fetchone()[0]

        # Escalated conversations
        cursor.execute("""
            SELECT COUNT(*) FROM conversation_sessions
            WHERE status = 'Escalated'
        """)
        escalated_conversations = cursor.fetchone()[0]

        # Recent activities
        cursor.execute("""
            SELECT * FROM audit_logs
            ORDER BY created_at DESC
            LIMIT 10
        """)
        recent_activities = [
            dict(row) for row in cursor.fetchall()
        ]

        return jsonify({
            "total_patients": total_patients,
            "total_appointments": total_appointments,
            "pending_escalations": pending_escalations,
            "urgent_escalations": urgent_escalations,
            "total_conversations": total_conversations,
            "active_conversations": active_conversations,
            "completed_conversations": completed_conversations,
            "escalated_conversations": escalated_conversations,
            "recent_activities": recent_activities
        }), 200

    finally:
        conn.close()
