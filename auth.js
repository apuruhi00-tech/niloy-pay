'use strict';

const crypto = require('node:crypto');
const { db, verifyPassword } = require('./db');

const COOKIE_NAME = 'niloypay_sid';
const SESSION_DAYS = 7;

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expires
  );
  return { token, expires };
}

function buildSessionCookie(token, req) {
  const isSecure =
    req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  const maxAge = SESSION_DAYS * 86400;
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`;
}

function buildLogoutCookie() {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  if (row.status !== 'active') return null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    created_at: row.created_at,
  };
}

function destroySession(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
}

function authenticateApiKey(req) {
  let rawKey =
    req.headers['rt-uddoktapay-api-key'] ||
    req.headers['x-api-key'] ||
    req.headers['x-niloypay-key'] ||
    '';

  if (!rawKey && req.headers.authorization) {
    const m = String(req.headers.authorization).match(/^Bearer\s+(.+)$/i);
    if (m) rawKey = m[1].trim();
  }

  rawKey = String(rawKey || '').trim();
  if (!rawKey) return null;

  const keyRow = db
    .prepare(
      `SELECT k.*, u.name AS owner_name, u.email AS owner_email, u.role AS owner_role, u.status AS owner_status
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
       WHERE k.api_key = ? AND k.status = 'active'`
    )
    .get(rawKey);

  if (!keyRow || keyRow.owner_status !== 'active') return null;

  db.prepare(
    "UPDATE api_keys SET request_count = request_count + 1, last_used_at = datetime('now') WHERE id = ?"
  ).run(keyRow.id);

  return keyRow;
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.status,
    created_at: u.created_at,
  };
}

module.exports = {
  COOKIE_NAME,
  parseCookies,
  createSession,
  buildSessionCookie,
  buildLogoutCookie,
  getSessionUser,
  destroySession,
  authenticateApiKey,
  sanitizeUser,
  verifyPassword,
};
