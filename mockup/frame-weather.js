// Weather consumers ask for readings. The provider owns where they come from,
// and the module owns freshness, shared in-flight requests and local fallback.
var FrameWeather = (function () {
  'use strict';

  var ENDPOINT = 'https://api.open-meteo.com/v1/forecast?';
  var QUERIES = {
    current: '&current=temperature_2m,weather_code,is_day',
    forecast: '&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5'
  };
  var FRESH_MS = 30 * 60 * 1000;
  var KEEP_LOCAL_MS = 3 * 60 * 60 * 1000;
  var RETRY_MS = 60 * 1000;

  function coordinates(location) {
    if (!location || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90
        || !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180) { return ''; }
    return 'latitude=' + location.latitude + '&longitude=' + location.longitude;
  }

  function parse(type, body) {
    try {
      var data = JSON.parse(body);
      if (type === 'current') {
        var current = data.current;
        if (!Number.isFinite(current.temperature_2m) || !Number.isFinite(current.weather_code)) { return null; }
        return { temp: current.temperature_2m, code: current.weather_code, isDay: !!current.is_day };
      }

      var daily = data.daily;
      var days = daily.time.slice(0, 5).map(function (date, i) {
        return { date: date, code: daily.weather_code[i], high: daily.temperature_2m_max[i], low: daily.temperature_2m_min[i] };
      });
      return days.length && days.every(function (day) {
        return /^\d{4}-\d\d-\d\d$/.test(day.date) && Number.isFinite(day.code)
          && Number.isFinite(day.high) && Number.isFinite(day.low);
      }) ? { days: days } : null;
    } catch (e) { return null; }
  }

  function live(transport) {
    return function (type, query, done) {
      if (!query) { done(null); return; }
      transport(ENDPOINT + query + QUERIES[type], function (status, body) {
        done(status === 200 ? parse(type, body) : null);
      });
    };
  }

  function sample(code, isDay, pageNow) {
    return function (type, query, done) {
      if (type === 'current') { done({ code: code, temp: 9, isDay: isDay }); return; }
      var start = pageNow(), codes = [code, 61, 80, 2, 0];
      var days = codes.map(function (weatherCode, i) {
        var date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        var day = [date.getFullYear(), ('0' + (date.getMonth() + 1)).slice(-2), ('0' + date.getDate()).slice(-2)].join('-');
        return { date: day, code: weatherCode,
          high: 9 + i, low: 3 + (i % 3) };
      });
      done({ days: days });
    };
  }

  function create(provider, demo) {
    var cache = Object.create(null);
    var pending = Object.create(null);

    function age(reading) { return reading ? Date.now() - reading.at : Infinity; }

    function read(type, location, done) {
      var query = coordinates(location);
      if (!query && !demo) { done(null); return; }
      var key = type + ':' + query;
      var saved = cache[key];
      var elapsed = age(saved);
      if (elapsed >= 0 && elapsed < FRESH_MS
          && (type !== 'forecast' || new Date(saved.at).toDateString() === new Date().toDateString())) {
        done(saved.value);
        return;
      }
      if (pending[key]) { pending[key].push(done); return; }
      pending[key] = [done];
      provider(type, query, function (value) {
        if (value) { cache[key] = { value: value, at: Date.now() }; }
        var listeners = pending[key];
        delete pending[key];
        listeners.forEach(function (listener) { listener(value); });
      });
    }

    function watchLocal(location, show) {
      var query = coordinates(location);
      if (demo || !query) { read('current', location, show); return; }
      // Preserve the pre-refactor persistence key.
      var storageKey = 'smart-frame.lastWeather&' + query;
      var last, timer, expiry, fetching = false;
      try {
        var saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved && Number.isFinite(saved.temp)) { last = { value: saved, at: saved.at }; }
      } catch (e) { /* storage unavailable */ }

      function display() {
        clearTimeout(expiry);
        var elapsed = age(last);
        if (!(elapsed >= 0 && elapsed < KEEP_LOCAL_MS)) { show(null); return; }
        show(last.value);
        expiry = setTimeout(display, KEEP_LOCAL_MS - elapsed);
      }

      function refresh() {
        if (fetching) { return; }
        clearTimeout(timer);
        fetching = true;
        read('current', location, function (value) {
          fetching = false;
          if (value) {
            last = cache['current:' + query];
            try {
              localStorage.setItem(storageKey, JSON.stringify(Object.assign({ at: last.at }, value)));
            } catch (e) { /* storage unavailable */ }
          }
          display();
          timer = setTimeout(refresh, value ? Math.max(1, FRESH_MS - age(last)) : RETRY_MS);
        });
      }

      display();
      refresh();
      window.addEventListener('online', refresh);
    }

    return { read: read, watchLocal: watchLocal };
  }

  return { create: create, live: live, sample: sample };
})();
