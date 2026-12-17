import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

function dashboard(...scripts) {
  let now = Date.parse('2026-09-23T17:00:00Z');
  let nextTimer = 0;
  const timers = new Map();
  const events = new Map();
  const storage = new Map();
  const window = { addEventListener: (name, callback) => events.set(name, callback) };
  const context = createContext({
    window,
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    setTimeout(callback, delay) {
      timers.set(++nextTimer, { at: now + delay, callback });
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval() {},
  });
  for (const script of scripts) {
    runInContext(readFileSync(new URL('../' + script, import.meta.url), 'utf8'), context);
  }
  return {
    context, window, storage,
    online: () => events.get('online')(),
    advance(ms) {
      const end = now + ms;
      while (timers.size) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (timer.at > end) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
      }
      now = end;
    },
  };
}

test('a birthday outlasts an expired check-in, but the location and map expire together', () => {
  const { context } = dashboard('dashboard-state.js');
  const person = { id: 'sam', homeTowns: [{ town: 'Oslo', country: 'Norway' }] };
  const snapshot = context.DashboardState.create([person], 'Norway', { sam: '09-23' }, {});
  const checkins = { sam: { town: 'Oslo', country: 'Norway', at: '2026-09-20T12:00:00Z' } };
  const cutoff = new Date('2026-09-23T12:00:00Z');
  const active = snapshot(checkins, cutoff).tiles[0];
  assert.equal(active.place.mark, '1f3e0');
  assert.equal(active.place.map.title, 'Oslo, Norway');
  assert.equal(active.birthday, true);
  const expired = snapshot(checkins, new Date(+cutoff + 1)).tiles[0];
  assert.equal(expired.place, null);
  assert.equal(expired.birthday, true);
});

test('grid loads cached data, coalesces reconnects and ignores a timed-out native reply', () => {
  const runtime = dashboard('frame-transport.js', 'live-grid.js');
  const { context, window, storage } = runtime;
  const config = { gridUrl: 'https://example.invalid/grid', viewerToken: 'test' };
  const seen = [], requests = [];
  const body = (town) => JSON.stringify({ checkins: { sam: { town } } });
  storage.set('smart-frame.lastGrid:' + config.gridUrl, body('Cached'));
  window.FrameBridge = { fetch: (url, token, id) => requests.push(id) };
  context.LiveGrid.start(config, context.FrameTransport.grid, (checkins) => seen.push(checkins.sam.town));
  runtime.online();
  assert.equal(requests.length, 1);
  const late = requests[0];
  runtime.advance(45000);
  assert.equal(window.frameAnswers[late], undefined);
  runtime.advance(60000);
  window.frameAnswers[requests[1]](200, body('Latest'));
  assert.deepEqual(seen, ['Cached', 'Latest']);
  assert.equal(storage.get('smart-frame.lastGrid:' + config.gridUrl), body('Latest'));
});

test('weather coalesces requests per town and serves fresh conditions from cache', () => {
  const { context } = dashboard('frame-weather.js');
  const requests = [], seen = [];
  const provider = context.FrameWeather.live((url, done) => requests.push({ url, done }));
  const weather = context.FrameWeather.create(provider, false);
  const oslo = { latitude: 59.91, longitude: 10.75 };
  const paris = { latitude: 48.86, longitude: 2.35 };
  weather.read('current', oslo, (value) => seen.push(['Oslo', value.temp]));
  weather.read('current', paris, (value) => seen.push(['Paris', value.temp]));
  weather.read('current', paris, (value) => seen.push(['Paris again', value.temp]));
  assert.equal(requests.length, 2);
  const current = (temperature_2m) => JSON.stringify({ current: { temperature_2m, weather_code: 2, is_day: 1 } });
  requests[1].done(200, current(18));
  requests[0].done(200, current(12));
  weather.read('current', oslo, (value) => seen.push(['Oslo cached', value.temp]));
  assert.equal(requests.length, 2);
  assert.deepEqual(seen, [['Paris', 18], ['Paris again', 18], ['Oslo', 12], ['Oslo cached', 12]]);
});

test('the frame hides expired cached weather when the provider is offline', () => {
  const runtime = dashboard('frame-weather.js');
  const { context, storage } = runtime;
  const location = { latitude: 1, longitude: 2 };
  storage.set('smart-frame.lastWeather&latitude=1&longitude=2',
    JSON.stringify({ temp: 14, code: 2, at: Date.parse('2026-09-23T14:00:01Z') }));
  const weather = context.FrameWeather.create((type, query, done) => done(null), false);
  const seen = [];
  weather.watchLocal(location, (value) => seen.push(value && value.temp));
  assert.equal(seen.at(-1), 14);
  runtime.advance(1000);
  assert.equal(seen.at(-1), null);
});

test('the display distinguishes home, study and domestic travel', () => {
  const { context } = dashboard('dashboard-state.js');
  const oslo = { town: 'Oslo', country: 'Norway' };
  const people = [
    { id: 'home', homeTowns: [oslo], studyTowns: [oslo] },
    { id: 'study', studyTowns: [oslo] },
    { id: 'visit' },
  ];
  const snapshot = context.DashboardState.create(people, 'Norway', {}, {});
  const checkin = { ...oslo, at: '2026-09-23T11:00:00Z' };
  const checkins = { home: checkin, study: checkin, visit: checkin };
  const { tiles } = snapshot(checkins, new Date('2026-09-23T17:00:00Z'));
  assert.equal(tiles[0].place.mark, '1f3e0');
  assert.equal(tiles[1].place.mark, '1f393');
  assert.equal(tiles[2].place.mark, '1f1f3-1f1f4');
  assert.equal(tiles[2].place.suffix, '');
  assert.equal(tiles[2].place.map.title, 'Oslo, Norway');
});

test('a leap-day birthday is shown on February 28 in a non-leap year', () => {
  const { context } = dashboard('dashboard-state.js');
  const snapshot = context.DashboardState.create([{ id: 'sam' }], null, { sam: '02-29' }, {});
  assert.equal(snapshot({}, new Date(2027, 1, 27, 12)).birthdays.next.days, 1);
  assert.equal(snapshot({}, new Date(2027, 1, 28, 12)).tiles[0].birthday, true);
  assert.equal(snapshot({}, new Date(2028, 1, 28, 12)).tiles[0].birthday, false);
  assert.equal(snapshot({}, new Date(2028, 1, 29, 12)).tiles[0].birthday, true);
});
