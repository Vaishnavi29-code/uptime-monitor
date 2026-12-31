import { useEffect, useState } from "react";
import AuthForm from "./AuthForm";
import Dashboard from "./Dashboard";
import { clearToken, getToken, setUnauthorizedHandler } from "./api";

export default function App() {
  const [loggedIn, setLoggedIn] = useState(() => getToken() !== null);

  useEffect(() => {
    setUnauthorizedHandler(() => setLoggedIn(false));
    return () => setUnauthorizedHandler(null);
  }, []);

  function logout() {
    clearToken();
    setLoggedIn(false);
  }

  return loggedIn ? (
    <Dashboard onLogout={logout} />
  ) : (
    <AuthForm onAuthenticated={() => setLoggedIn(true)} />
  );
}