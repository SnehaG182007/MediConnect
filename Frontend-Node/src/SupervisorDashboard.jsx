import { useEffect, useState, useCallback } from "react";
import { apiUrl } from "./api.js";
import { BrandMark, LogoutIcon, RefreshIcon } from "./icons.jsx";
import "./DashboardShell.css";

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
  staff: "/api/hospital/supervisor/staff",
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
    : date.toLocaleString("en-IN");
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
      .map(
        ([key, val]) =>
          `${key}: ${
            typeof val === "object"
              ? JSON.stringify(val)
              : String(val ?? "Not provided")
          }`
      )
      .join("\n");
  }
  return String(value);
}

function Status({ value }) {
  const status = String(value || "Unknown");
  const cls = /urgent|high|pending|requested|escalated|unread/i.test(status)
    ? "mc-badge mc-badge-danger"
    : /completed|resolved|paid|success|accepted|active/i.test(status)
      ? "mc-badge mc-badge-success"
      : /assigned|progress|cancelled/i.test(status)
        ? "mc-badge mc-badge-warning"
        : "mc-badge mc-badge-info";

  return <span className={cls}>{status}</span>;
}

function Section({ title, children }) {
  return (
    <section className="mc-panel">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Empty({ children }) {
  return <p className="mc-empty">{children}</p>;
}

function SupervisorDashboard({ token, user, onLogout }) {
  const [dashboard, setDashboard] = useState({});
  const [conversations, setConversations] = useState([]);
  const [patients, setPatients] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [escalations, setEscalations] = useState([]);
  const [activities, setActivities] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState({});
  const [staffList, setStaffList] = useState([]);
  const [handoffSummaries, setHandoffSummaries] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState([]);
  const [notice, setNotice] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [activeTab, setActiveTab] = useState("Overview");

  // Create staff form
  const [newStaff, setNewStaff] = useState({
    username: "",
    display_name: "",
    department: "",
    doctor_name: "",
    password: "",
  });
  const [creatingStaff, setCreatingStaff] = useState(false);

  const loadData = useCallback(async () => {
    const errors = [];

    const fetchData = async (name, path) => {
      try {
        const response = await fetch(apiUrl(path), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (response.status === 401) {
          onLogout();
          throw new Error("Session expired.");
        }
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
      staffData,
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
      fetchData("Staff", API.staff),
    ]);

    if (dashboardData) setDashboard(dashboardData);
    if (conversationData) {
      setConversations(getList(conversationData, ["conversations", "data"]));
    }
    if (patientData) setPatients(getList(patientData, ["patients", "data"]));
    if (appointmentData) {
      setAppointments(getList(appointmentData, ["appointments", "data"]));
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
              apiUrl(`/api/hospital/escalations/${item.id}/handoff-summary`),
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (!response.ok) throw new Error();
            const summary = await response.json();
            return [item.id, summary];
          } catch {
            return [item.id, null];
          }
        })
      );
      setHandoffSummaries(Object.fromEntries(summaryResults));
    }

    if (auditData) {
      setActivities(getList(auditData, ["audit_logs", "logs", "data"]));
    }
    if (notificationData) {
      setNotifications(getList(notificationData, ["notifications", "data"]));
    }
    if (departmentData) {
      const deptList = getList(departmentData, ["departments", "data"]);
      setDepartments(deptList);
    }
    if (doctorData) setDoctors(doctorData.doctors || {});
    if (staffData) setStaffList(getList(staffData, ["staff", "data"]));

    setError(errors);
    setLastUpdated(new Date().toLocaleTimeString());
    setLoading(false);
  }, [onLogout, token]);

  useEffect(() => {
    const initial = setTimeout(() => {
      loadData();
    }, 0);
    const timer = setInterval(loadData, 15000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [loadData]);

  const handleCreateStaff = async (event) => {
    event.preventDefault();
    setNotice("");
    setCreatingStaff(true);
    try {
      const response = await fetch(apiUrl(API.staff), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(newStaff),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to create staff account.");
      }
      setNotice("Staff account created successfully.");
      setNewStaff({
        username: "",
        display_name: "",
        department: "",
        doctor_name: "",
        password: "",
      });
      await loadData();
    } catch (err) {
      setError([err.message]);
    } finally {
      setCreatingStaff(false);
    }
  };

  const handleToggleStaff = async (member) => {
    try {
      const response = await fetch(apiUrl(`${API.staff}/${member.id}/status`), {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ active: !member.active }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to update staff status.");
      }
      setNotice(`Updated status for ${member.display_name}.`);
      await loadData();
    } catch (err) {
      setError([err.message]);
    }
  };

  const activeCalls = conversations.filter(
    (item) => String(item.status).toLowerCase() === "active"
  );

  const urgentEscalations = escalations.filter(
    (item) =>
      ["urgent", "high"].includes(String(item.priority || "").toLowerCase()) &&
      String(item.status || "").toLowerCase() !== "resolved"
  );

  const pendingHandoffs = escalations.filter(
    (item) =>
      ["requested", "accepted"].includes(
        String(item.handoff_status || "").toLowerCase()
      ) && String(item.status || "").toLowerCase() !== "resolved"
  );

  const toolActivities = activities.filter((activity) =>
    /patient|appointment|doctor|availability|queue|journey|escalation|notification|billing|report|conversation|safety|handoff/.test(
      String(activity.action || "").toLowerCase()
    )
  );

  const unreadNotifications = notifications.filter(
    (item) => String(item.status || "").toLowerCase() === "unread"
  );

  const tabs = [
    "Overview",
    "Appointments",
    "Patients",
    "Escalations",
    "Conversations",
    "Staff",
    "Audit",
  ];

  return (
    <div className="mc-portal">
      <header className="mc-portal-header">
        <div className="mc-portal-brand">
          <div className="mc-portal-brand-mark">
            <BrandMark size={20} />
          </div>
          <div>
            <h1>MediConnect AI</h1>
            <p>
              Supervisor Command Center
              {user?.display_name ? ` · ${user.display_name}` : ""}
            </p>
          </div>
        </div>

        <div className="mc-portal-header-actions">
          <button
            type="button"
            className="mc-btn-ghost"
            onClick={loadData}
            disabled={loading}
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
        <nav className="mc-portal-tabs" aria-label="Supervisor dashboard sections">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`mc-portal-tab ${activeTab === tab ? "active" : ""}`}
            >
              {tab}
            </button>
          ))}
        </nav>

        <div className="mc-portal-heading">
          <div>
            <h2>{activeTab}</h2>
            <p>Monitor live hospital activity, escalations, and AI operations.</p>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--mc-text-subtle)" }}>
            Last updated: {lastUpdated || "Loading..."}
          </p>
        </div>

        {notice && (
          <div className="mc-alert mc-alert-success" role="status">
            {notice}
          </div>
        )}

        {error.length > 0 && (
          <div className="mc-alert mc-alert-error" role="alert">
            <strong>Some dashboard data could not be loaded:</strong>
            {error.map((item, idx) => (
              <div key={idx}>{item}</div>
            ))}
          </div>
        )}

        {loading && <div className="mc-panel">Loading supervisor dashboard...</div>}

        <div className="mc-animate-in">
          {/* OVERVIEW */}
          {activeTab === "Overview" && (
            <>
              <div className="mc-stat-grid">
                {[
                  ["Total Patients", dashboard.total_patients ?? patients.length],
                  ["Appointments", dashboard.total_appointments ?? appointments.length],
                  ["Active Calls", dashboard.active_conversations ?? activeCalls.length],
                  ["Completed Calls", dashboard.completed_conversations ?? 0],
                  ["Pending Escalations", dashboard.pending_escalations ?? 0],
                  ["Urgent Alerts", dashboard.urgent_escalations ?? urgentEscalations.length],
                  ["Pending Handoffs", pendingHandoffs.length],
                  ["Unread Notifications", unreadNotifications.length],
                ].map(([label, value]) => (
                  <div key={label} className="mc-stat-card">
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>

              <Section title="Hospital Information — Departments & Doctors">
                {departments.length === 0 ? (
                  <Empty>No department information available.</Empty>
                ) : (
                  <div className="mc-card-grid">
                    {departments.map((department) => {
                      const departmentDoctors = doctors[department] || [];
                      return (
                        <div key={department} className="mc-sub-card">
                          <h4>{department}</h4>
                          {departmentDoctors.length === 0 ? (
                            <Empty>No doctors listed.</Empty>
                          ) : (
                            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9, fontSize: 13.5, color: "var(--mc-text-muted)" }}>
                              {departmentDoctors.map((doctor, idx) => (
                                <li key={`${department}-${doctor}-${idx}`}>{doctor}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>

              <Section title="Staff Notifications">
                {notifications.length === 0 ? (
                  <Empty>No staff notifications available.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Patient</th>
                          <th>Escalation</th>
                          <th>Message</th>
                          <th>Priority</th>
                          <th>Status</th>
                          <th>Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {notifications.map((item, idx) => (
                          <tr key={item.id || idx}>
                            <td>#{item.id ?? "—"}</td>
                            <td>{item.patient_name || item.patient_id || "—"}</td>
                            <td>{item.escalation_id ?? "—"}</td>
                            <td>{item.message || "—"}</td>
                            <td><Status value={item.priority} /></td>
                            <td><Status value={item.status} /></td>
                            <td>{formatDate(item.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </>
          )}

          {/* APPOINTMENTS */}
          {activeTab === "Appointments" && (
            <Section title="Appointment Details">
              {appointments.length === 0 ? (
                <Empty>No appointment records available.</Empty>
              ) : (
                <div className="mc-table-wrap">
                  <table className="mc-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Patient</th>
                        <th>Patient ID</th>
                        <th>Doctor</th>
                        <th>Department</th>
                        <th>Date</th>
                        <th>Time</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {appointments.map((appt, idx) => (
                        <tr key={appt.id || idx}>
                          <td>#{appt.id ?? "—"}</td>
                          <td><strong>{appt.patient_name || "—"}</strong></td>
                          <td>#{appt.patient_id ?? "—"}</td>
                          <td>{appt.doctor_name || "—"}</td>
                          <td>{appt.department || "—"}</td>
                          <td>{appt.appointment_date || "—"}</td>
                          <td>{appt.appointment_time || "—"}</td>
                          <td><Status value={appt.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          )}

          {/* PATIENTS */}
          {activeTab === "Patients" && (
            <Section title="Patient Information">
              {patients.length === 0 ? (
                <Empty>No patient records available.</Empty>
              ) : (
                <div className="mc-table-wrap">
                  <table className="mc-table">
                    <thead>
                      <tr>
                        <th>Patient ID</th>
                        <th>Name</th>
                        <th>Phone</th>
                        <th>Registered</th>
                      </tr>
                    </thead>
                    <tbody>
                      {patients.map((patient, idx) => (
                        <tr key={patient.id || idx}>
                          <td>#{patient.id ?? "—"}</td>
                          <td><strong>{patient.name || "—"}</strong></td>
                          <td>{patient.phone || "—"}</td>
                          <td>{formatDate(patient.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          )}

          {/* ESCALATIONS & HANDOFF */}
          {activeTab === "Escalations" && (
            <>
              <Section title="Escalation Alerts">
                {escalations.length === 0 ? (
                  <Empty>No escalation records available.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Patient</th>
                          <th>Reason</th>
                          <th>Priority</th>
                          <th>Urgency</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {escalations.map((item, idx) => (
                          <tr key={item.id || idx}>
                            <td>#{item.id ?? "—"}</td>
                            <td>{item.patient_name || item.patient_id || "—"}</td>
                            <td>{item.reason || "—"}</td>
                            <td><Status value={item.priority} /></td>
                            <td><Status value={item.urgency_level || "Not set"} /></td>
                            <td><Status value={item.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>

              <Section title="Human Handoff Monitoring">
                {escalations.length === 0 ? (
                  <Empty>No handoff records available.</Empty>
                ) : (
                  <div className="mc-card-grid">
                    {escalations.map((item) => {
                      const summary = handoffSummaries[item.id] || {};
                      const collected =
                        summary.collected_information ??
                        item.collected_information ??
                        {};

                      return (
                        <div key={item.id} className="mc-sub-card">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
                            <h4 style={{ margin: 0 }}>Escalation #{item.id}</h4>
                            <Status value={item.handoff_status || "Not Required"} />
                          </div>
                          <p style={{ fontSize: 13, margin: "4px 0" }}>
                            <strong>Patient:</strong> {item.patient_name || "Not available"} (#{item.patient_id ?? "—"})
                          </p>
                          <p style={{ fontSize: 13, margin: "4px 0" }}>
                            <strong>Phone:</strong> {item.patient_phone || "Not available"}
                          </p>
                          <p style={{ fontSize: 13, margin: "4px 0" }}>
                            <strong>Assigned Staff:</strong> {item.assigned_staff_name || "Not assigned"}
                          </p>
                          <p style={{ fontSize: 13, margin: "4px 0" }}>
                            <strong>Reason:</strong> {item.reason || "Not available"}
                          </p>
                          <div style={{ marginTop: 10, padding: 10, borderRadius: 9, background: "#ffffff", border: "1px solid var(--mc-border)", fontSize: 12.5 }}>
                            <strong>Handoff Summary</strong>
                            <p style={{ margin: "4px 0 0", color: "var(--mc-text-muted)" }}>
                              {summary.handoff_summary || item.handoff_summary || "No handoff summary saved yet."}
                            </p>
                          </div>
                          <div style={{ marginTop: 8, padding: 10, borderRadius: 9, background: "#ffffff", border: "1px solid var(--mc-border)", fontSize: 12.5 }}>
                            <strong>Collected Information</strong>
                            <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", fontFamily: "inherit", color: "var(--mc-text-muted)" }}>
                              {displayInformation(collected)}
                            </pre>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>
            </>
          )}

          {/* CONVERSATIONS */}
          {activeTab === "Conversations" && (
            <>
              <Section title="Live Conversation Monitoring">
                {activeCalls.length === 0 ? (
                  <Empty>No active conversations right now.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>Session ID</th>
                          <th>Patient ID</th>
                          <th>Status</th>
                          <th>Started</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeCalls.map((call, idx) => (
                          <tr key={call.id || call.session_id || idx}>
                            <td>{call.session_id || call.id || "—"}</td>
                            <td>{call.patient_id ?? "—"}</td>
                            <td><Status value={call.status} /></td>
                            <td>{formatDate(call.started_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>

              <Section title="Call History">
                {conversations.length === 0 ? (
                  <Empty>No conversation history available.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>Session ID</th>
                          <th>Patient ID</th>
                          <th>Status</th>
                          <th>Date</th>
                          <th>Summary</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conversations.map((call, idx) => (
                          <tr key={call.id || call.session_id || idx}>
                            <td>{call.session_id || call.id || "—"}</td>
                            <td>{call.patient_id ?? "—"}</td>
                            <td><Status value={call.status} /></td>
                            <td>{formatDate(call.started_at || call.created_at)}</td>
                            <td>{call.summary || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </>
          )}

          {/* STAFF MANAGEMENT */}
          {activeTab === "Staff" && (
            <>
              <Section title="Create Staff Account">
                <form onSubmit={handleCreateStaff}>
                  <div className="mc-form-grid">
                    <div>
                      <label htmlFor="staff-username">Username</label>
                      <input
                        id="staff-username"
                        required
                        minLength={3}
                        maxLength={40}
                        value={newStaff.username}
                        onChange={(e) => setNewStaff((s) => ({ ...s, username: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label htmlFor="staff-name">Display Name</label>
                      <input
                        id="staff-name"
                        required
                        value={newStaff.display_name}
                        onChange={(e) => setNewStaff((s) => ({ ...s, display_name: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label htmlFor="staff-dept">Department</label>
                      <select
                        id="staff-dept"
                        required
                        value={newStaff.department}
                        onChange={(e) => setNewStaff((s) => ({ ...s, department: e.target.value }))}
                      >
                        <option value="">Select department</option>
                        {departments.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="staff-doc">Doctor Name (optional)</label>
                      <input
                        id="staff-doc"
                        value={newStaff.doctor_name}
                        onChange={(e) => setNewStaff((s) => ({ ...s, doctor_name: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label htmlFor="staff-pw">Password (12+ chars)</label>
                      <input
                        id="staff-pw"
                        type="password"
                        required
                        minLength={12}
                        value={newStaff.password}
                        onChange={(e) => setNewStaff((s) => ({ ...s, password: e.target.value }))}
                      />
                    </div>
                  </div>
                  <button type="submit" className="mc-btn-navy" disabled={creatingStaff}>
                    {creatingStaff ? "Creating..." : "Create Staff Account"}
                  </button>
                </form>
              </Section>

              <Section title="Hospital Staff Accounts">
                {staffList.length === 0 ? (
                  <Empty>No staff accounts found.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Name</th>
                          <th>Username</th>
                          <th>Department</th>
                          <th>Doctor</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {staffList.map((member) => (
                          <tr key={member.id}>
                            <td>#{member.id}</td>
                            <td><strong>{member.display_name}</strong></td>
                            <td>{member.username}</td>
                            <td>{member.department || "—"}</td>
                            <td>{member.doctor_name || "—"}</td>
                            <td>
                              <Status value={member.active ? "Active" : "Inactive"} />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="mc-portal-tab"
                                onClick={() => handleToggleStaff(member)}
                              >
                                {member.active ? "Deactivate" : "Activate"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </>
          )}

          {/* AUDIT */}
          {activeTab === "Audit" && (
            <>
              <Section title="Tool-Call / API Activity Monitor">
                <p className="mc-empty" style={{ paddingTop: 0 }}>
                  Backend operations recorded in the audit log ({toolActivities.length} total).
                </p>
                {toolActivities.length === 0 ? (
                  <Empty>No tool-related activities recorded yet.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>Operation</th>
                          <th>Details</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {toolActivities.slice(0, 25).map((activity, idx) => (
                          <tr key={activity.id || idx}>
                            <td><Status value={activity.action} /></td>
                            <td>{activity.details || "—"}</td>
                            <td>{formatDate(activity.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>

              <Section title="Recent System Activities">
                {activities.length === 0 ? (
                  <Empty>No recent activities available.</Empty>
                ) : (
                  <div className="mc-table-wrap">
                    <table className="mc-table">
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Details</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activities.slice(0, 15).map((activity, idx) => (
                          <tr key={activity.id || idx}>
                            <td>{activity.action || "—"}</td>
                            <td>{activity.details || "—"}</td>
                            <td>{formatDate(activity.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </>
          )}
        </div>
      </main>

      <footer className="mc-portal-footer">
        MediConnect AI · Supervisor Monitoring &amp; Operations System
      </footer>
    </div>
  );
}

export default SupervisorDashboard;
