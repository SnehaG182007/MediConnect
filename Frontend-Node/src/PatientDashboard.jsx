import { useCallback, useEffect, useMemo, useState } from "react";
import { apiUrl } from "./api.js";
import VoiceReceptionist from "./VoiceReceptionist.jsx";
import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BrandMark,
  CalendarIcon,
  CheckCircleIcon,
  ClipboardIcon,
  ClockIcon,
  HomeIcon,
  LogoutIcon,
  MicIcon,
  SparkleIcon,
  StethoscopeIcon,
  UserIcon,
  Waveform,
} from "./icons.jsx";
import "./PatientDashboard.css";

const API = "/api/hospital/api";

const ALL_SLOTS = [
  "09:00 AM",
  "09:30 AM",
  "10:00 AM",
  "10:30 AM",
  "11:00 AM",
  "11:30 AM",
  "02:00 PM",
  "02:30 PM",
  "03:00 PM",
  "03:30 PM",
];

function parseSlotToMinutes(timeStr = "") {
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return 0;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === "AM" && hour === 12) hour = 0;
  if (period === "PM" && hour !== 12) hour += 12;
  return hour * 60 + minute;
}

function formatDate(date) {
  if (!date) return "Not available";
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatTimestamp(ts) {
  if (!ts) return "Not recorded";
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return String(ts);
  return parsed.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function deriveJourneySteps(appointment, journeyRows = [], queueRows = []) {
  const apptJourney = journeyRows.filter(
    (row) => Number(row.appointment_id) === Number(appointment.id)
  );
  const apptQueue = queueRows.find(
    (row) => Number(row.appointment_id) === Number(appointment.id)
  );

  const status = String(appointment.status || "").toLowerCase();
  const isCancelled = status === "cancelled";
  const isConfirmed = status === "confirmed" || status === "completed";
  const isCompleted = status === "completed";
  const hasCheckedIn =
    Boolean(apptQueue) ||
    apptJourney.some((r) => String(r.stage).toLowerCase() === "check-in");
  const wasRescheduled = apptJourney.some((r) =>
    String(r.notes || "").toLowerCase().includes("rescheduled")
  );

  const bookedEvent = apptJourney.find((r) =>
    String(r.notes || "").toLowerCase().includes("booked")
  );
  const checkInEvent = apptJourney.find(
    (r) => String(r.stage).toLowerCase() === "check-in"
  );
  const completedEvent = apptJourney.find(
    (r) => String(r.stage).toLowerCase() === "completed"
  );

  return {
    isCancelled,
    wasRescheduled,
    queueNumber: apptQueue?.queue_number ?? appointment.queue_number ?? null,
    queueStatus: apptQueue?.status ?? appointment.queue_status ?? null,
    steps: [
      {
        label: "Appointment booked",
        done: true,
        state: "done",
        meta: bookedEvent
          ? formatTimestamp(bookedEvent.created_at)
          : appointment.created_at
            ? formatTimestamp(appointment.created_at)
            : "Recorded",
      },
      {
        label: "Appointment confirmed",
        done: isConfirmed,
        state: isCancelled ? "cancelled" : isConfirmed ? "done" : "pending",
        meta: isCancelled
          ? "Cancelled"
          : isConfirmed
            ? "Confirmed"
            : "Awaiting confirmation",
      },
      {
        label: "Patient checked in",
        done: hasCheckedIn,
        state: isCancelled ? "cancelled" : hasCheckedIn ? "done" : "pending",
        meta: checkInEvent
          ? formatTimestamp(checkInEvent.created_at)
          : apptQueue
            ? `Queue #${apptQueue.queue_number} (${apptQueue.status})`
            : isCancelled
              ? "Not applicable"
              : "Not checked in yet",
      },
      {
        label: "Visit completed",
        done: isCompleted,
        state: isCancelled ? "cancelled" : isCompleted ? "done" : "pending",
        meta: completedEvent
          ? formatTimestamp(completedEvent.created_at)
          : isCompleted
            ? "Completed"
            : isCancelled
              ? "Cancelled"
              : "Pending visit",
      },
    ],
  };
}

function PatientDashboard({
  token,
  user,
  onLogout,
  language = "English",
  onLanguageChange,
}) {
  const [appointments, setAppointments] = useState([]);
  const [journeyEntries, setJourneyEntries] = useState([]);
  const [queueEntries, setQueueEntries] = useState([]);
  const [profile, setProfile] = useState(user || {});
  const [profileLoading, setProfileLoading] = useState(false);

  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [bookedSlots, setBookedSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);

  const [activeView, setActiveView] = useState("dashboard");
  const [voiceInitialMode, setVoiceInitialMode] = useState(null);
  const [statusFilter, setStatusFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Manual booking form state
  const [department, setDepartment] = useState("");
  const [doctorName, setDoctorName] = useState("");
  const [appointmentDate, setAppointmentDate] = useState("");
  const [appointmentTime, setAppointmentTime] = useState("");
  const [reviewingBooking, setReviewingBooking] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState(null);

  const [editingAppointment, setEditingAppointment] = useState(null);
  const [selectedAppointmentId, setSelectedAppointmentId] = useState(null);

  const today = new Date().toLocaleDateString("en-CA");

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
        throw new Error("Your session expired. Please sign in again.");
      }

      if (!response.ok || data.success === false) {
        throw new Error(data.error || "Something went wrong.");
      }

      return data;
    },
    [onLogout, token]
  );

  const refreshPatientData = useCallback(async () => {
    const [appointmentData, journeyData] = await Promise.all([
      request("/patient/appointments"),
      request("/patient/journey").catch(() => ({
        journey_entries: [],
        queue_entries: [],
      })),
    ]);
    setAppointments(appointmentData.appointments || []);
    setJourneyEntries(journeyData.journey_entries || []);
    setQueueEntries(journeyData.queue_entries || []);
  }, [request]);

  // Initial load
  useEffect(() => {
    const loadDashboard = async () => {
      setLoading(true);
      setError("");

      try {
        const [appointmentData, departmentData, journeyData] = await Promise.all([
          request("/patient/appointments"),
          request("/departments"),
          request("/patient/journey").catch(() => ({
            journey_entries: [],
            queue_entries: [],
          })),
        ]);

        setAppointments(appointmentData.appointments || []);
        setDepartments(departmentData.departments || []);
        setJourneyEntries(journeyData.journey_entries || []);
        setQueueEntries(journeyData.queue_entries || []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    loadDashboard();
  }, [request]);

  // Load registered patient profile
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const loadProfile = async () => {
      setProfileLoading(true);
      try {
        const response = await fetch(apiUrl("/api/hospital/auth/me"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await response.json();
        if (!response.ok || data.success === false) {
          throw new Error(data.error || "Unable to load patient profile.");
        }
        if (!cancelled) {
          setProfile(data.user || {});
        }
      } catch {
        if (!cancelled) {
          setError("Unable to load patient profile.");
        }
      } finally {
        if (!cancelled) {
          setProfileLoading(false);
        }
      }
    };

    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Load doctors when department changes
  useEffect(() => {
    if (!department || editingAppointment) {
      return;
    }

    let cancelled = false;
    const loadDoctors = async () => {
      try {
        const params = new URLSearchParams({ department });
        const data = await request(`/doctors?${params.toString()}`);
        if (!cancelled) {
          const list = data.doctors || [];
          setDoctors(list);
          setDoctorName((prev) => (list.includes(prev) ? prev : list[0] || ""));
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    };

    loadDoctors();
    return () => {
      cancelled = true;
    };
  }, [department, editingAppointment, request]);

  // Load real slot availability
  useEffect(() => {
    if (!department || !doctorName || !appointmentDate) {
      return;
    }

    let cancelled = false;
    const loadAvailability = async () => {
      setSlotsLoading(true);
      try {
        const params = new URLSearchParams({
          department,
          doctor_name: doctorName,
          appointment_date: appointmentDate,
        });
        const data = await request(`/availability?${params.toString()}`);
        if (!cancelled) {
          setAvailableSlots(data.available_slots || []);
          setBookedSlots(data.booked_slots || []);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setSlotsLoading(false);
      }
    };

    loadAvailability();
    return () => {
      cancelled = true;
    };
  }, [department, doctorName, appointmentDate, request]);

  const resetForm = () => {
    setDepartment("");
    setDoctorName("");
    setAppointmentDate("");
    setAppointmentTime("");
    setAvailableSlots([]);
    setBookedSlots([]);
    setReviewingBooking(false);
    setConfirmedBooking(null);
    setEditingAppointment(null);
  };

  const openBookingChoice = () => {
    resetForm();
    setMessage("");
    setError("");
    setActiveView("booking-choice");
  };

  const openManualBooking = () => {
    resetForm();
    setMessage("");
    setError("");
    setActiveView("booking-manual");
  };

  const openVoiceBooking = () => {
    setMessage("");
    setError("");
    setVoiceInitialMode("booking");
    setActiveView("receptionist");
  };

  const openVoiceReceptionist = () => {
    setMessage("");
    setError("");
    setVoiceInitialMode(null);
    setActiveView("receptionist");
  };

  const openReschedule = (appointment) => {
    setEditingAppointment(appointment);
    setDepartment(appointment.department);
    setDoctors([appointment.doctor_name]);
    setDoctorName(appointment.doctor_name);
    setAppointmentDate("");
    setAppointmentTime("");
    setAvailableSlots([]);
    setBookedSlots([]);
    setReviewingBooking(false);
    setConfirmedBooking(null);
    setMessage("");
    setError("");
    setActiveView("booking-manual");
  };

  const openDetails = (appointment) => {
    setSelectedAppointmentId(appointment.id);
    setActiveView("details");
  };

  const handleConfirmBooking = async () => {
    setSaving(true);
    setError("");
    setMessage("");

    try {
      let data;
      if (editingAppointment) {
        data = await request(
          `/patient/appointments/${editingAppointment.id}/reschedule`,
          {
            method: "PUT",
            body: JSON.stringify({
              appointment_date: appointmentDate,
              appointment_time: appointmentTime,
            }),
          }
        );
      } else {
        data = await request("/patient/appointments", {
          method: "POST",
          body: JSON.stringify({
            department,
            doctor_name: doctorName,
            appointment_date: appointmentDate,
            appointment_time: appointmentTime,
          }),
        });
      }

      await refreshPatientData();

      setConfirmedBooking({
        id: data.appointment_id,
        department: data.department || department,
        doctor_name: data.doctor_name || doctorName,
        appointment_date: data.appointment_date || appointmentDate,
        appointment_time: data.appointment_time || appointmentTime,
        status: data.status || "Booked",
        isReschedule: Boolean(editingAppointment),
      });
      setReviewingBooking(false);
      setMessage(data.message || "Appointment confirmed by the hospital backend.");
    } catch (err) {
      setReviewingBooking(false);
      setError(err.message);
      // Reload slots in case another patient booked the slot simultaneously
      if (department && doctorName && appointmentDate) {
        try {
          const params = new URLSearchParams({
            department,
            doctor_name: doctorName,
            appointment_date: appointmentDate,
          });
          const slotData = await request(`/availability?${params.toString()}`);
          setAvailableSlots(slotData.available_slots || []);
          setBookedSlots(slotData.booked_slots || []);
          setAppointmentTime("");
        } catch {
          // Ignore refresh error
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async (appointment) => {
    const confirmed = window.confirm(
      `Cancel appointment #${appointment.id} with ${appointment.doctor_name} on ${formatDate(appointment.appointment_date)} at ${appointment.appointment_time}?`
    );
    if (!confirmed) return;

    setError("");
    setMessage("");

    try {
      const data = await request(
        `/patient/appointments/${appointment.id}/cancel`,
        {
          method: "PUT",
          body: JSON.stringify({}),
        }
      );
      setMessage(data.message || "Appointment cancelled successfully.");
      await refreshPatientData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleVoiceMutation = useCallback(async () => {
    try {
      await refreshPatientData();
    } catch {
      // Silently ignore background refresh failure
    }
  }, [refreshPatientData]);

  // Derived real stats & next upcoming appointment
  const activeAppointments = useMemo(
    () =>
      appointments.filter(
        (appt) => appt.status === "Booked" || appt.status === "Confirmed"
      ),
    [appointments]
  );

  const completedAppointments = useMemo(
    () => appointments.filter((appt) => appt.status === "Completed"),
    [appointments]
  );

  const nextAppointment = useMemo(() => {
    const upcoming = activeAppointments
      .filter((appt) => appt.appointment_date >= today)
      .sort((a, b) => {
        if (a.appointment_date !== b.appointment_date) {
          return a.appointment_date.localeCompare(b.appointment_date);
        }
        return (
          parseSlotToMinutes(a.appointment_time) -
          parseSlotToMinutes(b.appointment_time)
        );
      });
    return upcoming[0] || null;
  }, [activeAppointments, today]);

  const filteredAppointments = useMemo(() => {
    if (statusFilter === "All") return appointments;
    if (statusFilter === "Upcoming") return activeAppointments;
    return appointments.filter((appt) => appt.status === statusFilter);
  }, [activeAppointments, appointments, statusFilter]);

  const selectedAppointment = useMemo(
    () =>
      appointments.find((a) => Number(a.id) === Number(selectedAppointmentId)) ||
      null,
    [appointments, selectedAppointmentId]
  );

  const displayName =
    profile?.display_name || user?.display_name || user?.username || "Patient";

  const navItems = [
    { id: "dashboard", label: "Dashboard", Icon: HomeIcon },
    { id: "appointments", label: "My Appointments", Icon: CalendarIcon },
    { id: "booking-choice", label: "Book Appointment", Icon: ClipboardIcon },
    { id: "journey", label: "Care Journey", Icon: ActivityIcon },
    { id: "profile", label: "Patient Profile", Icon: UserIcon },
    { id: "receptionist", label: "AI Voice Receptionist", Icon: MicIcon, highlight: true },
  ];

  const isBookingNavActive =
    activeView === "booking-choice" || activeView === "booking-manual";

  const slotList = useMemo(() => {
    const union = new Set([...ALL_SLOTS, ...availableSlots, ...bookedSlots]);
    return Array.from(union).sort(
      (a, b) => parseSlotToMinutes(a) - parseSlotToMinutes(b)
    );
  }, [availableSlots, bookedSlots]);

  const nextJourney = nextAppointment
    ? deriveJourneySteps(nextAppointment, journeyEntries, queueEntries)
    : null;

  return (
    <div className="patient-dashboard">
      <header className="patient-topbar">
        <div className="patient-brand">
          <div className="patient-brand-mark">
            <BrandMark size={20} />
          </div>
          <div>
            <strong>MediConnect AI</strong>
            <span className="patient-topbar-label">Patient Portal</span>
          </div>
        </div>

        <div className="patient-topbar-actions">
          {onLanguageChange && (
            <div className="mc-lang-toggle is-dark" role="group" aria-label="Language selection">
              <button
                type="button"
                className={`mc-lang-btn ${language === "English" ? "active" : ""}`}
                onClick={() => onLanguageChange("English")}
              >
                English
              </button>
              <button
                type="button"
                className={`mc-lang-btn ${language === "Kannada" ? "active" : ""}`}
                onClick={() => onLanguageChange("Kannada")}
              >
                ಕನ್ನಡ
              </button>
            </div>
          )}

          <span className="patient-user-chip">
            <UserIcon size={15} />
            <span>{displayName}</span>
          </span>

          <button type="button" className="patient-logout-btn" onClick={onLogout}>
            <LogoutIcon size={15} />
            <span>Logout</span>
          </button>
        </div>
      </header>

      <div className="patient-layout">
        <aside className="patient-sidebar" aria-label="Patient navigation">
          <h3>Patient Portal</h3>
          {navItems.map(({ id, label, Icon, highlight }) => {
            const isActive =
              activeView === id || (id === "booking-choice" && isBookingNavActive);
            return (
              <button
                key={id}
                type="button"
                className={`${isActive ? "active" : ""} ${highlight ? "is-voice-nav" : ""}`}
                onClick={() => {
                  setError("");
                  setMessage("");
                  if (id === "booking-choice") {
                    openBookingChoice();
                  } else if (id === "receptionist") {
                    openVoiceReceptionist();
                  } else {
                    setActiveView(id);
                  }
                }}
              >
                <Icon size={18} />
                <span>{label}</span>
              </button>
            );
          })}
        </aside>

        <main className="patient-main">
          {error && (
            <div className="patient-alert error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
                ×
              </button>
            </div>
          )}
          {message && (
            <div className="patient-alert success" role="status">
              <span>{message}</span>
              <button type="button" onClick={() => setMessage("")} aria-label="Dismiss message">
                ×
              </button>
            </div>
          )}

          {loading ? (
            <div className="patient-loading">
              <div className="patient-spinner" />
              <p>Loading your connected care dashboard...</p>
            </div>
          ) : (
            <>
              {/* ========== DASHBOARD ========== */}
              {activeView === "dashboard" && (
                <div className="mc-animate-in">
                  <section className="patient-hero">
                    <div className="patient-hero-copy">
                      <span className="patient-hero-eyebrow">
                        <SparkleIcon size={14} />
                        <span>YOUR CARE, CONNECTED.</span>
                      </span>
                      <h1>Hello, {displayName}!</h1>
                      <p>
                        Manage your visits, check live availability, or speak
                        naturally with our bilingual AI Voice Receptionist in{" "}
                        <strong>English · ಕನ್ನಡ</strong>.
                      </p>

                      <div className="patient-hero-actions">
                        <button
                          type="button"
                          className="patient-voice-cta"
                          onClick={openVoiceReceptionist}
                        >
                          <MicIcon size={18} />
                          <span>Talk to MediConnect AI</span>
                        </button>

                        <button
                          type="button"
                          className="patient-hero-secondary"
                          onClick={openBookingChoice}
                        >
                          <CalendarIcon size={17} />
                          <span>Book Appointment</span>
                        </button>
                      </div>
                    </div>

                    <div className="patient-hero-visual" aria-hidden="true">
                      <div className="patient-orb">
                        <MicIcon size={28} />
                      </div>
                      <Waveform active mode="speaking" bars={7} />
                      <span>English · ಕನ್ನಡ Voice Ready</span>
                    </div>
                  </section>

                  <div className="patient-stat-grid">
                    <div className="patient-stat-card">
                      <div className="patient-stat-icon teal">
                        <CalendarIcon size={20} />
                      </div>
                      <div>
                        <span>Upcoming Appointments</span>
                        <strong>{activeAppointments.length}</strong>
                      </div>
                    </div>

                    <div className="patient-stat-card">
                      <div className="patient-stat-icon navy">
                        <ClipboardIcon size={20} />
                      </div>
                      <div>
                        <span>Total Appointments</span>
                        <strong>{appointments.length}</strong>
                      </div>
                    </div>

                    <div className="patient-stat-card">
                      <div className="patient-stat-icon green">
                        <CheckCircleIcon size={20} />
                      </div>
                      <div>
                        <span>Completed Appointments</span>
                        <strong>{completedAppointments.length}</strong>
                      </div>
                    </div>
                  </div>

                  {/* Next Appointment + Your Care Journey */}
                  <div className="patient-feature-grid">
                    <section className="patient-panel patient-next-card">
                      <div className="patient-panel-heading">
                        <h2>Next appointment</h2>
                        {nextAppointment && (
                          <button
                            type="button"
                            className="patient-link-btn"
                            onClick={() => openDetails(nextAppointment)}
                          >
                            View details <ArrowRightIcon size={15} />
                          </button>
                        )}
                      </div>

                      {nextAppointment ? (
                        <div className="patient-next-body">
                          <div className="patient-next-head">
                            <div>
                              <span className="patient-appointment-id">
                                Appointment #{nextAppointment.id}
                              </span>
                              <h3>{nextAppointment.doctor_name}</h3>
                              <p>{nextAppointment.department}</p>
                            </div>
                            <span
                              className={`patient-status ${nextAppointment.status?.toLowerCase()}`}
                            >
                              {nextAppointment.status}
                            </span>
                          </div>

                          <div className="patient-next-meta">
                            <div>
                              <CalendarIcon size={15} />
                              <span>{formatDate(nextAppointment.appointment_date)}</span>
                            </div>
                            <div>
                              <ClockIcon size={15} />
                              <span>{nextAppointment.appointment_time}</span>
                            </div>
                          </div>

                          {nextJourney?.queueNumber && (
                            <div className="patient-queue-chip">
                              Checked in · Queue #{nextJourney.queueNumber} (
                              {nextJourney.queueStatus})
                            </div>
                          )}

                          <div className="patient-next-actions">
                            <button
                              type="button"
                              className="patient-primary-button"
                              onClick={() => openDetails(nextAppointment)}
                            >
                              View details
                            </button>
                            <button
                              type="button"
                              className="patient-secondary-button"
                              onClick={() => openReschedule(nextAppointment)}
                            >
                              Reschedule
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="patient-empty-box">
                          <CalendarIcon size={28} />
                          <h3>No upcoming appointments</h3>
                          <p>
                            You do not have a scheduled visit right now. Book
                            using AI Voice or the manual form.
                          </p>
                          <button
                            type="button"
                            className="patient-primary-button"
                            onClick={openBookingChoice}
                          >
                            Book Appointment
                          </button>
                        </div>
                      )}
                    </section>

                    <section className="patient-panel patient-journey-card">
                      <div className="patient-panel-heading">
                        <h2>Your care journey</h2>
                        <button
                          type="button"
                          className="patient-link-btn"
                          onClick={() => setActiveView("journey")}
                        >
                          Track visits <ArrowRightIcon size={15} />
                        </button>
                      </div>

                      {nextAppointment && nextJourney ? (
                        <>
                          <p className="patient-journey-sub">
                            Live status for Appointment #{nextAppointment.id} ·{" "}
                            {nextAppointment.doctor_name}
                          </p>
                          <ol className="patient-stepper">
                            {nextJourney.steps.map((step) => (
                              <li
                                key={step.label}
                                className={`step-${step.state}`}
                              >
                                <span className="step-dot" aria-hidden="true" />
                                <div>
                                  <strong>{step.label}</strong>
                                  <span>{step.meta}</span>
                                </div>
                              </li>
                            ))}
                          </ol>
                        </>
                      ) : appointments.length > 0 ? (
                        <div className="patient-empty-box">
                          <ActivityIcon size={28} />
                          <h3>Recent visit activity available</h3>
                          <p>
                            View real booking, cancellation, check-in, and
                            completion statuses from your records.
                          </p>
                          <button
                            type="button"
                            className="patient-secondary-button"
                            onClick={() => setActiveView("journey")}
                          >
                            Track visits
                          </button>
                        </div>
                      ) : (
                        <div className="patient-empty-box">
                          <ActivityIcon size={28} />
                          <h3>No visits recorded yet</h3>
                          <p>
                            Once you book an appointment, your real booking,
                            confirmation, check-in, and completion milestones
                            will appear here.
                          </p>
                        </div>
                      )}
                    </section>
                  </div>

                  <section className="patient-panel">
                    <div className="patient-panel-heading">
                      <h2>Recent Appointments</h2>
                      <button
                        type="button"
                        className="patient-link-btn"
                        onClick={() => setActiveView("appointments")}
                      >
                        View All <ArrowRightIcon size={15} />
                      </button>
                    </div>

                    {appointments.length === 0 ? (
                      <div className="patient-empty-box">
                        <p>You don't have any appointments yet.</p>
                      </div>
                    ) : (
                      <AppointmentList
                        appointments={appointments.slice(0, 5)}
                        onViewDetails={openDetails}
                        onReschedule={openReschedule}
                        onCancel={handleCancel}
                      />
                    )}
                  </section>
                </div>
              )}

              {/* ========== BOOKING CHOICE SCREEN ========== */}
              {activeView === "booking-choice" && (
                <section className="mc-animate-in">
                  <div className="booking-choice-header">
                    <button
                      type="button"
                      className="patient-back-link"
                      onClick={() => setActiveView("dashboard")}
                    >
                      <ArrowLeftIcon size={16} /> Back to Dashboard
                    </button>
                    <h1>How would you like to book?</h1>
                    <p>
                      Both options connect directly to the same secure hospital
                      scheduling system and live doctor availability.
                    </p>
                  </div>

                  <div className="booking-choice-grid">
                    {/* Option A: AI Voice Booking */}
                    <article className="booking-option-card is-recommended">
                      <span className="booking-rec-badge">
                        <SparkleIcon size={13} /> RECOMMENDED
                      </span>

                      <div className="booking-option-icon is-voice">
                        <MicIcon size={30} />
                      </div>

                      <h2>Book with AI Voice</h2>
                      <p className="booking-option-subtitle">
                        Speak naturally in English or Kannada
                      </p>

                      <div className="booking-voice-wave-strip">
                        <Waveform active mode="speaking" bars={11} />
                        <span>English · ಕನ್ನಡ</span>
                      </div>

                      <p className="booking-option-desc">
                        Our AI Voice Receptionist guides you step by step to
                        find the right department, choose a doctor, pick a date,
                        and lock an available slot — confirmed directly by the
                        backend.
                      </p>

                      <button
                        type="button"
                        className="booking-option-btn is-voice"
                        onClick={openVoiceBooking}
                      >
                        <MicIcon size={18} />
                        <span>Start AI Voice Booking</span>
                        <ArrowRightIcon size={17} />
                      </button>
                    </article>

                    {/* Option B: Manual Booking */}
                    <article className="booking-option-card">
                      <span className="booking-manual-badge">SELF-SERVICE</span>

                      <div className="booking-option-icon is-manual">
                        <CalendarIcon size={28} />
                      </div>

                      <h2>Book Manually</h2>
                      <p className="booking-option-subtitle">
                        Prefer typing? Choose your appointment details yourself.
                      </p>

                      <ul className="booking-manual-list">
                        <li>
                          <CheckCircleIcon size={16} /> Select department &amp;
                          doctor
                        </li>
                        <li>
                          <CheckCircleIcon size={16} /> Pick date &amp; live
                          available slot
                        </li>
                        <li>
                          <CheckCircleIcon size={16} /> Review details before
                          confirming
                        </li>
                      </ul>

                      <p className="booking-option-desc">
                        Best for patients who prefer typing and selecting
                        options themselves.
                      </p>

                      <button
                        type="button"
                        className="booking-option-btn is-manual"
                        onClick={openManualBooking}
                      >
                        <ClipboardIcon size={18} />
                        <span>Open Manual Booking Form</span>
                        <ArrowRightIcon size={17} />
                      </button>
                    </article>
                  </div>

                  <div className="booking-shared-note">
                    <CheckCircleIcon size={17} />
                    <span>
                      Same secure booking system: both AI Voice and Manual
                      booking check real-time doctor availability, prevent
                      double-booking, and update your dashboard automatically.
                    </span>
                  </div>
                </section>
              )}

              {/* ========== MANUAL BOOKING / RESCHEDULE ========== */}
              {activeView === "booking-manual" && (
                <section className="patient-panel patient-booking-panel mc-animate-in">
                  <button
                    type="button"
                    className="patient-back-link"
                    onClick={() => {
                      resetForm();
                      setActiveView(
                        editingAppointment ? "appointments" : "booking-choice"
                      );
                    }}
                  >
                    <ArrowLeftIcon size={16} />{" "}
                    {editingAppointment
                      ? "Back to Appointments"
                      : "Back to Booking Options"}
                  </button>

                  {confirmedBooking ? (
                    <div className="booking-confirmed-state">
                      <div className="booking-confirmed-icon">
                        <CheckCircleIcon size={34} />
                      </div>
                      <h1>
                        {confirmedBooking.isReschedule
                          ? "Appointment Rescheduled!"
                          : "Appointment Confirmed!"}
                      </h1>
                      <p>
                        Confirmed by the MediConnect AI hospital booking system.
                      </p>

                      <div className="booking-review-card">
                        <div>
                          <span>Appointment ID</span>
                          <strong>#{confirmedBooking.id}</strong>
                        </div>
                        <div>
                          <span>Department</span>
                          <strong>{confirmedBooking.department}</strong>
                        </div>
                        <div>
                          <span>Doctor</span>
                          <strong>{confirmedBooking.doctor_name}</strong>
                        </div>
                        <div>
                          <span>Date</span>
                          <strong>
                            {formatDate(confirmedBooking.appointment_date)}
                          </strong>
                        </div>
                        <div>
                          <span>Time</span>
                          <strong>{confirmedBooking.appointment_time}</strong>
                        </div>
                        <div>
                          <span>Status</span>
                          <strong className="text-teal">
                            {confirmedBooking.status}
                          </strong>
                        </div>
                      </div>

                      <div className="patient-form-actions">
                        <button
                          type="button"
                          className="patient-secondary-button"
                          onClick={() => {
                            resetForm();
                            setActiveView("dashboard");
                          }}
                        >
                          Go to Dashboard
                        </button>
                        <button
                          type="button"
                          className="patient-primary-button"
                          onClick={() => {
                            resetForm();
                            setActiveView("appointments");
                          }}
                        >
                          View My Appointments
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <h1>
                        {editingAppointment
                          ? "Reschedule Appointment"
                          : "Book Manually"}
                      </h1>
                      <p className="patient-booking-sub">
                        {editingAppointment
                          ? `Select a new date and available time slot for ${editingAppointment.doctor_name} (${editingAppointment.department}).`
                          : "Choose your department, doctor, date, and an available time slot."}
                      </p>

                      <div className="booking-progress" aria-label="Booking progress">
                        <span className={department ? "done" : "current"}>
                          1. Dept
                        </span>
                        <span className={doctorName ? "done" : department ? "current" : ""}>
                          2. Doctor
                        </span>
                        <span className={appointmentDate ? "done" : doctorName ? "current" : ""}>
                          3. Date
                        </span>
                        <span className={appointmentTime ? "done" : appointmentDate ? "current" : ""}>
                          4. Slot
                        </span>
                        <span className={reviewingBooking ? "current" : ""}>
                          5. Confirm
                        </span>
                      </div>

                      {!reviewingBooking ? (
                        <div className="patient-booking-form">
                          <div className="booking-field-grid">
                            <div>
                              <label htmlFor="manual-dept">Department</label>
                              <select
                                id="manual-dept"
                                value={department}
                                onChange={(e) => {
                                  const nextDept = e.target.value;
                                  setDepartment(nextDept);
                                  setDoctors([]);
                                  setDoctorName("");
                                  setAvailableSlots([]);
                                  setBookedSlots([]);
                                  setAppointmentTime("");
                                }}
                                required
                                disabled={Boolean(editingAppointment)}
                              >
                                <option value="">Select Department</option>
                                {departments.map((item) => (
                                  <option key={item} value={item}>
                                    {item}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label htmlFor="manual-doctor">Doctor</label>
                              <select
                                id="manual-doctor"
                                value={doctorName}
                                onChange={(e) => {
                                  setDoctorName(e.target.value);
                                  setAppointmentTime("");
                                }}
                                required
                                disabled={Boolean(editingAppointment) || !department}
                              >
                                <option value="">Select Doctor</option>
                                {doctors.map((doctor) => (
                                  <option key={doctor} value={doctor}>
                                    {doctor}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label htmlFor="manual-date">Appointment Date</label>
                            <input
                              id="manual-date"
                              type="date"
                              value={appointmentDate}
                              min={today}
                              onChange={(e) => {
                                setAppointmentDate(e.target.value);
                                setAvailableSlots([]);
                                setBookedSlots([]);
                                setAppointmentTime("");
                              }}
                              required
                            />
                          </div>

                          <div>
                            <label>Available Time Slots</label>
                            {!department || !doctorName || !appointmentDate ? (
                              <p className="patient-slot-placeholder">
                                Select department, doctor, and date to load live
                                backend availability.
                              </p>
                            ) : slotsLoading ? (
                              <p className="patient-slot-placeholder">
                                Checking real-time availability...
                              </p>
                            ) : (
                              <>
                                <div
                                  className="slot-grid"
                                  role="radiogroup"
                                  aria-label="Appointment time slots"
                                >
                                  {slotList.map((slot) => {
                                    const isAvailable =
                                      availableSlots.includes(slot);
                                    const isSelected =
                                      appointmentTime === slot;
                                    return (
                                      <button
                                        key={slot}
                                        type="button"
                                        role="radio"
                                        aria-checked={isSelected}
                                        disabled={!isAvailable}
                                        className={`slot-pill ${
                                          isSelected
                                            ? "is-selected"
                                            : isAvailable
                                              ? "is-available"
                                              : "is-unavailable"
                                        }`}
                                        onClick={() =>
                                          setAppointmentTime(slot)
                                        }
                                      >
                                        <span>{slot}</span>
                                        {!isAvailable && (
                                          <small>Unavailable</small>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                                <p className="patient-slot-info">
                                  {availableSlots.length > 0
                                    ? `${availableSlots.length} slot(s) available · ${bookedSlots.length} booked`
                                    : "No available slots for this date. Please try another date."}
                                </p>
                              </>
                            )}
                          </div>

                          <div className="patient-form-actions">
                            <button
                              type="button"
                              className="patient-secondary-button"
                              onClick={() => {
                                resetForm();
                                setActiveView("dashboard");
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="patient-primary-button"
                              disabled={!appointmentTime}
                              onClick={() => {
                                setError("");
                                setReviewingBooking(true);
                              }}
                            >
                              Review Appointment <ArrowRightIcon size={16} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="booking-review-step">
                          <h2>Review Appointment Details</h2>
                          <p>
                            Please confirm these details before we lock your
                            slot in the hospital database.
                          </p>
                          <div className="booking-review-card">
                            <div>
                              <span>Department</span>
                              <strong>{department}</strong>
                            </div>
                            <div>
                              <span>Doctor</span>
                              <strong>{doctorName}</strong>
                            </div>
                            <div>
                              <span>Date</span>
                              <strong>{formatDate(appointmentDate)}</strong>
                            </div>
                            <div>
                              <span>Time</span>
                              <strong>{appointmentTime}</strong>
                            </div>
                          </div>

                          <div className="patient-form-actions">
                            <button
                              type="button"
                              className="patient-secondary-button"
                              disabled={saving}
                              onClick={() => setReviewingBooking(false)}
                            >
                              Edit Details
                            </button>
                            <button
                              type="button"
                              className="patient-primary-button"
                              disabled={saving}
                              onClick={handleConfirmBooking}
                            >
                              {saving
                                ? "Confirming with backend..."
                                : editingAppointment
                                  ? "Confirm Reschedule"
                                  : "Confirm Booking"}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}

              {/* ========== MY APPOINTMENTS ========== */}
              {activeView === "appointments" && (
                <section className="patient-panel mc-animate-in">
                  <div className="patient-panel-heading">
                    <div>
                      <h1>My Appointments</h1>
                      <p className="patient-section-sub">
                        View, inspect, reschedule, or cancel your appointments.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="patient-primary-button"
                      onClick={openBookingChoice}
                    >
                      + Book Appointment
                    </button>
                  </div>

                  <div className="patient-filter-bar" role="tablist" aria-label="Filter appointments">
                    {["All", "Upcoming", "Completed", "Cancelled"].map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={statusFilter === tab}
                        className={statusFilter === tab ? "active" : ""}
                        onClick={() => setStatusFilter(tab)}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>

                  {filteredAppointments.length === 0 ? (
                    <div className="patient-empty-box">
                      <CalendarIcon size={28} />
                      <p>No {statusFilter === "All" ? "" : statusFilter.toLowerCase()} appointments found.</p>
                      <button
                        type="button"
                        className="patient-primary-button"
                        onClick={openBookingChoice}
                      >
                        Book Appointment
                      </button>
                    </div>
                  ) : (
                    <AppointmentList
                      appointments={filteredAppointments}
                      onViewDetails={openDetails}
                      onReschedule={openReschedule}
                      onCancel={handleCancel}
                    />
                  )}
                </section>
              )}

              {/* ========== APPOINTMENT DETAILS ========== */}
              {activeView === "details" && selectedAppointment && (() => {
                const detailJourney = deriveJourneySteps(
                  selectedAppointment,
                  journeyEntries,
                  queueEntries
                );
                const canManage =
                  selectedAppointment.status === "Booked" ||
                  selectedAppointment.status === "Confirmed";

                return (
                  <section className="patient-panel mc-animate-in">
                    <button
                      type="button"
                      className="patient-back-link"
                      onClick={() => setActiveView("appointments")}
                    >
                      <ArrowLeftIcon size={16} /> Back to My Appointments
                    </button>

                    <div className="patient-panel-heading">
                      <div>
                        <span className="patient-appointment-id">
                          Appointment #{selectedAppointment.id}
                        </span>
                        <h1>{selectedAppointment.doctor_name}</h1>
                        <p className="patient-section-sub">
                          {selectedAppointment.department}
                        </p>
                      </div>
                      <span
                        className={`patient-status ${selectedAppointment.status?.toLowerCase()}`}
                      >
                        {selectedAppointment.status}
                      </span>
                    </div>

                    <div className="booking-review-card">
                      <div>
                        <span>Date</span>
                        <strong>{formatDate(selectedAppointment.appointment_date)}</strong>
                      </div>
                      <div>
                        <span>Time</span>
                        <strong>{selectedAppointment.appointment_time}</strong>
                      </div>
                      <div>
                        <span>Department</span>
                        <strong>{selectedAppointment.department}</strong>
                      </div>
                      <div>
                        <span>Queue Status</span>
                        <strong>
                          {detailJourney.queueNumber
                            ? `#${detailJourney.queueNumber} · ${detailJourney.queueStatus}`
                            : "Not checked in"}
                        </strong>
                      </div>
                    </div>

                    <h2 style={{ marginTop: 26, marginBottom: 14 }}>
                      Visit Journey Status
                    </h2>
                    <ol className="patient-stepper">
                      {detailJourney.steps.map((step) => (
                        <li key={step.label} className={`step-${step.state}`}>
                          <span className="step-dot" aria-hidden="true" />
                          <div>
                            <strong>{step.label}</strong>
                            <span>{step.meta}</span>
                          </div>
                        </li>
                      ))}
                    </ol>

                    {detailJourney.wasRescheduled && (
                      <div className="patient-alert info" style={{ marginTop: 16 }}>
                        This appointment was rescheduled. Latest confirmed slot is shown above.
                      </div>
                    )}

                    {canManage && (
                      <div className="patient-form-actions">
                        <button
                          type="button"
                          className="patient-secondary-button"
                          onClick={() => openReschedule(selectedAppointment)}
                        >
                          Reschedule
                        </button>
                        <button
                          type="button"
                          className="patient-danger-button"
                          onClick={() => handleCancel(selectedAppointment)}
                        >
                          Cancel Appointment
                        </button>
                      </div>
                    )}
                  </section>
                );
              })()}

              {/* ========== CARE JOURNEY ========== */}
              {activeView === "journey" && (
                <section className="patient-panel mc-animate-in">
                  <div className="patient-panel-heading">
                    <div>
                      <h1>Your care journey</h1>
                      <p className="patient-section-sub">
                        Real appointment, check-in, and visit completion records
                        from the hospital system.
                      </p>
                    </div>
                  </div>

                  {appointments.length === 0 ? (
                    <div className="patient-empty-box">
                      <ActivityIcon size={30} />
                      <h3>No care journey records yet</h3>
                      <p>
                        Book an appointment to begin tracking your real visit
                        milestones.
                      </p>
                      <button
                        type="button"
                        className="patient-primary-button"
                        onClick={openBookingChoice}
                      >
                        Book Appointment
                      </button>
                    </div>
                  ) : (
                    <div className="journey-list">
                      {appointments.map((appt) => {
                        const journey = deriveJourneySteps(
                          appt,
                          journeyEntries,
                          queueEntries
                        );
                        return (
                          <article key={appt.id} className="journey-item-card">
                            <div className="journey-item-head">
                              <div>
                                <span className="patient-appointment-id">
                                  Appointment #{appt.id}
                                </span>
                                <h3>
                                  {appt.doctor_name} · {appt.department}
                                </h3>
                                <p>
                                  {formatDate(appt.appointment_date)} at{" "}
                                  {appt.appointment_time}
                                </p>
                              </div>
                              <div className="journey-badges">
                                {journey.wasRescheduled && (
                                  <span className="patient-status rescheduled">
                                    Rescheduled
                                  </span>
                                )}
                                <span
                                  className={`patient-status ${appt.status?.toLowerCase()}`}
                                >
                                  {appt.status}
                                </span>
                              </div>
                            </div>
                            <ol className="patient-stepper is-horizontal">
                              {journey.steps.map((step) => (
                                <li
                                  key={step.label}
                                  className={`step-${step.state}`}
                                >
                                  <span className="step-dot" aria-hidden="true" />
                                  <div>
                                    <strong>{step.label}</strong>
                                    <span>{step.meta}</span>
                                  </div>
                                </li>
                              ))}
                            </ol>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* ========== PATIENT PROFILE ========== */}
              {activeView === "profile" && (
                <section className="patient-panel patient-profile-panel mc-animate-in">
                  <h1>Patient Profile</h1>

                  {profileLoading ? (
                    <p>Loading profile...</p>
                  ) : (
                    <>
                      <div className="patient-profile-header">
                        <div className="patient-profile-avatar">
                          {(profile?.display_name || "P").charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <h2>{profile?.display_name || "Patient"}</h2>
                          <p>Registered MediConnect Patient</p>
                        </div>
                      </div>

                      <div className="patient-profile-grid">
                        <div className="patient-profile-item">
                          <span>Patient Name</span>
                          <strong>{profile?.display_name || "Not available"}</strong>
                        </div>
                        <div className="patient-profile-item">
                          <span>Patient ID</span>
                          <strong>{profile?.patient_id ?? "Not available"}</strong>
                        </div>
                        <div className="patient-profile-item">
                          <span>Registered Mobile Number</span>
                          <strong>{profile?.phone || "Not available"}</strong>
                        </div>
                        <div className="patient-profile-item">
                          <span>Age</span>
                          <strong>{profile?.age ?? "Not available"}</strong>
                        </div>
                        <div className="patient-profile-item">
                          <span>Username</span>
                          <strong>{profile?.username || "Not available"}</strong>
                        </div>
                        <div className="patient-profile-item">
                          <span>Preferred Language</span>
                          <strong>{language === "Kannada" ? "ಕನ್ನಡ (Kannada)" : language}</strong>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* ========== AI VOICE RECEPTIONIST ========== */}
              {activeView === "receptionist" && (
                <div className="mc-animate-in">
                  <button
                    type="button"
                    className="patient-back-link"
                    onClick={() => setActiveView("dashboard")}
                  >
                    <ArrowLeftIcon size={16} /> Back to Dashboard
                  </button>
                  <VoiceReceptionist
                    embedded
                    token={token}
                    user={profile}
                    language={language}
                    onLanguageChange={onLanguageChange}
                    initialMode={voiceInitialMode}
                    onAppointmentUpdated={handleVoiceMutation}
                  />
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function AppointmentList({
  appointments,
  onViewDetails,
  onReschedule,
  onCancel,
}) {
  return (
    <div className="patient-appointment-list">
      {appointments.map((appointment) => {
        const canManage =
          appointment.status === "Booked" ||
          appointment.status === "Confirmed";

        return (
          <article className="patient-appointment-card" key={appointment.id}>
            <div className="patient-appointment-info">
              <div className="patient-appt-heading">
                <div className="patient-appt-icon">
                  <StethoscopeIcon size={18} />
                </div>
                <div>
                  <span className="patient-appointment-id">
                    Appointment #{appointment.id}
                  </span>
                  <h3>{appointment.doctor_name}</h3>
                  <p>{appointment.department}</p>
                </div>
              </div>

              <span
                className={`patient-status ${appointment.status?.toLowerCase()}`}
              >
                {appointment.status}
              </span>
            </div>

            <div className="patient-appointment-details">
              <span>
                <strong>Date</strong>
                {formatDate(appointment.appointment_date)}
              </span>
              <span>
                <strong>Time</strong>
                {appointment.appointment_time}
              </span>
              {appointment.queue_number && (
                <span>
                  <strong>Queue</strong>
                  #{appointment.queue_number} ({appointment.queue_status})
                </span>
              )}
            </div>

            <div className="patient-appointment-actions">
              <button
                type="button"
                className="patient-details-btn"
                onClick={() => onViewDetails(appointment)}
              >
                View details
              </button>
              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => onReschedule(appointment)}
                  >
                    Reschedule
                  </button>
                  <button
                    type="button"
                    className="patient-cancel-button"
                    onClick={() => onCancel(appointment)}
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

export default PatientDashboard;
