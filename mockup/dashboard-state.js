// Display rules shared by the grid, town map and birthday banner.
var DashboardState = (function () {
  'use strict';

  var VISIBLE_MS = 72 * 60 * 60 * 1000;
  function lookup(table, key) {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
  }
  // Long country names are shortened so "Town, Country" fits on one line.
  var SHORT_COUNTRY = {
    'United Kingdom': 'UK', 'Great Britain': 'UK', 'England': 'UK', 'Scotland': 'UK',
    'Wales': 'UK', 'Northern Ireland': 'UK',
    'United States': 'USA', 'United States of America': 'USA',
    'United Arab Emirates': 'UAE', 'New Zealand': 'NZ',
    'Republic of Ireland': 'Ireland', 'Czech Republic': 'Czechia',
    'The Netherlands': 'Netherlands', 'South Korea': 'S. Korea', 'South Africa': 'S. Africa',
    'Dominican Republic': 'Dominican Rep.', 'Russian Federation': 'Russia'
  };
  function shortCountry(name) { return lookup(SHORT_COUNTRY, name) || name; }
  // Long official town names shortened on the tile, as people say them (the pop-up keeps the full name).
  var SHORT_TOWN = { 'newcastle upon tyne': 'Newcastle', 'kingston upon hull': 'Hull', 'new york city': 'New York',
                     'royal tunbridge wells': 'Tunbridge Wells', 'brighton and hove': 'Brighton' };
  function shortTown(name) { return lookup(SHORT_TOWN, plain(name)) || name; }

  // Country name (as a phone reports it) to two-letter code, for the flag emoji.
  var COUNTRY_ALIASES = {
    'uk': 'GB', 'great britain': 'GB', 'england': 'GB', 'scotland': 'GB', 'wales': 'GB',
    'northern ireland': 'GB', 'usa': 'US', 'united states of america': 'US', 'uae': 'AE',
    'republic of ireland': 'IE', 'czech republic': 'CZ', 'the netherlands': 'NL',
    'russian federation': 'RU', 'turkey': 'TR', 'ivory coast': 'CI', 'hong kong': 'HK',
    'macau': 'MO', 'macao': 'MO', 'myanmar': 'MM', 'burma': 'MM', 'turkiye': 'TR',
    'china mainland': 'CN', 'the bahamas': 'BS', 'the gambia': 'GM', 'cabo verde': 'CV',
    'swaziland': 'SZ', 'east timor': 'TL', 'palestine': 'PS', 'republic of the congo': 'CG',
    'democratic republic of the congo': 'CD', 'dr congo': 'CD', 'holy see': 'VA'
  };
  // The house, globe and flags are Twemoji pictures in emoji/ (CC BY 4.0), named by
  // their Unicode numbers, so they do not depend on the device's emoji font.
  // These codes have no flag there.
  var NO_FLAG = 'CQ EZ QO XA XB ZZ';
  var HOUSE = '1f3e0', GLOBE = '1f30d', CAP = '1f393';
  var countryCodes = null;
  // Ignores capitals, accents, apostrophe style, "&" for "and" and "St" for "Saint".
  function plain(text) {
    return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u2019/g, "'")
      .trim().toLowerCase().replace(/&/g, 'and').replace(/\bst\.? /g, 'saint ');
  }
  // The two-letter code for a country name, or '' if it is not recognised.
  function countryCode(country) {
    if (!countryCodes) {
      countryCodes = {};
      var names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
      for (var a = 65; a <= 90; a++) {
        for (var b = 65; b <= 90; b++) {
          var code = String.fromCharCode(a, b);
          // Skip retired codes, which share a name with their replacement.
          if (Intl.getCanonicalLocales('und-' + code)[0] !== 'und-' + code) { continue; }
          var name = names.of(code);
          if (name) { countryCodes[plain(name)] = code; }
        }
      }
    }
    return lookup(COUNTRY_ALIASES, plain(country)) || lookup(countryCodes, plain(country)) || '';
  }
  function flagFor(country) {
    var found = countryCode(country);
    if (!found || NO_FLAG.indexOf(found) !== -1) { return GLOBE; }
    var letter = function (i) { return (0x1F1E6 + found.charCodeAt(i) - 65).toString(16); };
    return letter(0) + '-' + letter(1);
  }
  // The big city a check-in from one of its suburbs is shown as (Clifton Hill, Australia
  // as Melbourne), from map/snap.js (tools/build-snap.py), or '' if none.
  function cityFor(c, suburbs) {
    var city = (suburbs[countryCode(c.country)] || {})[plain(c.town)] || '';
    return plain(city) === plain(c.town) ? '' : city;
  }
  function inTowns(homes, c, city) {
    return (Array.isArray(homes) ? homes : []).some(function (home) {
      return home && home.town && (plain(home.town) === plain(c.town) || (city && plain(home.town) === plain(city))) &&
             plain(shortCountry(home.country)) === plain(shortCountry(c.country));
    });
  }
  function isLeap(y) { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0); }
  // Works out who has a birthday today (ids) and the nearest within 1 to 6 days
  // ({ ids, days }, or null).
  function birthdays(now, list) {
    var today = [], next = null;
    var start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    Object.keys(list).forEach(function (id) {
      var m = /^(\d\d)-(\d\d)$/.exec(String(list[id]).trim());
      if (!m) { return; }
      var month = Number(m[1]) - 1, day = Number(m[2]);
      for (var y = now.getFullYear(); y <= now.getFullYear() + 1; y++) {
        var d = (month === 1 && day === 29 && !isLeap(y)) ? 28 : day;
        var on = new Date(y, month, d);
        // Not a real date, such as 31 June.
        if (month < 0 || month > 11 || on.getMonth() !== month) { return; }
        var away = Math.round((on - start) / 86400000);
        if (away < 0) { continue; }
        if (away === 0) { today.push(id); }
        else if (away < 7 && (!next || away < next.days)) { next = { ids: [id], days: away }; }
        else if (away < 7 && away === next.days) { next.ids.push(id); }
        return;
      }
    });
    return { today: today.sort(), next: next };
  }

  function placeFor(person, checkin, now, frameCountry, suburbs) {
    if (!checkin || typeof checkin.town !== 'string' || typeof checkin.country !== 'string') { return null; }
    var at = checkin.at ? new Date(checkin.at) : new Date(now.getTime() - checkin.hoursAgo * 3600000);
    var age = now - at;
    if (!Number.isFinite(age) || age < 0 || age > VISIBLE_MS) { return null; }
    var code = countryCode(checkin.country);
    var city = cityFor(checkin, suburbs);
    var home = inTowns(person.homeTowns, checkin, city);
    var study = !home && inTowns(person.studyTowns, checkin, city);
    var country = shortCountry(checkin.country);
    return {
      town: shortTown(city || checkin.town),
      suffix: home || study || (frameCountry && code === frameCountry) ? '' : ', ' + country,
      mark: home ? HOUSE : study ? CAP : flagFor(checkin.country),
      map: code ? {
        code: code,
        townKey: plain(checkin.town),
        title: checkin.town + (city ? ', ' + city : '') + ', ' + country,
        at: at
      } : null
    };
  }

  function create(people, country, dates, suburbs) {
    var frameCountry = country && countryCode(country);
    return function snapshot(checkins, now) {
      var occasions = birthdays(now, dates);
      var tiles = people.map(function (person) {
        return {
          person: person,
          birthday: occasions.today.indexOf(person.id) !== -1,
          place: placeFor(person, lookup(checkins, person.id), now, frameCountry, suburbs)
        };
      });
      return { tiles: tiles, birthdays: occasions };
    };
  }

  return { create: create };
})();
