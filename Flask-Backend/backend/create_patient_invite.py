
import argparse
import secrets
from datetime import datetime, timedelta, timezone
from werkzeug.security import generate_password_hash

from database import get_db_connection


def main():
    parser = argparse.ArgumentParser(
        description="Create a one-time patient registration invitation."
    )

    parser.add_argument(
        "--patient-id",
        type=int,
        help="Existing patient ID. Omit for a new patient."
    )

    args = parser.parse_args()

    code = secrets.token_urlsafe(12)
    code_hash = generate_password_hash(code)

    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=30)
    ).isoformat()

    connection = get_db_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        if args.patient_id is not None:
            patient = connection.execute(
                "SELECT id, name FROM patients WHERE id = ?",
                (args.patient_id,)
            ).fetchone()

            if patient is None:
                print("Error: Patient ID not found.")
                connection.rollback()
                return

            existing_user = connection.execute(
                "SELECT id FROM users WHERE patient_id = ?",
                (args.patient_id,)
            ).fetchone()

            if existing_user:
                print("Error: This patient already has an account.")
                connection.rollback()
                return

        connection.execute(
            """
            INSERT INTO patient_registration_invites (
                code_hash, patient_id, expires_at
            )
            VALUES (?, ?, ?)
            """,
            (code_hash, args.patient_id, expires_at)
        )

        connection.commit()

        print("\nPatient registration invitation created.")
        print("Registration code:", code)
        print("Expires in: 30 minutes")
        print("Single use only.")

        if args.patient_id is None:
            print("Registration type: New patient")
        else:
            print("Registration type: Existing patient")
            print("Patient ID:", args.patient_id)

        print("\nGive this code only to the patient whose identity")
        print("has been verified by authorized hospital staff.")

    except Exception as error:
        connection.rollback()
        print("Unable to create invitation:", str(error))

    finally:
        connection.close()


if __name__ == "__main__":
    main()
