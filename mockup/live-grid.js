// Owns the last accepted grid, with one refresh at a time across boot,
// the regular interval, reconnects and retries.
var LiveGrid = (function () {
  'use strict';

  var REFRESH_MS = 30 * 60 * 1000;
  var RETRY_MS = 60 * 1000;

  function gridFrom(text) {
    try {
      var data = JSON.parse(text);
      return data && data.checkins && typeof data.checkins === 'object' && !Array.isArray(data.checkins)
        ? data.checkins : null;
    } catch (e) { return null; }
  }

  function start(config, fetchGrid, onGrid, sendHeartbeat) {
    var cacheKey = 'smart-frame.lastGrid:' + config.gridUrl;
    var timeKey = 'smart-frame.lastGridAt:' + config.gridUrl;
    var lastGridAt = '';
    var requestPending = false;
    var retry;
    var cached;

    try {
      cached = gridFrom(localStorage.getItem(cacheKey));
      lastGridAt = localStorage.getItem(timeKey) || '';
    } catch (e) { /* storage unavailable */ }
    if (cached) { onGrid(cached); }

    function refresh() {
      if (requestPending) { return; }
      clearTimeout(retry);
      requestPending = true;
      fetchGrid(config.gridUrl, config.viewerToken, function (status, body) {
        requestPending = false;
        var checkins = status === 200 && gridFrom(body);
        if (!checkins) {
          retry = setTimeout(refresh, RETRY_MS);
          return;
        }

        lastGridAt = new Date().toISOString();
        try {
          localStorage.setItem(cacheKey, body);
          localStorage.setItem(timeKey, lastGridAt);
        } catch (e) { /* storage unavailable */ }
        onGrid(checkins);
      });
    }

    refresh();
    setInterval(refresh, REFRESH_MS);
    window.addEventListener('online', refresh);

    if (sendHeartbeat) {
      var heartbeatUrl = config.gridUrl.replace(/\/grid$/, '/heartbeat');
      function beat() { sendHeartbeat(heartbeatUrl, config.viewerToken, lastGridAt); }
      setTimeout(beat, RETRY_MS);
      setInterval(beat, REFRESH_MS);
    }
  }

  return { start: start };
})();
