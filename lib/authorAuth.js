const API_BASE = 'https://payment.nguedition.com';
const TOKEN_KEY = 'ngu_author_token';
const SET_KEY = 'ngu_author_set_token';

export function getAuthorToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearAuthorToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export function isAuthorLoggedIn() {
  return !!getAuthorToken();
}

export function getSetToken() {
  return sessionStorage.getItem(SET_KEY);
}

async function post(path, body, withAuth = false) {
  const headers = { 'Content-Type': 'application/json' };
  if (withAuth) headers.Authorization = `Bearer ${getAuthorToken()}`;
  return fetch(`${API_BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

// purpose: 'first' (première connexion) ou 'reset' (mot de passe oublié)
export async function requestAuthorLogin(email, purpose = 'first') {
  const res = await post('/api/author/request-login', { email, purpose });
  if (!res.ok) throw new Error('request failed');
}

export async function loginAuthor(email, password) {
  const res = await post('/api/author/login', { email, password });
  if (res.status === 429) throw new Error('too_many');
  if (!res.ok) throw new Error('invalid');
  const data = await res.json();
  localStorage.setItem(TOKEN_KEY, data.token);
  return data;
}

export async function verifyAuthorToken(token) {
  const res = await post('/api/author/verify', { token });
  if (!res.ok) throw new Error('invalid link');
  const data = await res.json();
  localStorage.setItem(TOKEN_KEY, data.token);
  if (data.set_token) sessionStorage.setItem(SET_KEY, data.set_token);
  return data;
}

export async function setAuthorPassword(password) {
  const res = await post('/api/author/set-password', { set_token: getSetToken(), password });
  if (res.status === 400) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error === 'weak' ? 'weak' : 'expired');
  }
  if (!res.ok) throw new Error('failed');
  const data = await res.json();
  localStorage.setItem(TOKEN_KEY, data.token);
  sessionStorage.removeItem(SET_KEY);
  return data;
}

export async function authorFetchJson(path, options = {}) {
  const { method = 'GET', body } = options;
  const headers = { Authorization: `Bearer ${getAuthorToken()}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    clearAuthorToken();
    window.location.href = '/auteur';
    throw new Error('Session expirée');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Erreur API: ${res.status}`);
    err.code = data.error;
    throw err;
  }
  return data;
}
