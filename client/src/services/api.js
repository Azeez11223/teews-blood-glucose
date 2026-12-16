import axios from "axios";

import { getStoredToken } from "@/lib/session";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  timeout: 15000,
});

// Attach the auth token to every request so callers don't have to repeat it.
api.interceptors.request.use((config) => {
  const token = getStoredToken();

  if (token && !config.url.startsWith("/auth/")) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

export function errorMessage(error) {
  return error.response?.data?.message || "Could not reach the server. Please try again.";
}

export default api;
