
import sqlite3
import os

DATABASE_PATH = os.environ.get(
    "DATABASE_PATH",
    os.path.join(os.path.dirname(__file__), "mediconnect.db")
)


# CONNECT TO DATABASE

def get_db_connection():
    db_dir = os.path.dirname(os.path.abspath(DATABASE_PATH))
    if db_dir and not os.path.exists(db_dir):
        os.makedirs(db_dir, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=10.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


# CREATE DATABASE TABLES

def initialize_database():

    connection = get_db_connection()

    try:

        connection.execute("""
            CREATE TABLE IF NOT EXISTS patients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                phone TEXT UNIQUE NOT NULL,
                age INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS appointments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                department TEXT NOT NULL,
                doctor_name TEXT,
                appointment_date TEXT NOT NULL,
                appointment_time TEXT NOT NULL,
                status TEXT DEFAULT 'Booked',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id)
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                details TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS escalations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                reason TEXT NOT NULL,
                priority TEXT DEFAULT 'Normal',
                status TEXT DEFAULT 'Pending',
                assigned_staff_name TEXT,
                assigned_staff_id TEXT,
                handoff_status TEXT DEFAULT 'Not Required',
                urgency_level TEXT,
                assigned_at TIMESTAMP,
                handoff_updated_at TIMESTAMP,
                collected_information TEXT,
                handoff_summary TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id)
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS conversation_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT UNIQUE NOT NULL,
                patient_id INTEGER,
                status TEXT DEFAULT 'Active',
                summary TEXT,
                started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                ended_at TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id)
            )
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS patient_journey (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                appointment_id INTEGER,
                stage TEXT NOT NULL,
                status TEXT NOT NULL,
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id),
                FOREIGN KEY (appointment_id) REFERENCES appointments(id)
            )
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS
            idx_patient_journey_patient
            ON patient_journey(patient_id)
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS
            idx_patient_journey_appointment
            ON patient_journey(appointment_id)
        """)

        connection.execute("""
            CREATE TABLE IF NOT EXISTS queue_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL,
                appointment_id INTEGER,
                department TEXT NOT NULL,
                queue_number INTEGER NOT NULL,
                queue_date TEXT NOT NULL DEFAULT CURRENT_DATE,
                status TEXT NOT NULL DEFAULT 'Waiting',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id),
                FOREIGN KEY (appointment_id) REFERENCES appointments(id),
                UNIQUE (department, queue_date, queue_number)
            )
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS
            idx_queue_department_date
            ON queue_entries(department, queue_date)
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS
            idx_queue_patient
            ON queue_entries(patient_id)
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS
            idx_queue_status
            ON queue_entries(status)
        """)

        # SAFE DATABASE MIGRATION

        existing_columns = {
            row["name"]
            for row in connection.execute(
                "PRAGMA table_info(escalations)"
            ).fetchall()
        }

        new_columns = {
            "assigned_staff_name":
                "ALTER TABLE escalations ADD COLUMN assigned_staff_name TEXT",

            "assigned_staff_id":
                "ALTER TABLE escalations ADD COLUMN assigned_staff_id TEXT",

            "handoff_status":
                "ALTER TABLE escalations ADD COLUMN handoff_status TEXT DEFAULT 'Not Required'",

            "urgency_level":
                "ALTER TABLE escalations ADD COLUMN urgency_level TEXT",

            "assigned_at":
                "ALTER TABLE escalations ADD COLUMN assigned_at TIMESTAMP",

            "handoff_updated_at":
                "ALTER TABLE escalations ADD COLUMN handoff_updated_at TIMESTAMP",

            "collected_information":
                "ALTER TABLE escalations ADD COLUMN collected_information TEXT",

            "handoff_summary":
                "ALTER TABLE escalations ADD COLUMN handoff_summary TEXT"
        }

        for column_name, sql in new_columns.items():

            if column_name not in existing_columns:
                connection.execute(sql)

        # Prevent concurrent double-booking of the same active doctor slot
        connection.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_appointment_slot
            ON appointments(doctor_name, appointment_date, appointment_time)
            WHERE status IN ('Booked', 'Confirmed')
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS idx_appointments_patient_date
            ON appointments(patient_id, appointment_date, appointment_time)
        """)

        connection.commit()

        print("Database initialized successfully.")

    except Exception:
        connection.rollback()
        raise

    finally:
        connection.close()


# SAVE SYSTEM ACTIVITY IN AUDIT LOGS

def log_action(action, details):

    connection = get_db_connection()

    try:

        connection.execute(
            """
            INSERT INTO audit_logs (action, details)
            VALUES (?, ?)
            """,
            (action, details)
        )

        connection.commit()

    finally:
        connection.close()
