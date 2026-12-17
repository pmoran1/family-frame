// Family Frame check-in service.
//
//   POST   /checkin   participant token   {"town": "...", "country": "...", "at": "<ISO time, optional>"}
//   DELETE /checkin   participant token   removes that person's check-in (pause sharing)
//   GET    /grid      viewer token   latest check-in per person
//   POST   /heartbeat viewer token   the frame's health: {"temp_c", "app_version", "last_grid_at"}
//
// Every 30 minutes a cron trigger runs checkHealth(), which sends alerts to the owner through
// ntfy.sh (topic in the NTFY_TOPIC secret; skipped if unset). Messages hold only participant IDs
// and frame facts, never a place. Only the latest heartbeat is kept.
//
// GET /grid leaves out check-ins older than 3 days; they stay in the database.
// Plain HTTP is refused. Every request carries "Authorization: Bearer <token>". Only the latest
// check-in per person is kept, and a retry carrying an older time never
// overwrites a newer one.

import { checkHealth } from './health.js';

const MAX_TEXT = 80;
const MAX_FUTURE_MS = 10 * 60 * 1000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Keep in step with VISIBLE_MS in mockup/dashboard-state.js.
const SHOWN_FOR_MS = 72 * 60 * 60 * 1000;
// `wrangler dev` on this machine has no HTTPS.
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Returns { role, person_id } for a valid, unrevoked token, otherwise null. */
async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/);
  if (!match) return null;
  const hash = await sha256Hex(match[1]);
  return env.DB.prepare(
    'SELECT role, person_id FROM tokens WHERE token_hash = ? AND revoked_at IS NULL'
  ).bind(hash).first();
}

/** Trims and collapses whitespace. Returns null if empty, too long or not text. */
function cleanText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_TEXT) return null;
  return text;
}

/**
 * A shortcut set up wrongly can send the whole street address as the country.
 * The country is its last line; anything still holding a number is refused, so
 * that no address is stored or shown.
 */
function cleanCountry(value) {
  if (typeof value !== 'string') return null;
  const text = cleanText(value.trim().split(/[\r\n\u2028]+/).pop());
  return text && !/\d/.test(text) ? text : null;
}

async function postCheckin(request, env, who) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }
  const town = cleanText(body && body.town);
  const country = cleanCountry(body && body.country);
  if (!town || !country) {
    return json({ error: `"town" and "country" are required, up to ${MAX_TEXT} characters each` }, 400);
  }

  const now = Date.now();
  let observed = now;
  if (body.at !== undefined && body.at !== null && body.at !== '') {
    observed = Date.parse(body.at);
    if (Number.isNaN(observed)) return json({ error: '"at" must be an ISO 8601 time' }, 400);
    if (observed > now + MAX_FUTURE_MS) return json({ error: '"at" is in the future' }, 400);
    if (observed < now - MAX_AGE_MS) return json({ error: '"at" is more than 7 days old' }, 400);
  }
  const observedAt = new Date(Math.min(observed, now)).toISOString();

  const result = await env.DB.prepare(
    `INSERT INTO checkins (person_id, town, country, observed_at, received_at)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (person_id) DO UPDATE SET
       town = excluded.town, country = excluded.country,
       observed_at = excluded.observed_at, received_at = excluded.received_at
     WHERE excluded.observed_at > checkins.observed_at`
  ).bind(who.person_id, town, country, observedAt, new Date(now).toISOString()).run();

  const stored = result.meta.changes > 0;
  return json({ ok: true, stored, town, country, at: observedAt });
}

async function deleteCheckin(env, who) {
  await env.DB.prepare('DELETE FROM checkins WHERE person_id = ?').bind(who.person_id).run();
  return json({ ok: true, cleared: true });
}

async function getGrid(env) {
  const { results } = await env.DB.prepare(
    'SELECT person_id, town, country, observed_at FROM checkins WHERE observed_at >= ?'
  ).bind(new Date(Date.now() - SHOWN_FOR_MS).toISOString()).all();
  const checkins = {};
  for (const row of results) {
    checkins[row.person_id] = { town: row.town, country: row.country, at: row.observed_at };
  }
  return json({ generatedAt: new Date().toISOString(), checkins });
}

/** Stores the frame's latest heartbeat, replacing the one before. */
async function postHeartbeat(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'Body must be a JSON object' }, 400);

  let temp = null;
  if (body.temp_c !== undefined && body.temp_c !== null) {
    if (typeof body.temp_c !== 'number' || !(body.temp_c >= -50 && body.temp_c <= 150)) {
      return json({ error: '"temp_c" must be a number from -50 to 150' }, 400);
    }
    temp = Math.round(body.temp_c * 10) / 10;
  }
  let version = null;
  if (body.app_version !== undefined && body.app_version !== null) {
    version = cleanText(body.app_version);
    if (!version || version.length > 32) return json({ error: '"app_version" must be text up to 32 characters' }, 400);
  }
  const now = Date.now();
  let lastGrid = null;
  if (body.last_grid_at !== undefined && body.last_grid_at !== null && body.last_grid_at !== '') {
    const t = Date.parse(body.last_grid_at);
    if (Number.isNaN(t)) return json({ error: '"last_grid_at" must be an ISO 8601 time' }, 400);
    if (t > now + MAX_FUTURE_MS) return json({ error: '"last_grid_at" is in the future' }, 400);
    lastGrid = new Date(Math.min(t, now)).toISOString();
  }

  await env.DB.prepare(
    `INSERT INTO heartbeat (id, received_at, temp_c, app_version, last_grid_at)
     VALUES (1, ?1, ?2, ?3, ?4)
     ON CONFLICT (id) DO UPDATE SET received_at = excluded.received_at, temp_c = excluded.temp_c,
       app_version = excluded.app_version, last_grid_at = excluded.last_grid_at`
  ).bind(new Date(now).toISOString(), temp, version, lastGrid).run();
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const { protocol, hostname, pathname } = new URL(request.url);
    // Refused, not redirected, so that a mistyped address is noticed.
    if (protocol !== 'https:' && !LOCAL_HOSTS.includes(hostname)) {
      return json({ error: 'Use https://' }, 403);
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!['/checkin', '/grid', '/heartbeat'].includes(pathname)) return json({ error: 'Not found' }, 404);

    const who = await authenticate(request, env);
    if (!who) return json({ error: 'Missing or invalid token' }, 401);

    if (pathname === '/grid') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      if (who.role !== 'viewer') return json({ error: 'This token cannot read the grid' }, 403);
      return getGrid(env);
    }

    if (pathname === '/heartbeat') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      if (who.role !== 'viewer') return json({ error: 'This token cannot send heartbeats' }, 403);
      return postHeartbeat(request, env);
    }

    if (who.role !== 'cousin' || !who.person_id) {
      return json({ error: 'This token cannot check in' }, 403);
    }
    if (request.method === 'POST') return postCheckin(request, env, who);
    if (request.method === 'DELETE') return deleteCheckin(env, who);
    return json({ error: 'Method not allowed' }, 405);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkHealth(env));
  },
};
