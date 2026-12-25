
import os
import sys
import tempfile
from datetime import date, timedelta

# Project paths
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BACKEND = os.path.join(ROOT, "backend")
sys.path.insert(0, BACKEND)

# Separate temporary database
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
temp_db.close()

import database

database.DATABASE_PATH = temp_db.name
database.initialize_database()

from app import app

client = app.test_client()

passed = 0
failed = 0


def check(name, response, expected):
    global passed, failed

    if response.status_code == expected:
        passed += 1
        print(f"PASS: {name}")
    else:
        failed += 1
        print(
            f"FAIL: {name} | Expected {expected}, "
            f"got {response.status_code}"
        )
        print("Response:", response.get_json())


def run():
    global passed, failed

    print("\n========== MEDICONNECT AI EVALUATION ==========\n")

    # 1. BASIC API TESTS
    check("API home", client.get("/"), 200)
    check("API health", client.get("/api/health"), 200)
    check("Departments", client.get("/api/departments"), 200)
    check("All doctors", client.get("/api/doctors"), 200)
    check("All patients", client.get("/api/patients"), 200)
    check("All appointments", client.get("/api/appointments"), 200)
    check("Audit logs", client.get("/api/audit-logs"), 200)
    check("Supervisor dashboard",
          client.get("/api/supervisor/dashboard"), 200)

    # 2. PATIENT TESTS
    check("Patient missing name",
          client.post("/api/patients",
                      json={"phone": "9000000001"}), 400)

    check("Patient missing phone",
          client.post("/api/patients",
                      json={"name": "Test Patient"}), 400)

    r = client.post("/api/patients", json={
        "name": "Evaluation Patient",
        "phone": "9000000001"
    })
    check("Valid patient registration", r, 201)
    patient_id = (r.get_json() or {}).get("patient_id")

    check("Duplicate patient registration",
          client.post("/api/patients", json={
              "name": "Evaluation Patient",
              "phone": "9000000001"
          }), 409)

    check("Get patients after registration",
          client.get("/api/patients"), 200)

    r2 = client.post("/api/patients", json={
        "name": "Second Evaluation Patient",
        "phone": "9000000002"
    })
    check("Register second patient", r2, 201)
    patient2_id = (r2.get_json() or {}).get("patient_id")

    # 3. APPOINTMENT TESTS
    check("Doctors in valid department",
          client.get("/api/doctors?department=Cardiology"), 200)

    check("Invalid department",
          client.get("/api/doctors?department=InvalidDepartment"), 404)

    check("Availability missing parameters",
          client.get("/api/availability"), 400)

    future_date = (date.today() + timedelta(days=7)).isoformat()

    # Doctor API returns doctors grouped by department
    doctors_response = client.get("/api/doctors")
    doctors_json = doctors_response.get_json() or {}
    doctors_by_department = doctors_json.get("doctors", {})

    doctor_name = None
    department = None

    if isinstance(doctors_by_department, dict):
        for dept, names in doctors_by_department.items():
            if isinstance(names, list) and names:
                department = dept
                doctor_name = names[0]
                break

    if doctor_name and department:
        availability = client.get(
            "/api/availability",
            query_string={
                "doctor_name": doctor_name,
                "department": department,
                "appointment_date": future_date
            }
        )
        check("Get appointment availability", availability, 200)
        print("INFO: Availability response:", availability.get_json())
    else:
        print("INFO: Doctor data could not be identified.")

    check("Appointments list",
          client.get("/api/appointments"), 200)

    # 4. CONVERSATION TESTS
    check("Conversation missing session ID",
          client.post("/api/conversations", json={}), 400)

    cr = client.post("/api/conversations", json={
        "session_id": "evaluation-session-001"
    })
    check("Create conversation", cr, 201)

    check("Duplicate conversation",
          client.post("/api/conversations", json={
              "session_id": "evaluation-session-001"
          }), 400)

    check("Get conversations",
          client.get("/api/conversations"), 200)

    check("Update conversation status",
          client.put("/api/conversations/1/status",
                     json={"status": "Active"}), 200)

    check("Invalid conversation status",
          client.put("/api/conversations/1/status",
                     json={"status": "Invalid"}), 400)

    check("Nonexistent conversation",
          client.put("/api/conversations/99999/status",
                     json={"status": "Active"}), 404)

    check("End conversation",
          client.put("/api/conversations/1/end",
                     json={"summary": "Evaluation completed"}), 200)

    # 5. JOURNEY TESTS
    check("Journey missing fields",
          client.post("/api/journey", json={}), 400)

    check("Journey invalid patient",
          client.post("/api/journey", json={
              "patient_id": 99999,
              "stage": "Registration",
              "status": "Completed"
          }), 404)

    jr = client.post("/api/journey", json={
        "patient_id": patient_id,
        "stage": "Registration",
        "status": "Completed"
    })
    check("Create patient journey", jr, 201)

    journey_id = (jr.get_json() or {}).get("journey_id", 1)

    check("Get all journeys",
          client.get("/api/journey"), 200)

    check("Get patient journey",
          client.get(f"/api/journey/patient/{patient_id}"), 200)

    check("Nonexistent patient journey",
          client.get("/api/journey/patient/99999"), 404)

    check("Journey update with no fields",
          client.put(f"/api/journey/{journey_id}", json={}), 400)

    check("Update journey",
          client.put(f"/api/journey/{journey_id}", json={
              "status": "In Progress"
          }), 200)

    check("Update nonexistent journey",
          client.put("/api/journey/99999", json={
              "status": "Completed"
          }), 404)

    # 6. QUEUE TESTS
    check("Queue missing fields",
          client.post("/api/queue", json={}), 400)

    check("Queue invalid patient",
          client.post("/api/queue", json={
              "patient_id": 99999,
              "department": "Cardiology"
          }), 404)

    qr = client.post("/api/queue", json={
        "patient_id": patient_id,
        "department": "Cardiology"
    })
    check("Create queue entry", qr, 201)

    queue_id = (qr.get_json() or {}).get("queue_id", 1)

    check("Get queue", client.get("/api/queue"), 200)

    check("Filter queue",
          client.get("/api/queue?department=Cardiology"), 200)

    check("Get patient queue",
          client.get(f"/api/queue/patient/{patient_id}"), 200)

    check("Update queue status",
          client.put(f"/api/queue/{queue_id}/status",
                     json={"status": "Called"}), 200)

    check("Invalid queue status",
          client.put(f"/api/queue/{queue_id}/status",
                     json={"status": "Invalid"}), 400)

    check("Nonexistent queue",
          client.put("/api/queue/99999/status",
                     json={"status": "Called"}), 404)

    # 7. ESCALATION TESTS
    check("Escalation missing fields",
          client.post("/api/escalations", json={}), 400)

    check("Escalation invalid patient",
          client.post("/api/escalations", json={
              "patient_id": 99999,
              "reason": "Evaluation"
          }), 404)

    er = client.post("/api/escalations", json={
        "patient_id": patient_id,
        "reason": "Evaluation test",
        "priority": "High"
    })
    check("Create escalation", er, 201)

    escalation_id = (er.get_json() or {}).get("escalation_id", 1)

    check("Get all escalations",
          client.get("/api/escalations"), 200)

    check("Get escalation details",
          client.get(f"/api/escalations/{escalation_id}"), 200)

    check("Get nonexistent escalation",
          client.get("/api/escalations/99999"), 404)

    check("Assign staff",
          client.put(f"/api/escalations/{escalation_id}/assign",
                     json={"staff_name": "Evaluation Staff"}), 200)

    check("Assign without staff name",
          client.put(f"/api/escalations/{escalation_id}/assign",
                     json={}), 400)

    check("Accept handoff",
          client.put(f"/api/escalations/{escalation_id}/handoff",
                     json={"handoff_status": "Accepted"}), 200)

    check("Invalid handoff status",
          client.put(f"/api/escalations/{escalation_id}/handoff",
                     json={"handoff_status": "Invalid"}), 400)

    check("Resolve escalation",
          client.put(f"/api/escalations/{escalation_id}/status",
                     json={"status": "Resolved"}), 200)

    # 8. SAFETY TESTS
    check("Safety missing text",
          client.post("/api/safety/check", json={}), 400)

    check("Safety normal message",
          client.post("/api/safety/check", json={
              "text": "I want to know the hospital timings."
          }), 200)

    check("Safety warning phrase",
          client.post("/api/safety/check", json={
              "text": "The patient reports chest pain.",
              "patient_id": patient2_id
          }), 201)

    check("Safety invalid patient",
          client.post("/api/safety/check", json={
              "text": "The patient reports chest pain.",
              "patient_id": 99999
          }), 404)

    # 9. BILLING TESTS
    check("Create billing record",
          client.post("/api/billing", json={
              "patient_id": patient_id,
              "amount": 500
          }), 201)

    check("Billing missing patient",
          client.post("/api/billing", json={}), 400)

    check("Billing invalid patient",
          client.post("/api/billing", json={
              "patient_id": 99999,
              "amount": 500
          }), 404)

    check("Get billing records",
          client.get("/api/billing"), 200)

    # 10. REPORT TESTS
    check("Create medical report",
          client.post("/api/reports", json={
              "patient_id": patient_id,
              "report_name": "Evaluation Report"
          }), 201)

    check("Report missing fields",
          client.post("/api/reports", json={}), 400)

    check("Report invalid patient",
          client.post("/api/reports", json={
              "patient_id": 99999,
              "report_name": "Test"
          }), 404)

    check("Get medical reports",
          client.get("/api/reports"), 200)

    # 11. NOTIFICATION TESTS
    check("Notification missing message",
          client.post("/api/notifications", json={}), 400)

    check("Create notification",
          client.post("/api/notifications", json={
              "message": "Evaluation test notification",
              "priority": "Normal",
              "patient_id": patient_id
          }), 201)

    check("Invalid notification priority",
          client.post("/api/notifications", json={
              "message": "Test",
              "priority": "Invalid"
          }), 400)

    check("Get notifications",
          client.get("/api/notifications"), 200)

    # FINAL SUMMARY
    print("\n========== EVALUATION SUMMARY ==========")
    print(f"Total tests: {passed + failed}")
    print(f"PASSED: {passed}")
    print(f"FAILED: {failed}")

    if failed == 0:
        print("All executed tests passed!")
    else:
        print("Some tests need attention. Check FAIL messages.")

    print("========================================")


if __name__ == "__main__":
    try:
        run()
    finally:
        try:
            os.remove(temp_db.name)
        except OSError:
            pass

