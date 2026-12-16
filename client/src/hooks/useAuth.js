import { useLayoutEffect, useState } from "react";
import api from "@/services/api";
import { clearSession, getStoredToken, getStoredUser } from "@/lib/session";

export default function useAuth() {
  const [user, setUser] = useState(getStoredUser);
  const [expired, setExpired] = useState(false);

  function login({ user, token }) {
    localStorage.setItem("user", JSON.stringify(user));
    localStorage.setItem("token", token);
    setExpired(false);
    setUser(user);
  }

  function logout() {
    clearSession();
    setUser(null);
  }

  // Install the 401 handler before any child starts its initial session request.
  useLayoutEffect(() => {
    const sync = (event) => {
      if (event.key === "token" || event.key === null) setUser(getStoredUser());
    };
    window.addEventListener("storage", sync);
    const interceptor = api.interceptors.response.use(undefined, (error) => {
      const token = getStoredToken();
      if (error.response?.status === 401 && token &&
          error.config?.headers.Authorization === `Bearer ${token}`) {
        logout();
        setExpired(true);
      }
      return Promise.reject(error);
    });
    return () => {
      window.removeEventListener("storage", sync);
      api.interceptors.response.eject(interceptor);
    };
  }, []);

  return { user, login, logout, expired };
}
