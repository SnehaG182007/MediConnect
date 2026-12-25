import os

from werkzeug.security import generate_password_hash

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

        reset_password(connection)

        connection.commit()
        print("Authentication database initialized.")

    except Exception:
        connection.rollback()
        raise

    finally:
        connection.close()


def reset_password(connection):
    password = os.getenv("RESET_PASSWORD")
    role = os.getenv("RESET_ROLE", "supervisor")
    username = os.getenv("RESET_USERNAME", "").strip()

    if not password:
        return
    if role not in ("staff", "supervisor") or len(password) < 12:
        print("RESET: check role and use a 12+ character password", flush=True)
        return

    rows = connection.execute(
        "SELECT id, username FROM users WHERE role = ?", (role,)
    ).fetchall()
    print("RESET: existing usernames:", [r[1] for r in rows], flush=True)

    if username:
        matches = [r for r in rows if r[1] == username]
    else:
        matches = rows if len(rows) == 1 else []

    if matches:
        connection.execute(
            "UPDATE users SET password_hash = ?, active = 1 WHERE id = ?",
            (generate_password_hash(password), matches[0][0]),
        )
        print("RESET: password changed for", matches[0][1], flush=True)
    elif not rows and role == "supervisor":
        name = username or "supervisor"
        connection.execute(
            "INSERT INTO users (username, password_hash, role, "
            "display_name, active) VALUES (?, ?, 'supervisor', ?, 1)",
            (name, generate_password_hash(password), name),
        )
        print("RESET: created supervisor", name, flush=True)
    else:
        print("RESET: nothing changed, set RESET_USERNAME", flush=True)﻿
        
