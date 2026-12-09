import axios from "axios";
import { SIGNED_OUT_EVENT, clearLogin, readToken } from "./authStorage";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api"
});

api.interceptors.request.use((config) => {
  const token = readToken();
  config.sentToken = token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const { response, config } = error || {};
    // Only a refusal of the CURRENT login signs the person out. A late answer to
    // a request sent before they signed in must not throw away the new login.
    // AuthContext hears the event; ProtectedRoute then shows the sign-in page,
    // while public pages (an invitation link) stay where they are.
    if (response?.status === 401 && config?.url !== "/auth/login" && config?.sentToken === readToken()) {
      clearLogin();
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    }
    return Promise.reject(error);
  }
);

export default api;
