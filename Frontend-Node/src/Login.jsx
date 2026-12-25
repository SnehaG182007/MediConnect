import { useState } from "react";
import { apiUrl } from "./api.js";
import {
  ArrowRightIcon,
  BrandMark,
  CalendarIcon,
  CheckCircleIcon,
  GridIcon,
  MicIcon,
  ShieldIcon,
  StethoscopeIcon,
  UserIcon,
  Waveform,
} from "./icons.jsx";
import "./Login.css";

function Login({ onLogin, language = "English", onLanguageChange }) {
  const [role, setRole] = useState("patient");
  const [showRegister, setShowRegister] = useState(false);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [age, setAge] = useState("");

  const [otp, setOtp] = useState("");
  const [generatedOtp, setGeneratedOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (event) => {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch(apiUrl("/api/hospital/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Login failed.");
      }

      if (data.user.role !== role) {
        throw new Error(
          `This account belongs to the ${data.user.role} role. Select the correct role tab above.`
        );
      }

      onLogin(data);
    } catch (err) {
      setError(err.message || "Unable to connect to the server.");
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateOtp = async () => {
    setError("");

    if (!/^\d{10,15}$/.test(phone.trim())) {
      setError("Enter a valid 10–15 digit phone number.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        apiUrl("/api/hospital/auth/send-demo-otp"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: phone.trim() }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to generate OTP.");
      }

      setGeneratedOtp(data.demo_otp);
      setOtpSent(true);
      setOtp("");
      setError("");
    } catch (err) {
      setError(err.message || "Unable to connect to the server.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (event) => {
    event.preventDefault();
    setError("");

    if (!name.trim() || !phone.trim() || !username.trim()) {
      setError("Complete all required patient details.");
      return;
    }

    if (!otpSent) {
      setError("Please generate your demo OTP first.");
      return;
    }

    if (otp.trim().length !== 6) {
      setError("Enter the six-digit demo OTP.");
      return;
    }

    if (password.length < 12) {
      setError("Password must contain at least 12 characters.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        apiUrl("/api/hospital/auth/register-patient"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            phone: phone.trim(),
            age: age === "" ? null : Number(age),
            username: username.trim(),
            password,
            otp: otp.trim(),
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Patient registration failed.");
      }

      onLogin(data);
    } catch (err) {
      setError(err.message || "Unable to connect to the server.");
    } finally {
      setLoading(false);
    }
  };

  const openRegistration = () => {
    setRole("patient");
    setShowRegister(true);
    setError("");
  };

  const openLogin = () => {
    setShowRegister(false);
    setError("");
    setPassword("");
    setOtp("");
    setGeneratedOtp("");
    setOtpSent(false);
  };

  const roles = [
    { id: "patient", label: "Patient", Icon: UserIcon },
    { id: "staff", label: "Doctor / Staff", Icon: StethoscopeIcon },
    { id: "supervisor", label: "Supervisor", Icon: GridIcon },
  ];

  return (
    <div className="login-page">
      <div className="login-glow login-glow-one" aria-hidden="true" />
      <div className="login-glow login-glow-two" aria-hidden="true" />

      <div className="login-brand">
        <div className="login-topbar-brand">
          <div className="login-logo">
            <BrandMark size={28} />
          </div>
          <div className="login-brand-text">
            <strong>
              MediConnect <span>AI</span>
            </strong>
            <small>Connected Healthcare Platform</small>
          </div>
        </div>

        <h1>
          Your care,
          <br />
          <span>connected by voice.</span>
        </h1>

        <p className="login-lead">
          Book appointments, check availability, track visits, and speak
          naturally with our bilingual AI Voice Receptionist in English or
          ಕನ್ನಡ.
        </p>

        <div className="login-voice-preview">
          <div className="login-voice-preview-icon">
            <MicIcon size={20} />
          </div>
          <div className="login-voice-preview-copy">
            <strong>Talk to MediConnect AI</strong>
            <span>Real-time English · ಕನ್ನಡ appointment assistance</span>
          </div>
          <Waveform active mode="speaking" bars={5} className="login-wave" />
        </div>

        <div className="login-features">
          <div className="login-feature-item">
            <CheckCircleIcon size={18} />
            <span>Role-protected Patient, Staff &amp; Supervisor portals</span>
          </div>
          <div className="login-feature-item">
            <CalendarIcon size={18} />
            <span>Unified AI Voice &amp; Manual booking with live slot locks</span>
          </div>
          <div className="login-feature-item">
            <ShieldIcon size={18} />
            <span>Safety phrase escalation &amp; real-time care journey</span>
          </div>
        </div>
      </div>

      <div className="login-card-wrap">
        {onLanguageChange && (
          <div className="login-lang-row">
            <div className="mc-lang-toggle is-dark" role="group" aria-label="Preferred language">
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
          </div>
        )}

        <div className="login-card mc-animate-in">
          <div className="login-card-heading">
            <span className="login-tag">
              {showRegister ? "PATIENT REGISTRATION" : "SECURE SIGN IN"}
            </span>

            <h2>
              {showRegister
                ? "Create patient account"
                : "Welcome back"}
            </h2>

            <p>
              {showRegister
                ? "Register with your mobile number and demo verification code."
                : "Choose your portal role and sign in to continue."}
            </p>
          </div>

          {!showRegister && (
            <div className="role-options" role="tablist" aria-label="Account role">
              {roles.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={role === id}
                  className={
                    role === id ? "role-option selected" : "role-option"
                  }
                  onClick={() => {
                    setRole(id);
                    setError("");
                  }}
                >
                  <span className="role-option-icon">
                    <Icon size={20} />
                  </span>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}

          {showRegister ? (
            <form onSubmit={handleRegister}>
              <label htmlFor="patientName">Full name</label>
              <input
                id="patientName"
                type="text"
                placeholder="Enter your full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
              />

              <label htmlFor="patientPhone">Mobile number</label>
              <div className="login-phone-row">
                <input
                  id="patientPhone"
                  type="tel"
                  placeholder="10-digit mobile number"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setOtpSent(false);
                    setGeneratedOtp("");
                    setOtp("");
                  }}
                  maxLength={15}
                  required
                />
                <button
                  type="button"
                  className="login-otp-btn"
                  onClick={handleGenerateOtp}
                  disabled={loading}
                >
                  {loading && !otpSent ? "..." : "Get OTP"}
                </button>
              </div>

              {otpSent && (
                <div className="login-otp-banner" role="status">
                  Demo OTP: <strong>{generatedOtp}</strong> · Expires in 5 mins
                </div>
              )}

              <div className="login-two-col">
                <div>
                  <label htmlFor="patientOtp">6-digit OTP</label>
                  <input
                    id="patientOtp"
                    type="text"
                    inputMode="numeric"
                    placeholder="Enter OTP"
                    maxLength={6}
                    value={otp}
                    onChange={(e) =>
                      setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    required
                  />
                </div>
                <div>
                  <label htmlFor="patientAge">
                    Age <span className="optional-label">(opt.)</span>
                  </label>
                  <input
                    id="patientAge"
                    type="number"
                    placeholder="e.g. 28"
                    min="0"
                    max="120"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                  />
                </div>
              </div>

              <label htmlFor="registerUsername">Choose username</label>
              <input
                id="registerUsername"
                type="text"
                placeholder="3–40 characters"
                autoComplete="username"
                minLength={3}
                maxLength={40}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />

              <label htmlFor="registerPassword">Create password</label>
              <input
                id="registerPassword"
                type="password"
                placeholder="Minimum 12 characters"
                autoComplete="new-password"
                minLength={12}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              {error && (
                <div className="login-error" role="alert">
                  {error}
                </div>
              )}

              <button
                className="login-submit"
                type="submit"
                disabled={loading}
              >
                <span>
                  {loading ? "Creating account..." : "Create Patient Account"}
                </span>
                <ArrowRightIcon size={18} />
              </button>

              <button
                className="login-back"
                type="button"
                onClick={openLogin}
              >
                Back to Sign In
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin}>
              <label htmlFor="username">Username</label>
              <input
                id="username"
                type="text"
                placeholder="Enter your username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />

              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                placeholder="Enter your password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              {error && (
                <div className="login-error" role="alert">
                  {error}
                </div>
              )}

              <button
                className="login-submit"
                type="submit"
                disabled={loading}
              >
                <span>{loading ? "Signing in..." : "Sign In"}</span>
                <ArrowRightIcon size={18} />
              </button>

              {role === "patient" && (
                <button
                  className="login-register-link"
                  type="button"
                  onClick={openRegistration}
                >
                  New patient? Create an account
                </button>
              )}
            </form>
          )}

          <p className="login-security">
            <ShieldIcon size={15} />
            <span>Protected role-based hospital access</span>
          </p>
        </div>

        <p className="login-footer">
          © 2026 MediConnect AI · Demo healthcare platform
        </p>
      </div>
    </div>
  );
}

export default Login;
