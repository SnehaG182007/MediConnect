
from flask import Blueprint, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection

audit_bp = Blueprint("audit", __name__)


# Get all audit logs
@audit_bp.route("/api/audit-logs", methods=["GET"])
@internal_or_roles_required("supervisor")
def get_audit_logs():
    connection = get_db_connection()

    try:
        logs = connection.execute(
            """
            SELECT id, action, details, created_at
            FROM audit_logs
            ORDER BY id DESC
            """
        ).fetchall()

        return jsonify([
            dict(log) for log in logs
        ])

    finally:
        connection.close()
