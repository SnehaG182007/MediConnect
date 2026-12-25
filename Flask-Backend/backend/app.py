import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from flask import Flask, jsonify, request

from database import initialize_database
from auth_database import initialize_auth_database

# Ensure core tables exist before route modules run table-level migrations
initialize_database()
initialize_auth_database()

from routes.auth import auth_bp

from routes.patients import patients_bp
from routes.appointments import appointments_bp
from routes.audit import audit_bp
from routes.supervisor import supervisor_bp
from routes.conversations import conversations_bp
from routes.journey import journey_bp
from routes.queue import queue_bp
from routes.records import records_bp
from routes.notifications import notifications_bp
from routes.staff import staff_bp
from routes.staff_management import staff_management_bp
from safety.escalation import escalation_bp
from safety.detection import detection_bp


app = Flask(__name__)

# CORS support for configured frontend/Node origins
_cors_env = os.getenv("CORS_ORIGINS", "")
ALLOWED_CORS_ORIGINS = {
    origin.strip().rstrip("/")
    for origin in _cors_env.split(",")
    if origin.strip()
} | {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://mediconnect-web-cghs.onrender.com",
}


@app.after_request
def apply_cors_headers(response):
    origin = (request.headers.get("Origin") or "").rstrip("/")
    if origin and origin in ALLOWED_CORS_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Headers"] = (
            "Content-Type, Authorization, X-Session-Id"
        )
        response.headers["Access-Control-Allow-Methods"] = (
            "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        )
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


# REGISTER ALL ROUTES

app.register_blueprint(patients_bp)
app.register_blueprint(appointments_bp)
app.register_blueprint(audit_bp)
app.register_blueprint(supervisor_bp)
app.register_blueprint(escalation_bp)
app.register_blueprint(conversations_bp)
app.register_blueprint(journey_bp)
app.register_blueprint(queue_bp)
app.register_blueprint(records_bp)
app.register_blueprint(notifications_bp)
app.register_blueprint(staff_bp)
app.register_blueprint(staff_management_bp)
app.register_blueprint(detection_bp)
app.register_blueprint(auth_bp)


@app.route("/")
def home():
    return jsonify({
        "project": "MediConnect AI",
        "message": "Autonomous Hospital Receptionist Backend",
        "status": "Running successfully"
    })


@app.route("/api/health")
def health_check():
    return jsonify({
        "status": "healthy",
        "service": "MediConnect AI Backend"
    })


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=False)
