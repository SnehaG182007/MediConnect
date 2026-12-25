import { useEffect, useState } from "react";
import { apiUrl } from "./api.js";
import { BrandMark } from "./icons.jsx";
import Login from "./Login.jsx";
import SupervisorDashboard from "./SupervisorDashboard.jsx";
import PatientDashboard from "./PatientDashboard.jsx";
import StaffDashboard from "./StaffDashboard.jsx";

function App() {
  const [auth, setAuth] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [preferredLanguage, setPreferredLanguage] = useState(
    () => localStorage.getItem("mediconnect_lang") || "English"
  );

  const handleLanguageChange = (language) => {
    setPreferredLanguage(language);
    try {
      localStorage.setItem("mediconnect_lang", language);
    } catch {
      // Ignore storage quota errors
    }
  };

  // Restore and verify an existing login session.
  useEffect(() => {
    let cancelled = false;

    const verifySession = async () => {
      const savedToken = sessionStorage.getItem("mediconnect_token");

      if (!savedToken) {
        setCheckingSession(false);
        return;
      }

      try {
        const response = await fetch(apiUrl("/api/hospital/auth/me"), {
          headers: {
            Authorization: `Bearer ${savedToken}`,
          },
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error("Session expired.");
        }

        if (!cancelled) {
          setAuth({
            token: savedToken,
            user: data.user,
          });
        }
      } catch {
        if (!cancelled) {
          sessionStorage.removeItem("mediconnect_token");
        }
      } finally {
        if (!cancelled) {
          setCheckingSession(false);
        }
      }
    };

    verifySession();

    return () => {
      cancelled = true;
    };
  }, []);

  // Save successful login.
  const handleLogin = (data) => {
    sessionStorage.setItem("mediconnect_token", data.token);

    setAuth({
      token: data.token,
      user: data.user,
    });
  };

  // Log out.
  const handleLogout = () => {
    sessionStorage.removeItem("mediconnect_token");
    setAuth(null);
    window.history.replaceState({}, "", "/");
  };

  if (checkingSession) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background:
            "radial-gradient(circle at 20% 20%, rgba(20, 184, 166, 0.22), transparent 40%), linear-gradient(135deg, #061524 0%, #0b2239 58%, #0e3a4a 100%)",
          color: "#ffffff",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <div
            style={{
              width: 58,
              height: 58,
              margin: "0 auto 16px",
              borderRadius: 16,
              display: "grid",
              placeItems: "center",
              background: "linear-gradient(135deg, #14b8a6, #0d9488)",
              boxShadow: "0 12px 30px rgba(20, 184, 166, 0.3)",
            }}
          >
            <BrandMark size={28} />
          </div>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            MediConnect AI
          </p>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "#9ec5d1" }}>
            Verifying secure session...
          </p>
        </div>
      </div>
    );
  }

  // Show login when nobody is authenticated.
  if (!auth) {
    return (
      <Login
        onLogin={handleLogin}
        language={preferredLanguage}
        onLanguageChange={handleLanguageChange}
      />
    );
  }

  const { token, user } = auth;

  // Supervisor dashboard.
  if (user.role === "supervisor") {
    return (
      <SupervisorDashboard
        token={token}
        user={user}
        onLogout={handleLogout}
      />
    );
  }

  // Staff dashboard.
  if (user.role === "staff") {
    return (
      <StaffDashboard
        token={token}
        user={user}
        onLogout={handleLogout}
      />
    );
  }

  // Patient dashboard.
  return (
    <PatientDashboard
      token={token}
      user={user}
      onLogout={handleLogout}
      language={preferredLanguage}
      onLanguageChange={handleLanguageChange}
    />
  );
}

export default App;
