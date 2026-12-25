
from database import get_db_connection


def initialize_auth_database():
    connection = get_db_connection()
    try:
        # User accounts
        connection.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK (
                    role IN ('patient', 'staff', 'supervisor')
                ),
                patient_id INTEGER UNIQUE,
                display_name TEXT,
                department TEXT,
                doctor_name TEXT,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id)
            )
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS idx_users_role
            ON users(role)
        """)

        # One-time patient registration invitations
        connection.execute("""
            CREATE TABLE IF NOT EXISTS patient_registration_invites (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code_hash TEXT NOT NULL UNIQUE,
                patient_id INTEGER,
                expires_at TEXT NOT NULL,
                used_at TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(id)
            )
        """)

        connection.execute("""
            CREATE INDEX IF NOT EXISTS idx_patient_invites_patient
            ON patient_registration_invites(patient_id)
        """)

        connection.commit()
        print("Authentication database initialized.")

    except Exception:
        connection.rollback()
        raise

    finally:
        connection.close()
