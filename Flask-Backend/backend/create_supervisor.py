from pathlib import Path
import sys
from getpass import getpass

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

BASE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BASE_DIR.parent
sys.path.insert(0, str(BASE_DIR))

load_dotenv(PROJECT_DIR / ".env")

from auth_database import initialize_auth_database
from database import get_db_connection


def main():
    if not __import__("os").getenv("AUTH_SECRET_KEY"):
        raise SystemExit("AUTH_SECRET_KEY is missing from D:\\MediConnect-AI\\.env")

    initialize_auth_database()

    connection = get_db_connection()
    try:
        existing = connection.execute(
            "SELECT id FROM users WHERE role = 'supervisor' LIMIT 1"
        ).fetchone()

        if existing:
            raise SystemExit(
                "A supervisor account already exists. Bootstrap is disabled."
            )

        username = input("Choose supervisor username: ").strip()
        if len(username) < 4:
            raise SystemExit("Username must contain at least 4 characters.")

        password = getpass("Choose supervisor password (12+ characters): ")
        confirm = getpass("Confirm supervisor password: ")

        if len(password) < 12:
            raise SystemExit("Password must contain at least 12 characters.")
        if password != confirm:
            raise SystemExit("Passwords do not match.")

        connection.execute(
            """
            INSERT INTO users
                (username, password_hash, role, display_name, active)
            VALUES (?, ?, 'supervisor', ?, 1)
            """,
            (username, generate_password_hash(password), username)
        )
        connection.commit()
        print("Initial supervisor account created successfully.")
        print("Keep the credentials private.")
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


if __name__ == "__main__":
    main()
