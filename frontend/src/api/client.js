export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

const TIMEOUT_MS = 30000;
const TOKEN_KEY = "iims_session";
export const SIGNED_OUT_EVENT = "iims:signed-out";

export function sessionToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
  }
}

async function send(path, { timeoutMs = TIMEOUT_MS, ...options } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const token = sessionToken();
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: controller.signal,
    });
  } catch (err) {
    const changing = options.method && options.method !== "GET";
    if (err.name === "AbortError") {
      throw new Error(
        changing
          ? "The server took too long to answer, so this may or may not have been saved. Check the list before trying again."
          : "The server took too long to answer. Please try again."
      );
    }
    throw new Error(
      changing
        ? "Could not reach the server, so this may not have been saved. Check the list before trying again."
        : "Could not reach the server. Check that the backend is running, then press Try Again."
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (body.detail) message = body.detail;
    } catch {
    }
    if (response.status === 401 && token) {
      setSessionToken(null);
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return response;
}

async function request(path, options) {
  const response = await send(path, options);
  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  get: (path) => request(path),

  post: (path, data, { timeoutMs } = {}) => request(path, { method: "POST", body: JSON.stringify(data), timeoutMs }),
  put: (path, data) => request(path, { method: "PUT", body: JSON.stringify(data) }),
  patch: (path, data) => request(path, { method: "PATCH", body: JSON.stringify(data) }),
  delete: (path) => request(path, { method: "DELETE" }),
  blob: async (path) => (await send(path)).blob(),
};
