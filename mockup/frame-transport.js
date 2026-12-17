// The desktop browser uses XHR. The Android frame delegates to native HTTPS.
var FrameTransport = (function () {
  'use strict';

  var answers = window.frameAnswers = Object.create(null);
  var sequence = 0;

  function nativeRequest(send, done) {
    var id = ++sequence;
    var timeout = setTimeout(function () { answers[id](0, ''); }, 45000);
    answers[id] = function (status, body) {
      clearTimeout(timeout);
      delete answers[id];
      done(status, body);
    };
    try {
      send(id);
    } catch (e) {
      if (answers[id]) { answers[id](0, ''); }
    }
  }

  function browserRequest(url, token, done) {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open('GET', url);
      if (token) { xhr.setRequestHeader('Authorization', 'Bearer ' + token); }
      xhr.timeout = 20000;
      xhr.onload = function () { done(xhr.status, xhr.responseText); };
      xhr.onerror = xhr.ontimeout = function () { done(0, ''); };
      xhr.send();
    } catch (e) {
      done(0, '');
    }
  }

  function grid(url, token, done) {
    if (window.FrameBridge) {
      nativeRequest(function (id) { window.FrameBridge.fetch(url, token, id); }, done);
    } else { browserRequest(url, token, done); }
  }

  function weather(url, done) {
    if (window.FrameBridge) {
      nativeRequest(function (id) { window.FrameBridge.fetchWeather(url, id); }, done);
    } else { browserRequest(url, null, done); }
  }

  return { grid: grid, weather: weather };
})();
