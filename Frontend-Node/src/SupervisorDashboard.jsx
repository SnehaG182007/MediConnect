
import { useEffect, useState, useCallback } from "react";

const API = {
  dashboard: "/api/hospital/supervisor/dashboard",
  conversations: "/api/hospital/conversations",
  patients: "/api/hospital/patients",
  appointments: "/api/hospital/appointments",
  escalations: "/api/hospital/escalations",
  audit: "/api/hospital/audit-logs",
  notifications: "/api/hospital/notifications",
  departments: "/api/hospital/departments",
  doctors: "/api/hospital/doctors",
};

function getList(data, keys = []) {
  if (Array.isArray(data)) return data;

  for (const key of keys) {
    if (Array.isArray(data?.[key])) return data[key];
  }

  return [];
}

function formatDate(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString();
}

function displayInformation(value) {
  if (!value) return "No information collected";

  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return value;
    }
  }

  if (typeof value === "object") {
    const entries = Object.entries(value);

    if (!entries.length) return "No information collected";

    return entries
      .map(([key, val]) => `${key}: ${
        typeof val === "object"
          ? JSON.stringify(val)
          : String(val ?? "Not provided")
      }`)
      .join("\n");
  }

  return String(value);
}

function Status({ value }) {
  const status = String(value || "Unknown");

  const color =
    /urgent|high|pending|requested|escalated/i.test(status)
      ? "#dc2626"
      : /completed|resolved|paid|success|accepted|cancelled/i.test(status)
      ? "#15803d"
      : /assigned|progress/i.test(status)
      ? "#d97706"
      : "#2563eb";

  return (
    <span
      style={{
        color,
        background: `${color}15`,
        padding: "5px 10px",
        borderRadius: 20,
        fontSize: 12,
        fontWeight: 600,
        display: "inline-block",
      }}
    >
      {status}
    </span>
  );
}

function Section({ title, children }) {
  return (
    <section style={styles.section}>
      <h3 style={styles.heading}>{title}</h3>
      {children}
    </section>
  );
}

function Empty({ children }) {
  return (
    <p style={{ color: "#64748b", fontSize: 14 }}>
      {children}
    </p>
  );
}

function App({ token, onLogout }) {
  const [dashboard, setDashboard] = useState({});
  const [conversations, setConversations] = useState([]);
  const [patients, setPatients] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [escalations, setEscalations] = useState([]);
  const [activities, setActivities] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState({});
  const [handoffSummaries, setHandoffSummaries] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState([]);
  const [lastUpdated, setLastUpdated] = useState("");

  const loadData = useCallback(async () => {
    const errors = [];

    const fetchData = async (name, url) => {
      try {
        const response = await fetch(url, {
  headers: {
    Authorization: `Bearer ${token}`,
  },
});

        if (!response.ok) {
          throw new Error(`${name}: HTTP ${response.status}`);
        }

        return await response.json();
      } catch (err) {
        errors.push(err.message);
        return null;
      }
    };

    const [
      dashboardData,
      conversationData,
      patientData,
      appointmentData,
      escalationData,
      auditData,
      notificationData,
      departmentData,
      doctorData,
    ] = await Promise.all([
      fetchData("Dashboard", API.dashboard),
      fetchData("Conversations", API.conversations),
      fetchData("Patients", API.patients),
      fetchData("Appointments", API.appointments),
      fetchData("Escalations", API.escalations),
      fetchData("Audit logs", API.audit),
      fetchData("Notifications", API.notifications),
      fetchData("Departments", API.departments),
      fetchData("Doctors", API.doctors),
    ]);

    if (dashboardData) {
      setDashboard(dashboardData);
    }

    if (conversationData) {
      setConversations(
        getList(conversationData, ["conversations", "data"])
      );
    }

    if (patientData) {
      setPatients(
        getList(patientData, ["patients", "data"])
      );
    }

    if (appointmentData) {
      setAppointments(
        getList(appointmentData, ["appointments", "data"])
      );
    }

    const escalationList = escalationData
      ? getList(escalationData, ["escalations", "data"])
      : null;

    if (escalationList) {
      setEscalations(escalationList);

      const summaryResults = await Promise.all(
        escalationList.map(async (item) => {
          try {
            const response = await fetch(
  `/api/hospital/escalations/${item.id}/handoff-summary`,
  {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }
);

            if (!response.ok) {
              throw new Error(`Summary unavailable for ${item.id}`);
            }

            const summary = await response.json();

            return [item.id, summary];
          } catch {
            return [item.id, null];
          }
        })
      );

      setHandoffSummaries(
        Object.fromEntries(summaryResults)
      );
    }

    if (auditData) {
      setActivities(
        getList(auditData, [
          "audit_logs",
          "logs",
          "data",
        ])
      );
    }

    if (notificationData) {
      setNotifications(
        getList(notificationData, [
          "notifications",
          "data",
        ])
      );
    }

    if (departmentData) {
      setDepartments(
        getList(departmentData, [
          "departments",
          "data",
        ])
      );
    }

    if (doctorData) {
      setDoctors(doctorData.doctors || {});
    }

    setError(errors);
    setLastUpdated(new Date().toLocaleTimeString());
    setLoading(false);
  }, [token]);

  useEffect(() => {
    loadData();

    const timer = setInterval(loadData, 10000);

    return () => clearInterval(timer);
  }, [loadData]);

  const activeCalls = conversations.filter(
    item =>
      String(item.status).toLowerCase() === "active"
  );

  const urgentEscalations = escalations.filter(
    item =>
      ["urgent", "high"].includes(
        String(item.priority || "").toLowerCase()
      ) &&
      String(item.status || "").toLowerCase() !== "resolved"
  );

  const pendingHandoffs = escalations.filter(
    item =>
      ["requested", "accepted"].includes(
        String(item.handoff_status || "").toLowerCase()
      ) &&
      String(item.status || "").toLowerCase() !== "resolved"
  );

  const toolActivities = activities.filter(activity => {
    const action = String(
      activity.action || ""
    ).toLowerCase();

    return /patient|appointment|doctor|availability|queue|journey|escalation|notification|billing|report|conversation|safety|handoff/.test(
      action
    );
  });

  const unreadNotifications = notifications.filter(
    item =>
      String(item.status || "").toLowerCase() === "unread"
  );

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={{ margin: 0, fontSize: 25 }}>
            MediConnect AI
          </h1>

          <p
            style={{
              margin: "6px 0 0",
              color: "#cbd5e1",
            }}
          >
            Hospital Supervisor Dashboard
          </p>
        </div>

        <button
  onClick={onLogout}
  style={{
    ...styles.refreshButton,
    background: "#dc2626",
    marginLeft: "10px"
  }}
>
  Logout
</button>
      </header>

      <main style={styles.main}>
        <div style={styles.topRow}>
          <div>
            <h2 style={{ margin: 0 }}>
              Overview
            </h2>

            <p
              style={{
                color: "#64748b",
                fontSize: 13,
              }}
            >
              Monitor hospital receptionist activity
            </p>
          </div>

          <p
            style={{
              color: "#64748b",
              fontSize: 12,
            }}
          >
            Last updated: {lastUpdated || "Loading..."}
          </p>
        </div>

        {error.length > 0 && (
          <div style={styles.errorBox}>
            <strong>
              Some dashboard data could not be loaded:
            </strong>

            {error.map((item, index) => (
              <div key={index}>{item}</div>
            ))}
          </div>
        )}

        {loading && <p>Loading dashboard...</p>}

        {/* OVERVIEW CARDS */}

        <div style={styles.cards}>
          {[
            [
              "Total Patients",
              dashboard.total_patients ?? patients.length,
            ],
            [
              "Appointments",
              dashboard.total_appointments ?? appointments.length,
            ],
            [
              "Active Calls",
              dashboard.active_conversations ?? activeCalls.length,
            ],
            [
              "Completed Calls",
              dashboard.completed_conversations ?? 0,
            ],
            [
              "Pending Escalations",
              dashboard.pending_escalations ?? 0,
            ],
            [
              "Urgent Alerts",
              dashboard.urgent_escalations ?? urgentEscalations.length,
            ],
            [
              "Pending Handoffs",
              pendingHandoffs.length,
            ],
            [
              "Unread Notifications",
              unreadNotifications.length,
            ],
          ].map(([label, value]) => (
            <div key={label} style={styles.card}>
              <p style={styles.cardLabel}>{label}</p>
              <h2 style={styles.cardValue}>{value}</h2>
            </div>
          ))}
        </div>

        {/* HOSPITAL INFORMATION */}

        <Section title="Hospital Information - Departments & Doctors">
          {departments.length === 0 ? (
            <Empty>
              No department information available.
            </Empty>
          ) : (
            <div style={styles.departmentGrid}>
              {departments.map((department) => {
                const departmentDoctors =
                  doctors[department] || [];

                return (
                  <div
                    key={department}
                    style={styles.departmentCard}
                  >
                    <h4 style={styles.departmentTitle}>
                      {department}
                    </h4>

                    {departmentDoctors.length === 0 ? (
                      <Empty>
                        No doctors listed for this department.
                      </Empty>
                    ) : (
                      <ul style={styles.doctorList}>
                        {departmentDoctors.map(
                          (doctor, index) => (
                            <li
                              key={`${department}-${doctor}-${index}`}
                            >
                              {doctor}
                            </li>
                          )
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        {/* LIVE CONVERSATIONS */}

        <Section title="Live Conversation Monitoring">
          {activeCalls.length === 0 ? (
            <Empty>
              No active conversations right now.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Session ID",
                      "Patient ID",
                      "Status",
                      "Started",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {activeCalls.map((call, index) => (
                    <tr
                      key={call.id || call.session_id || index}
                    >
                      <td style={styles.cell}>
                        {call.session_id || call.id || "—"}
                      </td>

                      <td style={styles.cell}>
                        {call.patient_id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        <Status value={call.status} />
                      </td>

                      <td style={styles.cell}>
                        {formatDate(call.started_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* PATIENT INFORMATION */}

        <Section title="Patient Information">
          {patients.length === 0 ? (
            <Empty>
              No patient records available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Patient ID",
                      "Name",
                      "Phone",
                      "Registered",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {patients.map((patient, index) => (
                    <tr key={patient.id || index}>
                      <td style={styles.cell}>
                        {patient.id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {patient.name || "—"}
                      </td>

                      <td style={styles.cell}>
                        {patient.phone || "—"}
                      </td>

                      <td style={styles.cell}>
                        {formatDate(patient.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* APPOINTMENT INFORMATION */}

        <Section title="Appointment Details">
          {appointments.length === 0 ? (
            <Empty>
              No appointment records available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Appointment ID",
                      "Patient",
                      "Patient ID",
                      "Doctor",
                      "Department",
                      "Date",
                      "Time",
                      "Status",
                    ].map((heading) => (
                      <th key={heading} style={styles.cell}>
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {appointments.map((appointment, index) => (
                    <tr key={appointment.id || index}>
                      <td style={styles.cell}>
                        {appointment.id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.patient_name || "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.patient_id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.doctor_name || "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.department || "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.appointment_date || "—"}
                      </td>

                      <td style={styles.cell}>
                        {appointment.appointment_time || "—"}
                      </td>

                      <td style={styles.cell}>
                        <Status value={appointment.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* ESCALATION ALERTS */}

        <Section title="Escalation Alerts">
          {escalations.length === 0 ? (
            <Empty>
              No escalation records available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "ID",
                      "Patient",
                      "Reason",
                      "Priority",
                      "Urgency",
                      "Status",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {escalations.map((item, index) => (
                    <tr key={item.id || index}>
                      <td style={styles.cell}>
                        {item.id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {item.patient_name ||
                          item.patient_id ||
                          "—"}
                      </td>

                      <td style={styles.cell}>
                        {item.reason || "—"}
                      </td>

                      <td style={styles.cell}>
                        <Status value={item.priority} />
                      </td>

                      <td style={styles.cell}>
                        <Status
                          value={item.urgency_level || "Not set"}
                        />
                      </td>

                      <td style={styles.cell}>
                        <Status value={item.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* HUMAN HANDOFF MONITORING */}

        <Section title="Human Handoff Monitoring">
          {escalations.length === 0 ? (
            <Empty>
              No handoff records available.
            </Empty>
          ) : (
            <div style={styles.handoffGrid}>
              {escalations.map((item) => {
                const summary =
                  handoffSummaries[item.id] || {};

                const collected =
                  summary.collected_information ??
                  item.collected_information ??
                  {};

                return (
                  <div
                    key={item.id}
                    style={styles.handoffCard}
                  >
                    <div style={styles.handoffHeader}>
                      <strong>
                        Escalation #{item.id}
                      </strong>

                      <Status
                        value={
                          item.handoff_status || "Not Required"
                        }
                      />
                    </div>

                    <p>
                      <strong>Patient:</strong>{" "}
                      {item.patient_name || "Not available"}
                    </p>

                    <p>
                      <strong>Patient ID:</strong>{" "}
                      {item.patient_id ?? "—"}
                    </p>

                    <p>
                      <strong>Phone:</strong>{" "}
                      {item.patient_phone || "Not available"}
                    </p>

                    <p>
                      <strong>Priority:</strong>{" "}
                      <Status value={item.priority} />
                    </p>

                    <p>
                      <strong>Urgency:</strong>{" "}
                      <Status
                        value={
                          summary.urgency_level ||
                          item.urgency_level ||
                          "Not set"
                        }
                      />
                    </p>

                    <p>
                      <strong>Assigned Staff:</strong>{" "}
                      {item.assigned_staff_name ||
                        "Not assigned"}
                    </p>

                    <p>
                      <strong>Staff ID:</strong>{" "}
                      {item.assigned_staff_id ||
                        "Not assigned"}
                    </p>

                    <p>
                      <strong>Reason:</strong>{" "}
                      {item.reason || "Not available"}
                    </p>

                    <div style={styles.infoBox}>
                      <strong>Handoff Summary</strong>

                      <p>
                        {summary.handoff_summary ||
                          item.handoff_summary ||
                          "No handoff summary saved yet."}
                      </p>
                    </div>

                    <div style={styles.infoBox}>
                      <strong>
                        Collected Patient Information
                      </strong>

                      <pre style={styles.pre}>
                        {displayInformation(collected)}
                      </pre>
                    </div>

                    <p style={styles.smallText}>
                      Created: {formatDate(item.created_at)}
                    </p>

                    <p style={styles.smallText}>
                      Last handoff update:{" "}
                      {formatDate(item.handoff_updated_at)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        {/* STAFF NOTIFICATIONS */}

        <Section title="Staff Notifications">
          {notifications.length === 0 ? (
            <Empty>
              No staff notifications available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "ID",
                      "Patient",
                      "Escalation",
                      "Message",
                      "Priority",
                      "Status",
                      "Created",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {notifications.map((item, index) => (
                    <tr key={item.id || index}>
                      <td style={styles.cell}>
                        {item.id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {item.patient_name ||
                          item.patient_id ||
                          "—"}
                      </td>

                      <td style={styles.cell}>
                        {item.escalation_id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        {item.message || "—"}
                      </td>

                      <td style={styles.cell}>
                        <Status value={item.priority} />
                      </td>

                      <td style={styles.cell}>
                        <Status value={item.status} />
                      </td>

                      <td style={styles.cell}>
                        {formatDate(item.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* CALL HISTORY */}

        <Section title="Call History">
          {conversations.length === 0 ? (
            <Empty>
              No conversation history available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Session ID",
                      "Patient ID",
                      "Status",
                      "Date",
                      "Summary",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {conversations.map((call, index) => (
                    <tr
                      key={call.id || call.session_id || index}
                    >
                      <td style={styles.cell}>
                        {call.session_id || call.id || "—"}
                      </td>

                      <td style={styles.cell}>
                        {call.patient_id ?? "—"}
                      </td>

                      <td style={styles.cell}>
                        <Status value={call.status} />
                      </td>

                      <td style={styles.cell}>
                        {formatDate(
                          call.started_at || call.created_at
                        )}
                      </td>

                      <td style={styles.cell}>
                        {call.summary || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* TOOL ACTIVITY */}

        <Section title="Tool-Call / API Activity Monitor">
          <p style={styles.description}>
            Backend operations recorded in the audit log.
            These are API activities, not a live trace of
            voice-AI tool calls.
          </p>

          <h2 style={{ color: "#172554" }}>
            {toolActivities.length}{" "}
            <span
              style={{
                fontSize: 13,
                fontWeight: 400,
                color: "#64748b",
              }}
            >
              recorded tool-related activities
            </span>
          </h2>

          {toolActivities.length === 0 ? (
            <Empty>
              No tool-related activities recorded yet.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Operation",
                      "Details",
                      "Time",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {toolActivities
                    .slice(0, 20)
                    .map((activity, index) => (
                      <tr key={activity.id || index}>
                        <td style={styles.cell}>
                          <Status value={activity.action} />
                        </td>

                        <td style={styles.cell}>
                          {activity.details || "—"}
                        </td>

                        <td style={styles.cell}>
                          {formatDate(activity.created_at)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* SYSTEM ACTIVITIES */}

        <Section title="Recent System Activities">
          {activities.length === 0 ? (
            <Empty>
              No recent activities available.
            </Empty>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[
                      "Action",
                      "Details",
                      "Time",
                    ].map(x => (
                      <th key={x} style={styles.cell}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {activities
                    .slice(0, 10)
                    .map((activity, index) => (
                      <tr key={activity.id || index}>
                        <td style={styles.cell}>
                          {activity.action || "—"}
                        </td>

                        <td style={styles.cell}>
                          {activity.details || "—"}
                        </td>

                        <td style={styles.cell}>
                          {formatDate(activity.created_at)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <p style={styles.footer}>
          MediConnect AI • Supervisor Monitoring System
        </p>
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
    padding: "25px 5%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 16,
    boxShadow: "0 4px 18px rgba(16,42,42,0.16)",
  },

  refreshButton: {
    background: "#20C7B7",
    color: "#102A2A",
    border: "none",
    padding: "11px 21px",
    borderRadius: 9,
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 13,
    boxShadow: "0 3px 10px rgba(32,199,183,0.2)",
  },

  main: {
    padding: "30px 5%",
    maxWidth: 1550,
    margin: "auto",
  },

  topRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    marginBottom: 22,
  },

  errorBox: {
    background: "#FFF0EE",
    color: "#A12D24",
    padding: 16,
    borderRadius: 10,
    border: "1px solid #F5C6C0",
    marginBottom: 20,
    fontSize: 13,
    lineHeight: 1.7,
  },

  cards: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: 17,
    marginBottom: 30,
  },

  card: {
    background: "#FFFFFF",
    padding: "22px 20px",
    borderRadius: 14,
    boxShadow: "0 4px 15px rgba(16,42,42,0.06)",
    border: "1px solid #D7E9E5",
    borderTop: "4px solid #20C7B7",
  },

  cardLabel: {
    color: "#647C7A",
    margin: 0,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1.5,
  },

  cardValue: {
    fontSize: 32,
    fontWeight: 750,
    margin: "13px 0 0",
    color: "#164E52",
  },

  section: {
    background: "#FFFFFF",
    padding: 23,
    borderRadius: 15,
    border: "1px solid #D7E9E5",
    marginBottom: 23,
    overflowX: "auto",
    boxShadow: "0 3px 14px rgba(16,42,42,0.045)",
  },

  heading: {
    fontSize: 18,
    fontWeight: 750,
    margin: "0 0 19px",
    paddingBottom: 13,
    color: "#164E52",
    borderBottom: "2px solid #E7F5F2",
  },

  tableWrapper: {
    width: "100%",
    overflowX: "auto",
    borderRadius: 9,
  },

  table: {
    width: "100%",
    borderCollapse: "collapse",
    textAlign: "left",
    minWidth: 650,
    background: "#FFFFFF",
  },

  cell: {
    padding: "14px 12px",
    borderBottom: "1px solid #E5EFEC",
    fontSize: 13,
    verticalAlign: "top",
    lineHeight: 1.6,
  },

  departmentGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: 17,
  },

  departmentCard: {
    background: "#F3F8F7",
    border: "1px solid #D7E9E5",
    borderRadius: 12,
    padding: 19,
    borderLeft: "4px solid #20C7B7",
  },

  departmentTitle: {
    margin: "0 0 12px",
    color: "#164E52",
    fontSize: 16,
    fontWeight: 700,
  },

  doctorList: {
    margin: 0,
    paddingLeft: 20,
    color: "#496663",
    lineHeight: 2,
    fontSize: 14,
  },

  handoffGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
    gap: 18,
  },

  handoffCard: {
    border: "1px solid #D7E9E5",
    borderRadius: 12,
    padding: 19,
    background: "#F8FBFA",
    overflowWrap: "anywhere",
    lineHeight: 1.65,
  },

  handoffHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 15,
    paddingBottom: 12,
    borderBottom: "1px solid #D7E9E5",
    color: "#164E52",
  },

  infoBox: {
    background: "#E7F5F2",
    border: "1px solid #CDE8E2",
    borderRadius: 9,
    padding: 14,
    marginTop: 13,
    fontSize: 13,
    color: "#183B3B",
    lineHeight: 1.7,
  },

  pre: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontFamily: "inherit",
    fontSize: 13,
    color: "#496663",
    lineHeight: 1.7,
  },

  smallText: {
    fontSize: 12,
    color: "#647C7A",
    marginTop: 12,
  },

  description: {
    color: "#647C7A",
    fontSize: 13,
    lineHeight: 1.7,
  },

  footer: {
    textAlign: "center",
    color: "#647C7A",
    fontSize: 12,
    padding: "22px 0 10px",
    borderTop: "1px solid #D7E9E5",
    marginTop: 28,
  },
};
export default App;