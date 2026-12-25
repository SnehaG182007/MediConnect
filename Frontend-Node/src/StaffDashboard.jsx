import { useCallback, useEffect, useState } from "react";
import { apiUrl } from "./api.js";
import { BrandMark, LogoutIcon, RefreshIcon } from "./icons.jsx";
import "./DashboardShell.css";

const API = "/api/hospital/api";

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
  Appointments: "View today's department appointments.",
  "Check-in": "Mark arrived patients and add them to the live queue.",
  Queue: "Monitor and update waiting patients in real time.",
};

const queueStatuses = [
  "Waiting",
  "Called",
  "In Service",
  "Completed",
  "Cancelled",
];

function badgeClass(status = "") {
  const s = String(status).toLowerCase();
  if (s === "cancelled") return "mc-badge mc-badge-danger";
  if (s === "completed") return "mc-badge mc-badge-success";
  if (s === "in service" || s === "called" || s === "confirmed") {
    return "mc-badge mc-badge-info";
  }
  if (s === "waiting") return "mc-badge mc-badge-warning";
  return "mc-badge mc-badge-teal";
}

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

  const request = useCallback(
    async (path, options = {}) => {
      const response = await fetch(apiUrl(`${API}${path}`), {
        ...options,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(options.headers || {}),
        },
      });

      let data;
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (response.status === 401) {
        onLogout();
        throw new Error("Session expired. Please sign in again.");
      }

      if (!response.ok || data.success === false) {
        throw new Error(data.error || data.message || "Request failed.");
      }

      return data;
    },
    [onLogout, token]
  );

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
    const timer = setTimeout(() => {
      loadDashboard();
    }, 0);
    return () => clearTimeout(timer);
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

      setMessage(
        data.message ||
          `Patient checked in (Queue #${data.queue_number}).`
      );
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

  const checkedInAppointmentIds = new Set(
    dashboard.queue.map((entry) => Number(entry.appointment_id))
  );

  const renderPatients = () => (
    <div className="mc-panel">
      <h3>Department Patients</h3>
      {dashboard.patients.length === 0 ? (
        <p className="mc-empty">No patients found in your department.</p>
      ) : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead>
              <tr>
                <th>Patient ID</th>
                <th>Patient Name</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.patients.map((patient) => (
                <tr key={patient.id}>
                  <td>#{patient.id}</td>
                  <td>
                    <strong>{patient.name}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderAppointments = (showCheckIn = false) => (
    <div className="mc-panel">
      <h3>{showCheckIn ? "Patient Check-in" : "Department Appointments"}</h3>

      {dashboard.appointments.length === 0 ? (
        <p className="mc-empty">No appointments scheduled for today.</p>
      ) : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Patient</th>
                <th>Doctor</th>
                <th>Time</th>
                <th>Status</th>
                {showCheckIn && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {dashboard.appointments.map((appointment) => {
                const alreadyCheckedIn = checkedInAppointmentIds.has(
                  Number(appointment.id)
                );
                const disabled =
                  busy ||
                  alreadyCheckedIn ||
                  ["Cancelled", "Completed"].includes(appointment.status);

                return (
                  <tr key={appointment.id}>
                    <td>#{appointment.id}</td>
                    <td>
                      <strong>
                        {appointment.patient_name ||
                          appointment.name ||
                          `Patient #${appointment.patient_id}`}
                      </strong>
                    </td>
                    <td>{appointment.doctor_name || "-"}</td>
                    <td>{appointment.appointment_time || "-"}</td>
                    <td>
                      <span className={badgeClass(appointment.status)}>
                        {appointment.status || "-"}
                      </span>
                    </td>
                    {showCheckIn && (
                      <td>
                        <button
                          type="button"
                          className="mc-btn-teal"
                          disabled={disabled}
                          onClick={() => checkIn(appointment.id)}
                        >
                          {alreadyCheckedIn ? "Checked In" : "Check In"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderQueue = () => (
    <div className="mc-panel">
      <h3>Department Queue</h3>

      {dashboard.queue.length === 0 ? (
        <p className="mc-empty">No patients currently in the queue.</p>
      ) : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead>
              <tr>
                <th>Queue No.</th>
                <th>Patient</th>
                <th>Appointment</th>
                <th>Status</th>
                <th>Update Status</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.queue.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <strong>#{entry.queue_number}</strong>
                  </td>
                  <td>
                    {entry.patient_name
                      ? `${entry.patient_name} (#${entry.patient_id})`
                      : `Patient #${entry.patient_id}`}
                  </td>
                  <td>
                    {entry.appointment_id ? `#${entry.appointment_id}` : "Walk-in"}
                  </td>
                  <td>
                    <span className={badgeClass(entry.status)}>
                      {entry.status}
                    </span>
                  </td>
                  <td>
                    <select
                      className="mc-select"
                      aria-label={`Update queue status for queue number ${entry.queue_number}`}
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
    <div className="mc-portal">
      <header className="mc-portal-header">
        <div className="mc-portal-brand">
          <div className="mc-portal-brand-mark">
            <BrandMark size={20} />
          </div>
          <div>
            <h1>MediConnect AI</h1>
            <p>Doctor / Staff Portal</p>
          </div>
        </div>

        <div className="mc-portal-header-actions">
          <button
            type="button"
            className="mc-btn-ghost"
            onClick={loadDashboard}
            disabled={loading || busy}
          >
            <RefreshIcon size={15} />
            <span>Refresh</span>
          </button>
          <button type="button" className="mc-btn-teal" onClick={onLogout}>
            <LogoutIcon size={15} />
            <span>Logout</span>
          </button>
        </div>
      </header>

      <main className="mc-portal-main">
        <nav className="mc-portal-tabs" aria-label="Staff dashboard sections">
          {sections.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setSection(item)}
              className={`mc-portal-tab ${section === item ? "active" : ""}`}
            >
              {item}
            </button>
          ))}
        </nav>

        <div className="mc-portal-heading">
          <div>
            <h2>{section}</h2>
            <p>
              {dashboard.department || user.department || "Staff Department"}
              {dashboard.date ? ` · ${dashboard.date}` : ""}
            </p>
          </div>
        </div>

        {error && (
          <div className="mc-alert mc-alert-error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <div className="mc-alert mc-alert-success" role="status">
            {message}
          </div>
        )}

        {loading ? (
          <div className="mc-panel">Loading staff dashboard...</div>
        ) : (
          <div className="mc-animate-in">
            {section === "Overview" && (
              <>
                <div className="mc-panel">
                  <h3>Welcome, {user.display_name || user.username}</h3>
                  <p style={{ margin: "0 0 6px", color: "var(--mc-text-muted)" }}>
                    <strong>Department:</strong>{" "}
                    {dashboard.department || user.department || "Not assigned"}
                  </p>
                  <p style={{ margin: 0, color: "var(--mc-text-muted)" }}>
                    <strong>Assigned Doctor:</strong>{" "}
                    {user.doctor_name || "Department-wide"}
                  </p>
                </div>

                <div className="mc-stat-grid">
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
                        (a) =>
                          !["Cancelled", "Completed"].includes(a.status) &&
                          !checkedInAppointmentIds.has(Number(a.id))
                      ).length,
                    },
                    {
                      name: "Queue",
                      count: dashboard.queue.filter((entry) => {
                        const s = (entry.status || "").trim().toLowerCase();
                        return s !== "completed" && s !== "cancelled";
                      }).length,
                    },
                  ].map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      className="mc-stat-card"
                      onClick={() => setSection(item.name)}
                    >
                      <span>{item.name}</span>
                      <strong>{item.count}</strong>
                      <small>{descriptions[item.name]}</small>
                    </button>
                  ))}
                </div>
              </>
            )}

            {section === "Patients" && renderPatients()}
            {section === "Appointments" && renderAppointments(false)}
            {section === "Check-in" && renderAppointments(true)}
            {section === "Queue" && renderQueue()}

            {section === "Profile" && (
              <div className="mc-panel">
                <h3>Staff Profile</h3>
                <div className="mc-card-grid">
                  <div className="mc-sub-card">
                    <h4>Name</h4>
                    <p style={{ margin: 0 }}>
                      {user.display_name || user.username}
                    </p>
                  </div>
                  <div className="mc-sub-card">
                    <h4>Staff ID</h4>
                    <p style={{ margin: 0 }}>#{user.id}</p>
                  </div>
                  <div className="mc-sub-card">
                    <h4>Username</h4>
                    <p style={{ margin: 0 }}>{user.username}</p>
                  </div>
                  <div className="mc-sub-card">
                    <h4>Role</h4>
                    <p style={{ margin: 0, textTransform: "capitalize" }}>
                      {user.role}
                    </p>
                  </div>
                  <div className="mc-sub-card">
                    <h4>Department</h4>
                    <p style={{ margin: 0 }}>
                      {user.department || "Not assigned"}
                    </p>
                  </div>
                  <div className="mc-sub-card">
                    <h4>Assigned Doctor</h4>
                    <p style={{ margin: 0 }}>
                      {user.doctor_name || "Department-wide"}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="mc-portal-footer">
        MediConnect AI · Doctor &amp; Hospital Staff Portal
      </footer>
    </div>
  );
}

export default StaffDashboard;
