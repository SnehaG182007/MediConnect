
from flask import Blueprint, request, jsonify
from auth_utils import internal_or_roles_required
from database import get_db_connection, log_action
import re

detection_bp = Blueprint("detection", __name__)


# Prototype warning phrases for human review.
# This is NOT a medical diagnosis or complete emergency detector.

URGENT_PHRASES = [
    "chest pain",
    "difficulty breathing",
    "cannot breathe",
    "can't breathe",
    "severe bleeding",
    "unconscious",
    "not responding",
    "signs of stroke",
    "having a seizure",
    "severe allergic reaction",
    "overdose"
]


@detection_bp.route("/api/safety/check", methods=["POST"])
@internal_or_roles_required("supervisor", "staff")
def check_safety():

    data = request.get_json(silent=True) or {}

    text = data.get("text", "")
    patient_id = data.get("patient_id")

    if not isinstance(text, str) or not text.strip():
        return jsonify({
            "error": "Conversation text is required"
        }), 400

    if patient_id is not None:
        try:
            patient_id = int(patient_id)
        except (ValueError, TypeError):
            return jsonify({
                "error": "Patient ID must be a valid integer"
            }), 400

    normalized_text = re.sub(
        r"\s+", " ", text.lower()
    )

    matched_phrases = [
        phrase for phrase in URGENT_PHRASES
        if phrase in normalized_text
    ]

    connection = get_db_connection()

    try:

        if not matched_phrases:

            return jsonify({
                "safety_flag": False,
                "priority": "Normal",
                "message": (
                    "No configured warning phrase detected. "
                    "This does not rule out an emergency."
                )
            }), 200

        if patient_id is not None:

            patient = connection.execute(
                "SELECT id FROM patients WHERE id = ?",
                (patient_id,)
            ).fetchone()

            if not patient:
                return jsonify({
                    "error": "Patient not found"
                }), 404

        reason = (
            "Configured urgent warning phrase detected: "
            + ", ".join(matched_phrases)
        )

        escalation_id = None

        if patient_id is not None:

            cursor = connection.execute(
                """
                INSERT INTO escalations
                (
                    patient_id,
                    reason,
                    priority,
                    urgency_level,
                    status,
                    handoff_status,
                    handoff_updated_at
                )
                VALUES (?, ?, 'Urgent', 'Urgent', 'Pending',
                        'Requested', CURRENT_TIMESTAMP)
                """,
                (patient_id, reason)
            )

            escalation_id = cursor.lastrowid

        connection.execute(
            """
            INSERT INTO staff_notifications
            (patient_id, escalation_id, message, priority)
            VALUES (?, ?, ?, 'Urgent')
            """,
            (
                patient_id,
                escalation_id,
                "Urgent human review required. " + reason
            )
        )

        connection.commit()

        log_action(
            "Clinical Safety Warning",
            reason
        )

        return jsonify({
            "safety_flag": True,
            "priority": "Urgent",
            "urgency_level": "Urgent",
            "matched_phrases": matched_phrases,
            "escalation_id": escalation_id,
            "handoff_status": (
                "Requested" if escalation_id is not None else None
            ),
            "staff_notification_created": True,
            "message": (
                "Urgent warning phrase detected. "
                "Immediate human review required. "
                "Do not rely on this prototype as an emergency detector."
            )
        }), 201

    except Exception as error:
        connection.rollback()
        return jsonify({"error": str(error)}), 500

    finally:
        connection.close()
