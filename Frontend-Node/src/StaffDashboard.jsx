
import { useCallback, useEffect, useState } from "react";

const API = "http://127.0.0.1:5001/api/hospital/api";

const sections = [
  "Overview",
  "Patients",
  "Appointments",
  "Check-in",
  "Queue",
  "Profile",
];

const descriptions = {
  Patients: "View registered patients assigned to your department.",
  Appointments: "View department appointments.",
  "Check-in": "Mark patients as arrived for their appointments.",
  Queue: "Monitor patients waiting for service.",
};

const queueStatuses = [
  "Waiting",
  "Called",
  "In Service",
  "Completed",
  "Cancelled",
];

function StaffDashboard({ user, token, onLogout }) {
  const [section, setSection] = useState("Overview");
  const [dashboard, setDashboard] = useState({
    patients: [],
    appointments: [],
    queue: [],
    date: "",
    department: "",
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
    });

    const data = await response.json();

    if (!response.ok || data.success === false) {
      throw new Error(data.error || data.message || "Request failed.");
    }

    return data;
  }, [token]);

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const data = await request("/staff/dashboard");

      setDashboard({
        patients: Array.isArray(data.patients) ? data.patients : [],
        appointments: Array.isArray(data.appointments)
          ? data.appointments
          : [],
        queue: Array.isArray(data.queue) ? data.queue : [],
        date: data.date || "",
        department: data.department || "",
      });
    } catch (err) {
      setError(err.message || "Unable to load staff dashboard.");
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const checkIn = async (appointmentId) => {
    try {
      setBusy(true);
      setError("");
      setMessage("");

      const data = await request("/staff/check-in", {
        method: "POST",
        body: JSON.stringify({
          appointment_id: appointmentId,
        }),
      });

      setMessage(data.message || "Patient checked in successfully.");
      await loadDashboard();
    } catch (err) {
      setError(err.message || "Check-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const updateQueueStatus = async (queueId, status) => {
    try {
      setBusy(true);
      setError("");
      setMessage("");

      const data = await request(`/staff/queue/${queueId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });

      setMessage(data.message || "Queue status updated.");
      await loadDashboard();
    } catch (err) {
      setError(err.message || "Unable to update queue status.");
    } finally {
      setBusy(false);
    }
  };

  const panelStyle = styles.panel;

  const renderPatients = () => (
    <div style={panelStyle}>
      <h3>Department Patients</h3>
      {dashboard.patients.length === 0 ? (
        <p>No patients found.</p>
      ) : (
        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Patient ID</th>
                <th style={styles.th}>Patient Name</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.patients.map((patient) => (
                <tr key={patient.id}>
                  <td style={styles.td}>{patient.id}</td>
                  <td style={styles.td}>{patient.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderAppointments = (showCheckIn = false) => (
    <div style={panelStyle}>
      <h3>{showCheckIn ? "Patient Check-in" : "Department Appointments"}</h3>

      {dashboard.appointments.length === 0 ? (
        <p>No appointments found for today.</p>
      ) : (
        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Appointment ID</th>
                <th style={styles.th}>Patient</th>
                <th style={styles.th}>Doctor</th>
                <th style={styles.th}>Time</th>
                <th style={styles.th}>Status</th>
                {showCheckIn && <th style={styles.th}>Action</th>}
              </tr>
            </thead>
            <tbody>
              {dashboard.appointments.map((appointment) => (
                <tr key={appointment.id}>
                  <td style={styles.td}>{appointment.id}</td>
                  <td style={styles.td}>
                    {appointment.patient_name ||
                      appointment.name ||
                      `Patient #${appointment.patient_id}`}
                  </td>
                  <td style={styles.td}>{appointment.doctor_name || "-"}</td>
                  <td style={styles.td}>
                    {appointment.appointment_time || "-"}
                  </td>
                  <td style={styles.td}>{appointment.status || "-"}</td>
                  {showCheckIn && (
                    <td style={styles.td}>
                      <button
                        style={styles.actionButton}
                        disabled={
                          busy ||
                          ["Cancelled", "Completed"].includes(appointment.status)
                        }
                        onClick={() => checkIn(appointment.id)}
                      >
                        Check in
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderQueue = () => (
    <div style={panelStyle}>
      <h3>Department Queue</h3>

      {dashboard.queue.length === 0 ? (
        <p>No patients currently in the queue.</p>
      ) : (
        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Queue No.</th>
                <th style={styles.th}>Patient ID</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Update Status</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.queue.map((entry) => (
                <tr key={entry.id}>
                  <td style={styles.td}>{entry.queue_number}</td>
                  <td style={styles.td}>{entry.patient_id}</td>
                  <td style={styles.td}>{entry.status}</td>
                  <td style={styles.td}>
                    <select
                      style={styles.select}
                      value={entry.status}
                      disabled={busy}
                      onChange={(e) =>
                        updateQueueStatus(entry.id, e.target.value)
                      }
                    >
                      {queueStatuses.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={{ margin: 0 }}>MediConnect AI</h1>
          <p style={{ margin: "6px 0 0" }}>Staff Portal</p>
        </div>

        <button style={styles.button} onClick={onLogout}>
          Logout
        </button>
      </header>

      <main style={styles.main}>
        <nav style={styles.nav}>
          {sections.map((item) => (
            <button
              key={item}
              onClick={() => setSection(item)}
              style={{
                ...styles.navButton,
                ...(section === item ? styles.selected : {}),
              }}
            >
              {item}
            </button>
          ))}
        </nav>

        <div style={styles.headingRow}>
          <div>
            <h2 style={{ marginBottom: 5 }}>{section}</h2>
            <p style={{ margin: 0, color: "#607878" }}>
              {dashboard.department || user.department || "Staff Department"}
              {dashboard.date ? ` • ${dashboard.date}` : ""}
            </p>
          </div>

          <button
            style={styles.refreshButton}
            onClick={loadDashboard}
            disabled={loading || busy}
          >
            Refresh
          </button>
        </div>

        {error && <div style={styles.error}>{error}</div>}
        {message && <div style={styles.success}>{message}</div>}

        {loading ? (
          <div style={panelStyle}>Loading dashboard...</div>
        ) : (
          <>
            {section === "Overview" && (
              <>
                <div style={panelStyle}>
                  <h3>
                    Welcome, {user.display_name || user.username}
                  </h3>
                  <p>
                    Department:{" "}
                    {dashboard.department || user.department || "Not assigned"}
                  </p>
                  <p>Doctor: {user.doctor_name || "Not assigned"}</p>
                </div>

                <div style={styles.grid}>
                  {[
                    {
                      name: "Patients",
                      count: dashboard.patients.length,
                    },
                    {
                      name: "Appointments",
                      count: dashboard.appointments.length,
                    },
                    {
                      name: "Check-in",
                      count: dashboard.appointments.filter(
                        (a) => !["Cancelled", "Completed"].includes(a.status)
                      ).length,
                    },
                    {
                      name: "Queue",
                      count: dashboard.queue.filter((entry) => {
                        const status = (entry.status || "").trim().toLowerCase();
                        return status !== "completed" && status !== "cancelled";
                      }).length,
                    },
                  ].map((item) => (
                    <button
                      key={item.name}
                      style={styles.card}
                      onClick={() => setSection(item.name)}
                    >
                      <strong>{item.name}</strong>
                      <h2 style={styles.count}>{item.count}</h2>
                      <p>{descriptions[item.name]}</p>
                    </button>
                  ))}
                </div>
              </>
            )}

            {section === "Patients" && renderPatients()}

            {section === "Appointments" && renderAppointments()}

            {section === "Check-in" && renderAppointments(true)}

            {section === "Queue" && renderQueue()}

            {section === "Profile" && (
              <div style={panelStyle}>
                <h3>Staff Profile</h3>
                <p>Name: {user.display_name || user.username}</p>
                <p>Staff ID: {user.id}</p>
                <p>Username: {user.username}</p>
                <p>Role: {user.role}</p>
                <p>Department: {user.department || "Not assigned"}</p>
                <p>Doctor: {user.doctor_name || "Not assigned"}</p>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#F3F8F7",
    color: "#183B3B",
    fontFamily: "'Segoe UI', Arial, sans-serif",
  },
  header: {
    background: "linear-gradient(120deg, #102A2A, #164E52)",
    color: "#FFFFFF",
    padding: "24px 5%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  main: {
    padding: "28px 5%",
    maxWidth: 1400,
    margin: "auto",
  },
  button: {
    background: "#20C7B7",
    color: "#102A2A",
    border: "none",
    borderRadius: 9,
    padding: "11px 20px",
    cursor: "pointer",
    fontWeight: 700,
  },
  nav: {
    display: "flex",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 24,
  },
  navButton: {
    background: "#FFFFFF",
    color: "#164E52",
    border: "1px solid #D7E9E5",
    borderRadius: 9,
    padding: "11px 16px",
    cursor: "pointer",
    fontWeight: 600,
  },
  selected: {
    background: "#164E52",
    color: "#FFFFFF",
  },
  panel: {
    background: "#FFFFFF",
    padding: 24,
    borderRadius: 14,
    border: "1px solid #D7E9E5",
    marginBottom: 20,
    overflow: "hidden",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: 17,
  },
  card: {
    background: "#FFFFFF",
    color: "#164E52",
    border: "1px solid #D7E9E5",
    borderTop: "4px solid #20C7B7",
    borderRadius: 14,
    padding: 22,
    textAlign: "left",
    cursor: "pointer",
    fontSize: 16,
  },
  count: {
    fontSize: 30,
    margin: "14px 0",
    color: "#159E91",
  },
  headingRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    marginBottom: 20,
    flexWrap: "wrap",
  },
  refreshButton: {
    background: "#164E52",
    color: "#FFFFFF",
    border: "none",
    borderRadius: 8,
    padding: "10px 18px",
    cursor: "pointer",
  },
  actionButton: {
    background: "#20C7B7",
    color: "#102A2A",
    border: "none",
    borderRadius: 7,
    padding: "8px 13px",
    cursor: "pointer",
    fontWeight: 600,
  },
  tableWrap: {
    width: "100%",
    overflowX: "auto",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    minWidth: 550,
  },
  th: {
    textAlign: "left",
    padding: 13,
    background: "#EAF5F2",
    borderBottom: "1px solid #D7E9E5",
  },
  td: {
    padding: 13,
    borderBottom: "1px solid #E5EFEC",
  },
  select: {
    padding: 8,
    border: "1px solid #D7E9E5",
    borderRadius: 7,
    background: "#FFFFFF",
    color: "#183B3B",
  },
  error: {
    background: "#FDECEC",
    color: "#A12626",
    padding: 14,
    borderRadius: 9,
    marginBottom: 16,
  },
  success: {
    background: "#E5F7EF",
    color: "#176B45",
    padding: 14,
    borderRadius: 9,
    marginBottom: 16,
  },
};

export default StaffDashboard;
