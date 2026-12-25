
from flask import Blueprint, jsonify, request
from werkzeug.security import generate_password_hash
from auth_utils import roles_required
from database import get_db_connection

staff_management_bp = Blueprint("staff_management", __name__)


# List all staff accounts
@staff_management_bp.route("/api/supervisor/staff", methods=["GET"])
@roles_required("supervisor")
def list_staff():
    connection = get_db_connection()
    try:
        rows = connection.execute("""
            SELECT id, username, display_name, department,
                   doctor_name, active, created_at
            FROM users
            WHERE role = 'staff'
            ORDER BY id DESC
        """).fetchall()

        return jsonify({
            "success": True,
            "staff": [dict(row) for row in rows]
        })
    finally:
        connection.close()


# Create a staff account
@staff_management_bp.route("/api/supervisor/staff", methods=["POST"])
@roles_required("supervisor")
def create_staff():
    data = request.get_json(silent=True) or {}

    username = str(data.get("username", "")).strip()
    password = data.get("password", "")
    display_name = str(data.get("display_name", "")).strip()
    department = str(data.get("department", "")).strip()
    doctor_name = str(data.get("doctor_name", "")).strip() or None

    if not 3 <= len(username) <= 40:
        return jsonify({
            "success": False,
            "error": "Username must contain 3 to 40 characters."
        }), 400

    if not isinstance(password, str) or len(password) < 12:
        return jsonify({
            "success": False,
            "error": "Password must contain at least 12 characters."
        }), 400

    if not display_name or not department:
        return jsonify({
            "success": False,
            "error": "Staff name and department are required."
        }), 400

    connection = get_db_connection()
    try:
        password_hash = generate_password_hash(password)

        cursor = connection.execute("""
            INSERT INTO users (
                username, password_hash, role,
                display_name, department, doctor_name, active
            )
            VALUES (?, ?, 'staff', ?, ?, ?, 1)
        """, (
            username, password_hash, display_name,
            department, doctor_name
        ))

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Staff account created successfully.",
            "staff_id": cursor.lastrowid
        }), 201

    except Exception as error:
        connection.rollback()

        if "UNIQUE constraint failed" in str(error):
            return jsonify({
                "success": False,
                "error": "Username already exists."
            }), 409

        print("Staff creation error:", str(error))
        return jsonify({
            "success": False,
            "error": "Unable to create staff account."
        }), 500

    finally:
        connection.close()


# Activate or deactivate a staff account
@staff_management_bp.route(
    "/api/supervisor/staff/<int:staff_id>/status",
    methods=["PATCH"]
)
@roles_required("supervisor")
def update_staff_status(staff_id):
    data = request.get_json(silent=True) or {}
    active = data.get("active")

    if not isinstance(active, bool):
        return jsonify({
            "success": False,
            "error": "Active must be true or false."
        }), 400

    connection = get_db_connection()
    try:
        cursor = connection.execute("""
            UPDATE users
            SET active = ?
            WHERE id = ? AND role = 'staff'
        """, (1 if active else 0, staff_id))

        connection.commit()

        if cursor.rowcount == 0:
            return jsonify({
                "success": False,
                "error": "Staff account not found."
            }), 404

        return jsonify({
            "success": True,
            "message": "Staff account status updated."
        })

    finally:
        connection.close()
