import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api, SIGNED_OUT_EVENT, sessionToken, setSessionToken } from "../api/client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [status, setStatus] = useState(() => (sessionToken() ? "checking" : "signed-out"));
  const [user, setUser] = useState(null);

  const loadAccount = useCallback(async () => {
    try {
      setUser(await api.get("/api/auth/me"));
      setStatus("signed-in");
    } catch (err) {
      setStatus(err.status === 401 ? "signed-out" : "offline");
    }
  }, []);

  useEffect(() => {
    if (sessionToken()) loadAccount();
  }, [loadAccount]);

  const retry = () => {
    if (!sessionToken()) {
      setStatus("signed-out");
      return;
    }
    setStatus("checking");
    loadAccount();
  };

  useEffect(() => {
    const onSignedOut = () => {
      setUser(null);
      setStatus("signed-out");
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const signIn = async (email, password) => {
    const session = await api.post("/api/auth/sign-in", { email, password });
    setSessionToken(session.token);
    setUser(session.account);
    setStatus("signed-in");
    return session.account;
  };

  const finishFirstPassword = () => setUser((current) => ({ ...current, must_change_password: false }));

  const signOut = async () => {
    try {
      await api.post("/api/auth/sign-out");
    } catch {
    }
    setSessionToken(null);
    setUser(null);
    setStatus("signed-out");
  };

  const updateProfile = async (changes) => {
    const next = await api.put("/api/auth/me", { full_name: user.full_name, email: user.email, ...changes });
    setUser(next);
    return next;
  };

  return (
    <AuthContext.Provider value={{ status, user, signIn, signOut, finishFirstPassword, updateProfile, retry }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
