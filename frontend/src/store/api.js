// Thin fetch wrapper for the Sentra backend. Adds the Bearer token and turns error responses into ApiError.
const BASE = (import.meta.env?.VITE_API_URL || '/api').replace(/\/$/, '');
const TOKEN_KEY = 'sentra.token';

export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t) => {
  if (t) sessionStorage.setItem(TOKEN_KEY, t);
  else sessionStorage.removeItem(TOKEN_KEY);
};

let onUnauthorized = () => {};
/** Called when a request that carried a token comes back 401 (expired token, or the account was deactivated). */
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

export class ApiError extends Error {
  constructor(message, { status = 0, field, errors } = {}) {
    super(message);
    this.status = status;
    this.field = field;
    this.errors = errors;
  }
}

/**
 * api('/incidents', { method: 'POST', form })   -> multipart (FormData)
 * api('/auth/login', { method: 'POST', body })  -> JSON
 */
export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (form) payload = form; // the browser sets the multipart boundary itself
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.');
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }

  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(data?.message || 'Something went wrong. Try again.', {
      status: res.status,
      field: data?.field,
      errors: data?.errors,
    });
  }
  return data;
}
