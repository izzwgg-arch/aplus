import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { SIGNED_OUT_EVENT, clearLogin, readToken, readUser, saveLogin } from "../lib/authStorage";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(readToken);
  const [user, setUser] = useState(readUser);

  const login = (nextToken, nextUser) => {
    saveLogin(nextToken, nextUser);
    setToken(nextToken);
    setUser(nextUser);
  };

  const logout = () => {
    clearLogin();
    setToken(null);
    setUser(null);
  };

  useEffect(() => {
    const onSignedOut = () => {
      setToken(null);
      setUser(null);
    };
    // Another tab signed in or out. Requests already use the saved login, so
    // this tab has to show the same person.
    const onStorage = (event) => {
      if (event.key !== null && event.key !== "token" && event.key !== "user") return;
      setToken(readToken());
      setUser(readUser());
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const value = useMemo(() => ({ token, user, login, logout, isAuthed: !!token }), [token, user]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
