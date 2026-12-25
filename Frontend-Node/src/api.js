// Centralized API URL helper for MediConnect AI.
// In local dev, VITE_API_BASE_URL is empty and Vite proxies /api/* to http://localhost:5001.
// In production, set VITE_API_BASE_URL to the deployed Node.js backend origin (no trailing slash).

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(
  /\/+$/,
  ""
);

export function apiUrl(path) {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalized}`;
}

export async function apiJson(path, options = {}) {
  const { token, headers = {}, ...rest } = options;
  const response = await fetch(apiUrl(path), {
    ...rest,
    headers: {
      Accept: "application/json",
      ...(rest.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok || data.success === false) {
    const error = new Error(
      data.error || data.message || `Request failed (HTTP ${response.status})`
    );
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}
