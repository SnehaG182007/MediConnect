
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
          }), 409)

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

    # 12. AUTH, RBAC, BOOKING SAFETY, ISOLATION & CARE JOURNEY TESTS
    import auth_database
    from werkzeug.security import generate_password_hash
    os.environ.setdefault("AUTH_SECRET_KEY", "test-secret-key-for-ci-only-123456")
    auth_database.initialize_auth_database()

    # Register patient A via demo OTP
    otp_a = client.post("/api/auth/send-demo-otp", json={"phone": "9876543210"})
    check("Send demo OTP patient A", otp_a, 200)
    reg_a = client.post("/api/auth/register-patient", json={
        "name": "Patient Alpha",
        "phone": "9876543210",
        "age": 30,
        "username": "patient_alpha",
        "password": "StrongPassword123!",
        "otp": (otp_a.get_json() or {}).get("demo_otp", "")
    })
    check("Register patient A account", reg_a, 201)
    token_a = (reg_a.get_json() or {}).get("token", "")
    headers_a = {"Authorization": f"Bearer {token_a}"}

    # Register patient B via demo OTP
    otp_b = client.post("/api/auth/send-demo-otp", json={"phone": "9876543211"})
    check("Send demo OTP patient B", otp_b, 200)
    reg_b = client.post("/api/auth/register-patient", json={
        "name": "Patient Beta",
        "phone": "9876543211",
        "age": 25,
        "username": "patient_beta",
        "password": "StrongPassword123!",
        "otp": (otp_b.get_json() or {}).get("demo_otp", "")
    })
    check("Register patient B account", reg_b, 201)
    token_b = (reg_b.get_json() or {}).get("token", "")
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # Unauthorized & role boundary checks
    check("Patient appointments without token -> 401",
          client.get("/api/patient/appointments"), 401)
    check("Patient cannot access staff dashboard -> 403",
          client.get("/api/staff/dashboard", headers=headers_a), 403)
    check("Patient cannot access supervisor staff list -> 403",
          client.get("/api/supervisor/staff", headers=headers_a), 403)
    check("Patient auth/me succeeds",
          client.get("/api/auth/me", headers=headers_a), 200)

    # Book appointment via authenticated patient endpoint (today for check-in test too)
    book_date = date.today().isoformat()
    book_a = client.post("/api/patient/appointments", headers=headers_a, json={
        "department": "Cardiology",
        "doctor_name": "Dr. Sharma",
        "appointment_date": book_date,
        "appointment_time": "09:00 AM"
    })
    check("Patient A books slot", book_a, 201)
    appt_a_id = (book_a.get_json() or {}).get("appointment_id")

    # Double-booking prevention (same doctor, date, time)
    double_book = client.post("/api/patient/appointments", headers=headers_b, json={
        "department": "Cardiology",
        "doctor_name": "Dr. Sharma",
        "appointment_date": book_date,
        "appointment_time": "09:00 AM"
    })
    check("Prevent double-booking same slot -> 409", double_book, 409)

    # Verify availability excludes booked slot
    avail_after = client.get("/api/availability", query_string={
        "department": "Cardiology",
        "doctor_name": "Dr. Sharma",
        "appointment_date": book_date
    })
    avail_json = avail_after.get_json() or {}
    if "09:00 AM" not in avail_json.get("available_slots", []) and "09:00 AM" in avail_json.get("booked_slots", []):
        passed += 1
        print("PASS: Booked slot excluded from available_slots")
    else:
        failed += 1
        print("FAIL: Booked slot still showing as available:", avail_json)

    # Patient data isolation: Patient B cannot cancel or reschedule Patient A's appointment
    check("Patient B cannot cancel Patient A appointment -> 404",
          client.put(f"/api/patient/appointments/{appt_a_id}/cancel", headers=headers_b, json={}), 404)
    check("Patient B cannot reschedule Patient A appointment -> 404",
          client.put(f"/api/patient/appointments/{appt_a_id}/reschedule", headers=headers_b, json={
              "appointment_date": future_date,
              "appointment_time": "10:00 AM"
          }), 404)

    # Patient A can reschedule own appointment to available slot
    resched_a = client.put(f"/api/patient/appointments/{appt_a_id}/reschedule", headers=headers_a, json={
        "appointment_date": book_date,
        "appointment_time": "09:30 AM"
    })
    check("Patient A reschedules own appointment", resched_a, 200)

    # Create staff account directly in test DB to test check-in -> journey update
    conn = database.get_db_connection()
    conn.execute(
        """
        INSERT INTO users (username, password_hash, role, display_name, department, active)
        VALUES (?, ?, 'staff', 'Test Nurse', 'Cardiology', 1)
        """,
        ("cardio_staff", generate_password_hash("StaffPassword123!"))
    )
    conn.commit()
    conn.close()

    staff_login = client.post("/api/auth/login", json={
        "username": "cardio_staff",
        "password": "StaffPassword123!"
    })
    check("Staff login succeeds", staff_login, 200)
    staff_headers = {"Authorization": f"Bearer {(staff_login.get_json() or {}).get('token', '')}"}

    checkin = client.post("/api/staff/check-in", headers=staff_headers, json={
        "appointment_id": appt_a_id
    })
    check("Staff check-in appointment", checkin, 201)
    queue_a_id = (checkin.get_json() or {}).get("queue_id")

    check("Duplicate check-in prevented -> 409",
          client.post("/api/staff/check-in", headers=staff_headers, json={"appointment_id": appt_a_id}), 409)

    check("Staff completes visit in queue",
          client.put(f"/api/staff/queue/{queue_a_id}/status", headers=staff_headers, json={"status": "Completed"}), 200)

    # Patient A care journey reflects booking, reschedule, check-in, and completion
    journey_a = client.get("/api/patient/journey", headers=headers_a)
    check("Patient A fetches own care journey", journey_a, 200)
    j_entries = (journey_a.get_json() or {}).get("journey_entries", [])
    stages = {entry.get("stage") for entry in j_entries}
    if {"Appointment", "Check-in", "Completed"}.issubset(stages):
        passed += 1
        print("PASS: Care journey records Appointment, Check-in, and Completed")
    else:
        failed += 1
        print("FAIL: Missing expected care journey stages:", stages)

    # Patient A cannot cancel a completed appointment
    check("Cannot cancel completed appointment -> 400",
          client.put(f"/api/patient/appointments/{appt_a_id}/cancel", headers=headers_a, json={}), 400)

    # Patient B books and cancels own appointment cleanly
    book_b = client.post("/api/patient/appointments", headers=headers_b, json={
        "department": "Cardiology",
        "doctor_name": "Dr. Sharma",
        "appointment_date": future_date,
        "appointment_time": "10:00 AM"
    })
    check("Patient B books own slot", book_b, 201)
    appt_b_id = (book_b.get_json() or {}).get("appointment_id")
    check("Patient B cancels own appointment",
          client.put(f"/api/patient/appointments/{appt_b_id}/cancel", headers=headers_b, json={}), 200)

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

