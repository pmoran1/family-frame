const HEARTBEAT_SILENT_MS = 2 * 60 * 60 * 1000;
const GRID_STALE_MS = 3 * 60 * 60 * 1000;
const PERSON_QUIET_MS = 7 * 24 * 60 * 60 * 1000;
const HOT_C = 70;
// Once hot, the alert stays until it cools a little, so 69/70 does not repeat it.
const COOL_C = 65;

/** Posts a plain-text message to ntfy. Returns true if it was sent. Never throws. */
async function notify(env, title, message, priority) {
  if (!env.NTFY_TOPIC) return false;
  try {
    const response = await fetch(`${env.NTFY_URL || 'https://ntfy.sh'}/${env.NTFY_TOPIC}`, {
      method: 'POST',
      headers: { Title: title, Priority: String(priority), 'Content-Type': 'text/plain; charset=utf-8' },
      body: message,
    });
    return response.ok;
  } catch {
    return false;
  }
}

function ago(ms) {
  const hours = ms / 3600000;
  return hours < 48 ? `${Math.floor(hours)} hours` : `${Math.floor(hours / 24)} days`;
}

/**
 * Sends each alert once, when its condition starts, and forgets it when the condition
 * ends, so it can fire again. If a notification fails, keep its previous alert state
 * so the next scheduled run can retry.
 */
export async function checkHealth(env, now = Date.now()) {
  const open = new Set((await env.DB.prepare('SELECT key FROM alerts').all()).results.map((r) => r.key));
  async function track(key, active, title, message, priority = 3, recovery = null) {
    if (active && !open.has(key)) {
      if (await notify(env, title, message, priority)) {
        await env.DB.prepare('INSERT INTO alerts (key, since) VALUES (?, ?)').bind(key, new Date(now).toISOString()).run();
      }
    } else if (!active && open.has(key)) {
      if (recovery && !await notify(env, title, recovery, 3)) return;
      await env.DB.prepare('DELETE FROM alerts WHERE key = ?').bind(key).run();
    }
  }

  // Never having had a heartbeat raises nothing: the frame may not have the new app yet.
  const beat = await env.DB.prepare('SELECT * FROM heartbeat WHERE id = 1').first();
  if (beat) {
    const silent = now - Date.parse(beat.received_at) > HEARTBEAT_SILENT_MS;
    await track('silent', silent, 'Frame is silent',
      `Frame has been silent since ${beat.received_at.slice(0, 16).replace('T', ' ')} UTC`, 4,
      'Frame is back: heartbeats have resumed');
    // While silent, its last report is old news, so the other two keep their state.
    if (!silent) {
      await track('hot', beat.temp_c !== null && (beat.temp_c >= HOT_C || (open.has('hot') && beat.temp_c >= COOL_C)),
        'Frame is hot', `Frame temperature is ${beat.temp_c} C`, 4);
      const gridAge = beat.last_grid_at ? now - Date.parse(beat.last_grid_at) : 0;
      await track('grid', gridAge > GRID_STALE_MS, 'Frame is not updating',
        `Frame has not fetched the grid for ${ago(gridAge)} but is still online`);
    }
  }

  // A person with no check-in at all counts from when their first token was issued.
  const { results: people } = await env.DB.prepare(
    `SELECT t.person_id AS id, MIN(t.created_at) AS issued, c.observed_at AS seen
     FROM tokens t LEFT JOIN checkins c ON c.person_id = t.person_id
     WHERE t.role = 'cousin' AND t.revoked_at IS NULL AND t.person_id IS NOT NULL
     GROUP BY t.person_id`
  ).all();
  for (const c of people) {
    const since = Date.parse(c.seen || c.issued);
    const name = c.id.charAt(0).toUpperCase() + c.id.slice(1);
    const days = Math.floor((now - since) / 86400000);
    await track(`cousin:${c.id}`, now - since > PERSON_QUIET_MS, 'Participant offline',
      c.seen ? `${name} hasn't checked in for ${days} days` : `${name} has never checked in (code issued ${days} days ago)`);
  }
}
