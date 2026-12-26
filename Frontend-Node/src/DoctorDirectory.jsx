import { useEffect, useState } from "react";
import { apiUrl } from "./api.js";

const API = "/api/hospital";

async function getJson(path, token) {
  const response = await fetch(apiUrl(API + path), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error("Request failed");
  return response.json();
}

const button = {
  border: 0, borderRadius: 999, padding: "12px 18px", background: "#0d9488",
  color: "#fff", fontWeight: 700, cursor: "pointer",
};

export default function DoctorDirectory() {
  const [staffToken, setStaffToken] = useState("");
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [slots, setSlots] = useState({});
  const [error, setError] = useState("");

  // Show the button only while a staff account is signed in.
  useEffect(() => {
    let checked = null;
    const check = async () => {
      const token = sessionStorage.getItem("mediconnect_token") || "";
      if (token === checked) return;
      checked = token;
      setOpen(false);
      setData(null);
      setStaffToken("");
      if (!token) return;
      try {
        const me = await getJson("/auth/me", token);
        if (me.user?.role === "staff") setStaffToken(token);
      } catch {
        checked = null;
      }
    };
    check();
    const timer = setInterval(check, 1500);
    return () => clearInterval(timer);
  }, []);

  const load = async () => {
    setOpen(true);
    setError("");
    try {
      const [list, dashboard] = await Promise.all([
        getJson("/api/doctors"),
        getJson("/api/staff/dashboard", staffToken),
      ]);
      setData({
        doctors: list.doctors,
        department: dashboard.department,
        appointments: dashboard.appointments || [],
      });
    } catch {
      setError("Could not load doctors. Close this and try again.");
    }
  };

  const showSlots = async (name, department) => {
    const query = new URLSearchParams({
      doctor_name: name, department, appointment_date: date,
    });
    let text;
    try {
      const result = await getJson(`/api/availability?${query}`);
      text = result.available_slots.join(", ") || "No free slots";
    } catch {
      text = "Could not load slots";
    }
    setSlots((old) => ({ ...old, [name]: `${date}: ${text}` }));
  };

  if (!staffToken) return null;

  if (!open) {
    return (
      <button onClick={load}
        style={{ ...button, position: "fixed", right: 16, bottom: 16, zIndex: 1000 }}>
        All doctors
      </button>
    );
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, overflow: "auto",
      background: "#f1f5f9", color: "#0f172a", padding: 16, textAlign: "left" }}>
      <div style={{ maxWidth: 800, margin: "0 auto" }}>
        <button onClick={() => setOpen(false)} style={button}>Close</button>
        <h2>All doctors</h2>
        <label>
          Date for free slots:{" "}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {error && <p>{error}</p>}
        {!data && !error && <p>Loading...</p>}
        {data && Object.entries(data.doctors).map(([department, names]) => (
          <section key={department}>
            <h3>{department}</h3>
            {names.map((name) => {
              const own = department === data.department;
              const booked = data.appointments.filter((a) => a.doctor_name === name);
              return (
                <div key={name} style={{ background: "#fff", borderRadius: 12,
                  padding: 14, marginBottom: 10 }}>
                  <strong>{name}</strong>
                  <div>Specialization and department: {department}</div>
                  {!own && <div>Appointments are private to that department.</div>}
                  {own && booked.length === 0 && <div>No appointments today.</div>}
                  {own && booked.map((a) => (
                    <div key={a.id}>
                      Today {a.appointment_time}: {a.patient_name} ({a.status})
                    </div>
                  ))}
                  <button onClick={() => showSlots(name, department)}
                    style={{ ...button, padding: "6px 12px", marginTop: 8 }}>
                    Show free slots
                  </button>
                  {slots[name] && <div>{slots[name]}</div>}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
