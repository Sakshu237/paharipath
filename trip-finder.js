/*!
 * PahariPath Trip Finder — "I don't know where to go"
 * Second mode inside "Plan your trip" (#plansec).
 * The traveller gives: starting city, date, nights, who is going, interests,
 * how far they're happy to travel and whether they want it quiet.
 * We score all 146 places (season, travel time from their city, crowd
 * prediction, interests, group type) and suggest the best few. "Plan this
 * trip" fills the normal planner and runs runFC(), so the forecast and the
 * day-by-day itinerary appear — with the journey from their city on day 1
 * and the last day (itinerary.js reads window.PPTrip.travel()).
 *
 * Uses from app.js: ALL, PLACE_COORDS, ZS, JOURNEY_OVR, selectPlanPlace, toast.
 * Uses window.PP_CROWD (crowd-predict.js) when loaded.
 * Travel times are estimates from straight-line distance with road factors —
 * tune ROAD below if they feel off.
 */
(function () {
  'use strict';

  /* ---------- tuning ---------- */
  var ROAD = {
    PLAINS_FACTOR: 1.25, PLAINS_KMH: 55,   // highways outside HP
    HILL_FACTOR: 1.6, HILL_KMH: 30,        // hill roads inside HP
    HIGH_EXTRA: 1.35,                      // Spiti, Lahaul, high Kinnaur/Chamba
    ZONE_KMH: { kangra: 40 }               // Kangra valley: broad low hills on good highways (Una–Kangra–Dharamshala)
  };

  // Where people start from. kind: hill = inside HP, road = drive in, far = fly/train in.
  var ORIGINS = [
    ['Delhi', 28.61, 77.21, 'road'], ['Gurugram', 28.46, 77.03, 'road'], ['Noida', 28.54, 77.39, 'road'],
    ['Chandigarh', 30.73, 76.78, 'road'], ['Ambala', 30.38, 76.78, 'road'], ['Ludhiana', 30.90, 75.85, 'road'],
    ['Jalandhar', 31.33, 75.58, 'road'], ['Amritsar', 31.63, 74.87, 'road'], ['Pathankot', 32.27, 75.65, 'road'],
    ['Jammu', 32.73, 74.86, 'road'], ['Dehradun', 30.32, 78.03, 'road'], ['Jaipur', 26.91, 75.79, 'road'],
    ['Mumbai', 19.08, 72.88, 'far'], ['Bengaluru', 12.97, 77.59, 'far'], ['Hyderabad', 17.39, 78.49, 'far'],
    ['Kolkata', 22.57, 88.36, 'far'], ['Chennai', 13.08, 80.27, 'far'], ['Pune', 18.52, 73.86, 'far'],
    ['Ahmedabad', 23.02, 72.57, 'far'], ['Lucknow', 26.85, 80.95, 'far'],
    ['Shimla', 31.10, 77.17, 'hill'], ['Manali', 32.24, 77.19, 'hill'], ['Kullu', 31.96, 77.11, 'hill'],
    ['Dharamshala', 32.22, 76.32, 'hill'], ['Palampur', 32.11, 76.54, 'hill'], ['Mandi', 31.71, 76.93, 'hill'],
    ['Hamirpur', 31.68, 76.52, 'hill'], ['Nadaun', 31.78, 76.35, 'hill'], ['Una', 31.47, 76.27, 'hill'],
    ['Bilaspur', 31.33, 76.76, 'hill'], ['Solan', 30.91, 77.10, 'hill'], ['Chamba', 32.55, 76.13, 'hill'],
    ['Nahan', 30.56, 77.30, 'hill']
  ];
  // Where drive-in travellers enter the hills.
  var GATEWAYS = [
    ['Kiratpur', 31.18, 76.57], ['Parwanoo', 30.84, 76.96], ['Una', 31.47, 76.27],
    ['Pathankot', 32.27, 75.65], ['Paonta Sahib', 30.44, 77.62]
  ];
  // Airports for travellers from far cities. min = hours saved before we suggest it over Chandigarh.
  var AIRPORTS = [
    ['Chandigarh airport', 30.67, 76.79, 'plains', 0],
    ['Dharamshala (Gaggal) airport', 32.16, 76.26, 'hill', 3],
    ['Kullu (Bhuntar) airport', 31.88, 77.15, 'hill', 4]
  ];

  var INTERESTS = [
    ['nature', '🌲 Nature'], ['offbeat', '🧭 Offbeat'], ['adventure', '🧗 Adventure'],
    ['trek', '🥾 Treks'], ['spiritual', '🛕 Spiritual'], ['culture', '🎭 Culture'], ['snow', '❄️ Snow']
  ];
  // How they get around. Changes travel time, route text, a few safety rules, and day-trip wording in itinerary.js.
  var TRANSPORT = [['car', '🚗 Own car'], ['bike', '🏍️ Bike'], ['bus', '🚌 Bus'], ['taxi', '🚕 Taxi']];
  var MODE = { car: { f: 1, word: 'by car' }, bike: { f: 1.1, word: 'by bike' }, bus: { f: 1.3, word: 'by bus' }, taxi: { f: 1, word: 'by taxi' } };
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WHO = [['couple', 'Couple', '2'], ['family', 'Family', '4'], ['friends', 'Friends', '3'], ['solo', 'Solo', '1']];
  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  var HIGH_ZONES = { spiti: 1, lahaul: 1 };
  var NEAR_NAME = { Kullu: 'Kullu Town', Chamba: 'Chamba Town' };   // town -> name in the road network

  /* ---------- "worth the trip" levels (from the Trip-Worthy Levels sheet) ----------
   * A = trip-worthy: can be the main suggestion for anyone, from anywhere.
   * B = add-on: shown only as "add on the way" under its main place (ADDON_OF).
   * Anything else = local stop: suggested only to travellers already in Himachal.
   * BEST_FOR limits some A places to travellers who picked that interest. */
  var TRIP_WORTHY = [15, 36, 31, 135, 32, 35, 4, 17, 46, 77, 78, 82, 11, 85, 86, 29, 26, 87, 88, 90, 65, 6, 72, 55, 45, 41, 54,
    105, 48, 42, 1, 8, 81, 24, 126, 57, 21, 133, 132, 119, 64, 120, 144, 34, 9, 20, 12, 116, 104, 84, 100, 103, 56, 96, 61];
  var BEST_FOR = {
    trekkers: [81, 24, 126, 57, 21, 133, 132, 119, 64, 120, 144, 34, 9, 20, 12, 116],
    pilgrims: [104, 84, 100, 103, 56, 96],
    roadtrip: [1, 8],
    birders: [61]
  };
  // add-on place id -> main place id
  var ADDON_OF = {
    22: 31, 33: 31, 30: 31, 16: 36, 5: 135, 23: 11, 28: 11, 44: 85, 3: 85, 63: 85, 114: 85, 123: 85,
    112: 86, 134: 86, 111: 86, 137: 86, 122: 86, 113: 86, 117: 86, 136: 86, 138: 86, 118: 86, 43: 86,
    25: 77, 79: 77, 53: 77, 83: 82, 115: 82, 59: 82, 58: 82, 80: 82, 60: 82, 139: 4, 128: 4, 18: 17, 7: 17,
    49: 46, 27: 26, 66: 26, 89: 87, 127: 87, 69: 87, 93: 90, 91: 90, 92: 90, 67: 65, 70: 65, 95: 6, 97: 6,
    73: 72, 75: 72, 76: 72, 74: 72, 62: 72, 19: 45, 68: 54, 121: 54, 10: 54, 2: 54, 13: 54, 37: 54,
    107: 105, 38: 105, 106: 105, 50: 105, 52: 105, 39: 105, 40: 105, 14: 105, 51: 105, 125: 48,
    109: 42, 108: 42, 110: 42, 124: 42, 47: 42
  };
  function tierOf(id) { return TRIP_WORTHY.indexOf(id) >= 0 ? 'A' : ADDON_OF[id] ? 'B' : 'C'; }
  function bestFor(id) { for (var k in BEST_FOR) if (BEST_FOR[k].indexOf(id) >= 0) return k; return 'everyone'; }
  function addonsFor(id) {
    var byId = {}; places().forEach(function (p) { byId[p.id] = p; });
    return Object.keys(ADDON_OF).filter(function (k) { return ADDON_OF[k] === id && byId[+k]; }).map(function (k) { return byId[+k].name; });
  }

  var st = { mode: 'know', transport: loadT(), origin: null, who: 'couple', interests: [], maxH: 'auto', quiet: true, pace: 'relaxed', results: [], showAll: false };

  function loadT() { try { var v = localStorage.getItem('pp_transport'); return MODE[v] ? v : 'car'; } catch (e) { return 'car'; } }
  function saveT(v) { try { localStorage.setItem('pp_transport', v); } catch (e) { /* storage blocked */ } }

  /* ---------- anonymous trip log (no names, phones or emails) ----------
   * One row per real choice: which city people start from, where they go, when,
   * for how long and how they travel. Used to decide where car/bike rental makes sense.
   * Table: trip_intents (insert-only for visitors, readable by admin) — see supabase/trip-intents.sql */
  var _logged = {};
  function logIntent(source, p, extra) {
    try {
      if (typeof _sb === 'undefined' || !_sb || !p) return;
      var x = extra || {};
      var row = {
        source: source, place_id: p.id, place_name: String(p.name || '').slice(0, 80), zone: String(p.zone || '').slice(0, 40),
        origin: String((x.origin && x.origin.name) || (window.PP_ORIGIN && window.PP_ORIGIN.name) || '').slice(0, 60) || null,
        transport: st.transport, start_date: x.date || null, nights: x.nights || null, who: x.who || st.who || null
      };
      var key = [source, row.place_id, row.origin, row.transport, row.start_date, row.nights].join('|');
      if (_logged[key]) return; _logged[key] = 1;
      _sb.from('trip_intents').insert(row).then(function () {}, function () {});
    } catch (e) { /* logging must never break planning */ }
  }

  /* ---------- app.js globals (shared top-level bindings between classic scripts) ---------- */
  /* global ALL, PLACE_COORDS, ZS, JOURNEY_OVR, selectPlanPlace, toast, runFC */
  function places() { try { return ALL || []; } catch (e) { return []; } }
  function coords() { try { return PLACE_COORDS || {}; } catch (e) { return {}; } }
  function seasons() { try { return ZS || {}; } catch (e) { return {}; } }
  function overrides() { try { return JOURNEY_OVR || {}; } catch (e) { return {}; } }

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"'`]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]; }); }
  function km(a, b, c, d) {
    var R = 6371, r = Math.PI / 180, dl = (c - a) * r, dn = (d - b) * r;
    var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  // Real snow chance for a date, from the Snow Finder (live forecast within ~15 days, else the
  // monthly snow line). Falls back to the same snow-line table if snow-finder.js isn't loaded.
  var SNOW_LINE = { 0: [2200, 1800], 1: [2300, 1900], 2: [2900, 2400], 3: [3800, 3200], 4: [4500, 4000], 5: [5500, 5000],
    6: [6000, 5500], 7: [6000, 5500], 8: [5000, 4500], 9: [4200, 3600], 10: [3300, 2800], 11: [2600, 2000] };
  var _snow = { key: '', lv: null };
  function ymdOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function snowLevel(p, date) {
    var key = ymdOf(date);
    if (_snow.key !== key) {
      _snow.key = key; _snow.lv = null;
      try { if (window.PPSnow && PPSnow.levelFor) _snow.lv = PPSnow.levelFor(key); } catch (e) { _snow.lv = null; }
    }
    if (_snow.lv && _snow.lv[p.id] != null) return _snow.lv[p.id];
    var b = SNOW_LINE[date.getMonth()], a = alt(p);
    return a >= b[0] ? 3 : a >= b[1] ? 2 : 1;
  }

  function alt(p) { var m = String(p.altitude || '').replace(/,/g, '').match(/\d+/); return m ? +m[0] : 1500; }
  function fmtH(h) { if (h < 1) return 'under 1h'; var r = Math.round(h * 2) / 2; return '~' + (r % 1 ? Math.floor(r) + '½' : r) + 'h'; }
  function todayISO() { var d = new Date(); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); }

  function bestMonths(txt) {
    var set = {}, any = false;
    String(txt || '').replace(/\([^)]*\)/g, '').split(',').forEach(function (seg) {
      var m = seg.toLowerCase().match(/[a-z]{3}/g);
      if (!m) return;
      m = m.filter(function (x) { return x in MONTHS; });
      if (!m.length) return;
      var a = MONTHS[m[0]], b = MONTHS[m[m.length - 1]];
      for (var i = a; ; i = (i + 1) % 12) { set[i] = 1; any = true; if (i === b) break; }
    });
    return any ? set : null;
  }

  /* ---------- travel time ---------- */
  function hillHours(aLat, aLng, p, c) {
    var f = ROAD.HILL_FACTOR;
    var z = String(p.zone || '').toLowerCase();
    if (HIGH_ZONES[z] || (alt(p) > 2600 && (z === 'kinnaur' || z === 'chamba'))) f *= ROAD.HIGH_EXTRA;
    return km(aLat, aLng, c[0], c[1]) * f / (ROAD.ZONE_KMH[z] || ROAD.HILL_KMH);
  }
  function plainsHours(a, b, c, d) { return km(a, b, c, d) * ROAD.PLAINS_FACTOR / ROAD.PLAINS_KMH; }

  // origin: {name, lat, lng, kind}. Returns {hours, route, far} or null.
  function travelFrom(o, p) {
    var c = coords()[p.id];
    if (!o || !c) return null;
    if (o.kind === 'hill') {
      // Real road network (near.js) when it's loaded; straight-line estimate until then.
      var rm = null;
      try { var nb = window.PPNear && PPNear.byName(NEAR_NAME[o.name] || o.name); rm = nb ? PPNear.mins(nb, p.id) : null; } catch (e) { rm = null; }
      return { hours: rm != null ? rm / 60 : hillHours(o.lat, o.lng, p, c), route: 'by road' };
    }
    if (o.kind === 'road') {
      var best = null;
      GATEWAYS.forEach(function (gw) {
        var ph = plainsHours(o.lat, o.lng, gw[1], gw[2]), hh = hillHours(gw[1], gw[2], p, c), h = ph + hh;
        if (!best || h < best.hours) best = { hours: h, plains: ph, hill: hh, route: 'by road via ' + gw[0] };
      });
      return best;
    }
    // far: fly in, then drive
    var base = null, opts = [];
    AIRPORTS.forEach(function (ap) {
      var h = ap[3] === 'plains'
        ? Math.min.apply(null, GATEWAYS.map(function (gw) { return plainsHours(ap[1], ap[2], gw[1], gw[2]) + hillHours(gw[1], gw[2], p, c); }))
        : hillHours(ap[1], ap[2], p, c);
      opts.push({ ap: ap, h: h });
    });
    base = opts[0];
    opts.slice(1).forEach(function (x) { if (base.h - x.h >= x.ap[4] && x.h < base.h) base = x; });
    var hub = base.ap[0] + (base.ap[0].indexOf('Chandigarh') === 0 ? ' (or a train to Chandigarh/Kalka)' : ' (flights via Delhi)');
    return { hours: base.h, route: 'by road after you fly into ' + hub, far: true, hub: hub };
  }

  // travelFrom() + the chosen transport (slower by bus, a bit slower by bike).
  function travelMode(o, p) {
    var t = travelFrom(o, p); if (!t) return null;
    var m = MODE[st.transport] || MODE.car;
    var h = t.hours * m.f;
    // Buses (overnight Volvos) run about as fast as a car on the plains highways; they only lose time
    // on hill roads (stops, slower climbs). So the bus factor applies to the hill part of the journey only.
    if (st.transport === 'bus' && t.plains != null) h = t.plains + t.hill * m.f;
    var r = { hours: h, route: t.route, far: t.far, hub: t.hub, mode: st.transport };
    r.route = t.far ? String(t.route).replace(/^by road/, m.word) : String(t.route).replace(/^by road/, m.word);
    return r;
  }

  function maxHoursFor(nights) {
    if (st.maxH !== 'auto') return +st.maxH;
    // 3 nights allows an overnight bus/drive from Delhi to Jibhi/Tirthan/Kasol (estimates run ~1h high)
    var h = nights <= 1 ? 6 : nights === 2 ? 8 : nights <= 5 ? 12 : 16;
    // An overnight bus travels while you sleep, so on 3+ night trips it can take a little longer.
    if (st.transport === 'bus' && nights >= 3) h += 1;
    return h;
  }

  /* ---------- scoring ---------- */
  function score(p, o, date, nights) {
    var m = date.getMonth(), a = alt(p), z = String(p.zone || '').toLowerCase();
    var ovr = overrides()[p.id];
    if (ovr && ovr.verdict === 'not_recommended') return null;
    var tr = travelMode(o, p);
    if (!tr) return null;
    var cap = maxHoursFor(nights);
    if (tr.hours > cap) return null;

    var wantSnow = st.interests.indexOf('snow') >= 0;

    // Worth the journey? Add-ons and local stops are never the main pick for someone
    // travelling in from outside Himachal; locals can still get them, ranked lower.
    var tier = tierOf(p.id), local = o.kind === 'hill';
    if (tier !== 'A' && !local) return null;
    if (local && p.name === (NEAR_NAME[o.name] || o.name)) return null;   // they're already there
    var want = function (i) { return st.interests.indexOf(i) >= 0; };
    var bf = bestFor(p.id);
    if (bf === 'trekkers' && !want('trek') && !want('adventure')) return null;
    if (bf === 'pilgrims' && !want('spiritual')) return null;
    if (bf === 'roadtrip' && (!want('adventure') || nights < 4 || st.who === 'family')) return null;
    if (bf === 'birders' && (!want('nature') || [10, 11, 0, 1, 2].indexOf(m) < 0)) return null;
    // Road or trail closed for the season on that date (crowd-predict.js knows) — never suggest it.
    var pr = null;
    try { if (window.PP_CROWD) pr = window.PP_CROWD.predict(p, date); } catch (e) { pr = null; }
    if (pr && pr.closed) return null;
    // Treks and high passes are seasonal: outside their months they're snowbound or unsafe,
    // even when the crowd engine hasn't marked them closed (low "crowd" there just means nobody can go).
    var bmT = bestMonths(p.bestTime), offSeason = (pr && pr.inSeason === false) || (bmT ? !bmT[m] : false);
    var isTrek = bf === 'trekkers' || (p.vibes || []).indexOf('trek') >= 0;
    if (isTrek && offSeason && (bf === 'trekkers' || a >= 2800)) return null;
    if (isTrek && st.who === 'family' && a > 3500) return null;
    var zs = (seasons()[z] || seasons().kullu || [])[m] || 'good';
    var closedHigh = HIGH_ZONES[z] && zs === 'snow';
    if (closedHigh && (st.who === 'family' || !wantSnow)) return null;

    // Asked for snow: only places where snow is actually likely/possible on that date count.
    // (Was "any winter month above 2000 m", which made Haripurdhar win almost every time.)
    var snowLvl = wantSnow ? snowLevel(p, date) : 0;
    if (wantSnow && snowLvl < 2) return null;

    // Someone already in Himachal and within an easy drive: a small nearby place (Andretta from Nadaun)
    // is a real suggestion, so it barely loses to a famous one further away.
    var easy = local && tr.hours <= 2.5;
    var s = tier === 'A' ? 0 : tier === 'B' ? (easy ? -4 : -20) : (easy ? -10 : -40), why = [];
    var modeNote = '';
    if (st.transport === 'bike') {
      var iceLvl = wantSnow ? snowLvl : snowLevel(p, date);
      if (iceLvl >= 2 || zs === 'snow') { s -= 35; modeNote = 'Snow and ice on the road — not safe on a bike on these dates'; }
      if (zs === 'rain') s -= 10;
      if (!modeNote && ((p.vibes || []).indexOf('adventure') >= 0 || bf === 'roadtrip')) s += 8;
    }
    if (st.transport === 'bus' && (HIGH_ZONES[z] || a > 3000)) { s -= 15; modeNote = 'Few buses go this high — expect a change of bus and a long day'; }
    if (wantSnow) {
      s += snowLvl === 3 ? 45 : 25;
      why.push(snowLvl === 3 ? 'Snow likely' : 'Snow possible');
    } else {
      var bm = bestMonths(p.bestTime);
      var inBest = bm ? !!bm[m] : false;
      if (inBest) { s += 30; why.push('Best season'); } else s -= 10;
    }
    s += ({ good: 15, dry: 10, warn: 0, warm: 0, rain: -35 })[zs] || 0;
    if (zs === 'rain') why.push('Monsoon — check roads');
    if (zs === 'snow') s += wantSnow ? 10 : (a > 2500 ? -30 : -10);
    if (closedHigh) s -= 40;
    if (ovr && ovr.verdict === 'caution') s -= 20;


    var vibes = p.vibes || [];
    var picked = st.interests.filter(function (i) { return i !== 'snow'; });
    // A trek counts as a "Treks" match even when its tags only say adventure/nature (e.g. Triund, Kheerganga).
    var hits = picked.filter(function (i) { return vibes.indexOf(i) >= 0 || (i === 'trek' && isTrek); });
    s += hits.length * 15;
    if (picked.length && !hits.length) s -= 60;   // places that match the answer always come before ones that don't
    hits.forEach(function (h) { why.push(h.charAt(0).toUpperCase() + h.slice(1)); });

    var crowd = pr && isFinite(pr.value) ? pr.value : (p.crowd || 30);
    // Off-season "quiet" isn't a selling point (it's quiet because it's the wrong time), so no bonus/tag for it.
    if (st.quiet) { s += (60 - crowd) * (offSeason ? 0.2 : 0.5); if (crowd < 35 && !offSeason) why.push('Quiet · ' + Math.round(crowd) + '% crowd'); }
    else s += crowd * 0.05;

    // Short trips: every hour on the road hurts. Longer trips have time for the journey, so hours
    // up to a comfortable limit cost little — otherwise 4 and 6 days gave the same nearby picks.
    var easyH = nights <= 2 ? 0 : nights === 3 ? 4 : nights <= 5 ? 6 : 9;
    s -= Math.min(tr.hours, easyH) * 0.5 + Math.max(0, tr.hours - easyH) * (nights <= 2 ? 4 : 3);
    if (nights < 3 && a > 3000) s -= 20;
    if (st.who === 'family') { if (a > 3500) s -= 25; if (a > 2700 && (p.crowd || 30) < 10) s -= 10; }
    if (st.who === 'couple' && (vibes.indexOf('nature') >= 0 || vibes.indexOf('offbeat') >= 0)) s += 5;
    if ((st.who === 'friends' || st.who === 'solo') && (vibes.indexOf('adventure') >= 0 || vibes.indexOf('trek') >= 0)) s += 6;

    var inBestM = (function () { var b = bestMonths(p.bestTime); return b ? !!b[m] : false; })();
    return { p: p, s: s, tr: tr, crowd: crowd, why: why.slice(0, 4), match: !picked.length || hits.length > 0,
      d: { hits: hits, snowLvl: snowLvl, inBest: inBestM, offSeason: offSeason, month: m, nights: nights, alt: a, vibes: vibes, modeNote: modeNote, origin: o } };
  }

  // A plain-language "Why this place?" built from the same facts the score used.
  function whyLine(r) {
    var d = r.d || {}, p = r.p, tr = r.tr, parts = [];
    var mw = (MODE[tr.mode] || MODE.car).word;
    var trip = tr.far ? 'An easy reach after you fly in' : 'About ' + fmtH(tr.hours).replace('~', '') + ' ' + mw + ' from ' + (d.origin ? d.origin.name : 'you');
    var fit = tr.hours <= (d.nights <= 2 ? 6 : d.nights <= 3 ? 9 : 12) ? ', which fits a ' + d.nights + '-night trip' : '. It is a long journey, so it suits longer trips';
    parts.push(trip + fit + '.');
    var more = [];
    if (d.snowLvl === 3) more.push('snow is likely around your dates');
    else if (d.snowLvl === 2) more.push('there is a chance of snow');
    else if (d.inBest) more.push(MONTH_NAMES[d.month] + ' is one of its best months');
    if (st.quiet && r.crowd < 35 && !d.offSeason) more.push('it should be quiet on your dates (about ' + Math.round(r.crowd) + '% crowd)');
    if (d.hits && d.hits.length) more.push('it matches what you enjoy: ' + d.hits.join(' and '));
    if (st.who === 'family' && d.alt < 2700) more.push('the altitude is gentle for a family');
    else if (st.who === 'couple' && (d.vibes.indexOf('nature') >= 0 || d.vibes.indexOf('offbeat') >= 0)) more.push('it is peaceful, good for couples');
    else if ((st.who === 'friends' || st.who === 'solo') && (d.vibes.indexOf('adventure') >= 0 || d.vibes.indexOf('trek') >= 0)) more.push('there is plenty of adventure for ' + (st.who === 'solo' ? 'a solo traveller' : 'a group of friends'));
    if (more.length) { var last = more.pop(); parts.push((more.length ? more.join(', ') + ' and ' : '') + last + '.'); parts[1] = parts[1].charAt(0).toUpperCase() + parts[1].slice(1); }
    return parts.join(' ');
  }

  function suggest() {
    var o = st.origin, date = new Date(val('tfDate') || todayISO()), nights = Math.max(1, Math.min(14, parseInt(val('tfNights'), 10) || 2));
    var list = places().map(function (p) { return score(p, o, date, nights); }).filter(Boolean).sort(function (a, b) { return b.s - a.s; });
    st.noMatch = false;
    var picked = st.interests.filter(function (i) { return i !== 'snow'; });
    if (picked.length && st.maxH === 'auto') {
      // Too few places match what they enjoy within the usual travel time? Look a bit further for
      // matching places (flagged "Long journey") before falling back to places that don't match.
      var hit = list.filter(function (r) { return r.match; });
      if (hit.length < 2) {
        var near = {}; hit.forEach(function (r) { near[r.p.id] = 1; });
        st.maxH = '16';
        try {
          places().map(function (p) { return score(p, o, date, nights); }).filter(Boolean).forEach(function (r) {
            if (r.match && !near[r.p.id]) { r.why = r.why.slice(0, 3).concat('Long journey'); hit.push(r); }
          });
        } finally { st.maxH = 'auto'; }
        hit.sort(function (a, b) { return b.s - a.s; });
      }
      if (hit.length) list = hit.concat(list.filter(function (r) { return !r.match; }));
      else if (list.length) st.noMatch = true;   // nothing matches on these dates — say so on screen
    }
    if (!list.length && st.maxH === 'auto') {
      st.maxH = '16';
      try { list = places().map(function (p) { return score(p, o, date, nights); }).filter(Boolean).sort(function (a, b) { return b.s - a.s; }); }
      finally { st.maxH = 'auto'; }
      list.forEach(function (r) { r.why = r.why.slice(0, 3).concat('Long journey'); });
    }
    // Spread the top picks across valleys.
    var top = [], zones = {};
    var bar = list.length ? list[0].s - 25 : 0;   // only spread out among genuinely good options
    list.forEach(function (r) { var z = r.p.zone || ''; if (top.length < 3 && !zones[z] && r.s >= bar) { zones[z] = 1; top.push(r); } });
    list.forEach(function (r) { if (top.indexOf(r) < 0) top.push(r); });
    return top.slice(0, 8);
  }

  /* ---------- itinerary hook ---------- */
  window.PPTrip = {
    // Used by itinerary.js: travel from the chosen city to this place, or null.
    travel: function (p) {
      if (!p) return null;
      // Old "Suggest a place" mode, or the simplified app's "Travelling from" city (window.PP_ORIGIN from simple.js).
      var o = st.origin && st.mode === 'suggest' ? st.origin : (window.PP_ORIGIN || null);
      if (!o) return null;
      var t = travelMode(o, p);
      return t ? { from: o.name, hours: t.hours, label: fmtH(t.hours), route: t.route, far: !!t.far, mode: st.transport } : null;
    },
    // Transport, shared with itinerary.js ("Getting around" pills).
    transports: TRANSPORT,
    getTransport: function () { return st.transport; },
    setTransport: function (v) { if (!MODE[v]) return; st.transport = v; saveT(v); var w = document.getElementById('tfMode'); if (w) w.querySelectorAll('.tf-pill').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === v); }); },
    log: function (source, p, extra) { logIntent(source, p, extra); },
    setMode: setMode, run: run, plan: plan, pick: pick, toggle: toggle, more: function () { st.showAll = true; renderResults(); },
    _score: score, _travelFrom: travelFrom, _state: st, _origins: ORIGINS, _suggest: function () { return suggest(); },
    // Used by simple.js (the simplified app shell).
    travelFrom: travelFrom, tierOf: tierOf, origins: ORIGINS, fmtH: fmtH,
    // opts: {origin:{name,lat,lng,kind}, date:Date, nights, interests:[], who, limit}
    suggestFor: function (opts) {
      var keep = { interests: st.interests, who: st.who, maxH: st.maxH, quiet: st.quiet };
      st.interests = opts.interests || []; st.who = opts.who || 'couple'; st.maxH = 'auto'; st.quiet = true;
      try {
        var run1 = function () {
          return places().map(function (p) { return score(p, opts.origin, opts.date, opts.nights || 2); })
            .filter(Boolean).sort(function (a, b) { return b.s - a.s; });
        };
        var list = run1();
        // Only show places that match the answer (a trek answer shouldn't get Karsog as filler).
        // Too few matches nearby? Add matching places a bit further away, flagged as a long journey.
        var hit = list.filter(function (r) { return r.match; });
        if (hit.length < 2 && (opts.interests || []).length) {
          var near = {}; hit.forEach(function (r) { near[r.p.id] = 1; });
          st.maxH = 16;
          run1().forEach(function (r) { if (r.match && !near[r.p.id]) { r.why = r.why.slice(0, 3).concat('Long journey'); hit.push(r); } });
          st.maxH = 'auto';
        }
        if (hit.length) list = hit;
        // Nothing within reach for these days (e.g. 2 days from Jaipur, or snow far away):
        // show the nearest good options anyway, flagged as a long journey, instead of an empty screen.
        if (!list.length) {
          st.maxH = 16; list = run1();
          list.forEach(function (r) { r.why = r.why.slice(0, 3).concat('Long journey'); });
        }
        var top = [], zones = {}, bar = list.length ? list[0].s - 25 : 0;
        list.forEach(function (r) { var z = r.p.zone || ''; if (top.length < 3 && !zones[z] && r.s >= bar) { zones[z] = 1; top.push(r); } });
        list.forEach(function (r) { if (top.indexOf(r) < 0) top.push(r); });
        return top.slice(0, opts.limit || 3);
      } finally { st.interests = keep.interests; st.who = keep.who; st.maxH = keep.maxH; st.quiet = keep.quiet; }
    }
  };

  /* ---------- UI ---------- */
  function val(id) { var e = document.getElementById(id); return e ? e.value : ''; }

  function injectStyles() {
    if (document.getElementById('tfStyles')) return;
    var s = document.createElement('style');
    s.id = 'tfStyles';
    s.textContent = [
      '.tf-modes{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap}',
      '.tf-mode{min-height:44px;padding:0 18px;border-radius:999px;border:1.5px solid rgba(255,255,255,.3);background:transparent;color:#fff;font:600 14px var(--fb);cursor:pointer}',
      '.tf-mode.on{background:#fff;color:var(--pine);border-color:#fff}',
      '#tfForm{display:none;margin-bottom:18px}',
      '.tf-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}',
      '@media(max-width:768px){.tf-grid{grid-template-columns:1fr 1fr}}',
      '.tf-grid .pi,.tf-grid .psel{width:100%;box-sizing:border-box;font-size:16px}',
      '.tf-grid select option{color:#1c2420}',
      '.tf-lbl{display:block;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.09em;color:rgba(255,255,255,.55);margin:0 0 8px}',
      '.tf-pills{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}',
      '.tf-pill{min-height:40px;padding:0 14px;border-radius:999px;border:1.5px solid rgba(255,255,255,.25);background:transparent;color:#fff;font:600 13px var(--fb);cursor:pointer}',
      '.tf-pill.on{background:#9fd3b0;border-color:#9fd3b0;color:#123222}',
      '.tf-go{width:100%;min-height:50px;margin-top:4px}',
      '#tfResults{display:none;margin-bottom:18px}',
      '.tf-head{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:rgba(255,255,255,.5);margin:0 0 12px}',
      '.tf-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
      '@media(max-width:900px){.tf-cards{grid-template-columns:1fr}}',
      '.tf-card{background:#faf9f6;color:var(--ink);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px;font-family:var(--fb);border:2px solid transparent}',
      '.tf-card.on{border-color:#9fd3b0}',
      '.tf-top{display:flex;gap:12px;align-items:flex-start}',
      '.tf-emo{font-size:34px;line-height:1}',
      '.tf-name{font-family:var(--fd);font-size:22px;font-weight:700;color:var(--pine);line-height:1.1}',
      '.tf-dist{font-size:12.5px;color:#5a6a5d;margin-top:2px}',
      '.tf-desc{font-size:13.5px;line-height:1.5;color:#3d4a40}',
      '.tf-chips{display:flex;flex-wrap:wrap;gap:6px}',
      '.tf-chip{font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:#e3efe6;color:#1f4a32}',
      '.tf-chip.warn{background:#fbefe7;color:#8a4526}',
      '.tf-why{font-size:13.5px;line-height:1.5;color:#2b3a30;background:#f1f6f2;border-left:3px solid #4a7c5f;border-radius:8px;padding:8px 10px}',
      '.tf-route{font-size:13px;line-height:1.45;background:#eaf0f6;color:#23466b;border-radius:10px;padding:8px 10px}',
      '.tf-plan{min-height:46px;border:none;border-radius:10px;background:var(--pine);color:#fff;font:700 14px var(--fb);cursor:pointer;margin-top:auto}',
      '.tf-more{margin-top:12px;min-height:42px;border:1.5px solid rgba(255,255,255,.35);background:none;color:#fff;border-radius:999px;padding:0 16px;font:600 13px var(--fb);cursor:pointer}',
      '.tf-empty{background:rgba(255,255,255,.08);border-radius:12px;padding:16px;color:#fff;font-size:14px;line-height:1.5}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function originOptions() {
    var groups = [['road', 'Drive in from'], ['far', 'Fly / train in from'], ['hill', 'Already in Himachal']];
    return '<option value="">Select your city…</option><option value="__loc">📍 My current location</option>' +
      groups.map(function (gp) {
        return '<optgroup label="' + gp[1] + '">' + ORIGINS.filter(function (o) { return o[3] === gp[0]; })
          .map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[0]) + '</option>'; }).join('') + '</optgroup>';
      }).join('');
  }

  function build() {
    var sec = document.getElementById('plansec');
    var form = sec && sec.querySelector('.plan-form');
    if (!form || document.getElementById('tfForm')) return;
    injectStyles();

    var modes = document.createElement('div');
    modes.className = 'tf-modes';
    modes.innerHTML = '<button type="button" class="tf-mode on" id="tfModeKnow" onclick="PPTrip.setMode(\'know\')">📍 I know where to go</button>' +
      '<button type="button" class="tf-mode" id="tfModeSuggest" onclick="PPTrip.setMode(\'suggest\')">✨ Suggest a place for me</button>';
    form.parentNode.insertBefore(modes, form);

    var box = document.createElement('div');
    box.id = 'tfForm';
    box.innerHTML =
      '<div class="tf-grid">' +
        '<div class="pg"><label for="tfOrigin">Starting from</label><select class="psel" id="tfOrigin" onchange="PPTrip.pick(this.value)">' + originOptions() + '</select></div>' +
        '<div class="pg"><label for="tfDate">Travel date</label><input type="date" class="pi" id="tfDate"/></div>' +
        '<div class="pg"><label for="tfNights">Nights</label><input type="number" class="pi" id="tfNights" value="3" min="1" max="14"/></div>' +
        '<div class="pg"><label for="tfMax">Max travel one way</label><select class="psel" id="tfMax" onchange="PPTrip._state.maxH=this.value">' +
          '<option value="auto">Auto (fits the trip)</option><option value="4">Up to 4 hours</option><option value="6">Up to 6 hours</option><option value="8">Up to 8 hours</option><option value="12">Up to 12 hours</option><option value="99">Any distance</option></select></div>' +
      '</div>' +
      '<span class="tf-lbl">Who is going</span><div class="tf-pills" id="tfWho">' +
        WHO.map(function (w) { return '<button type="button" class="tf-pill' + (w[0] === st.who ? ' on' : '') + '" data-v="' + w[0] + '" onclick="PPTrip.toggle(\'who\',\'' + w[0] + '\')">' + w[1] + '</button>'; }).join('') + '</div>' +
      '<span class="tf-lbl">How will you travel?</span><div class="tf-pills" id="tfMode">' +
        TRANSPORT.map(function (t) { return '<button type="button" class="tf-pill' + (t[0] === st.transport ? ' on' : '') + '" data-v="' + t[0] + '" onclick="PPTrip.toggle(\'transport\',\'' + t[0] + '\')">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<span class="tf-lbl">What do you enjoy? (pick any)</span><div class="tf-pills" id="tfInt">' +
        INTERESTS.map(function (i) { return '<button type="button" class="tf-pill" data-v="' + i[0] + '" onclick="PPTrip.toggle(\'int\',\'' + i[0] + '\')">' + i[1] + '</button>'; }).join('') + '</div>' +
      '<span class="tf-lbl">Trip style</span><div class="tf-pills" id="tfStyle">' +
        '<button type="button" class="tf-pill on" data-v="quiet" onclick="PPTrip.toggle(\'quiet\',true)">🤫 Quiet &amp; offbeat</button>' +
        '<button type="button" class="tf-pill" data-v="any" onclick="PPTrip.toggle(\'quiet\',false)">Crowds are fine</button>' +
        '<button type="button" class="tf-pill on" data-v="relaxed" onclick="PPTrip.toggle(\'pace\',\'relaxed\')">🧘 Relaxed pace</button>' +
        '<button type="button" class="tf-pill" data-v="packed" onclick="PPTrip.toggle(\'pace\',\'packed\')">⚡ Packed days</button>' +
      '</div>' +
      '<button type="button" class="pfbtn tf-go" onclick="PPTrip.run()">Suggest places →</button>';
    form.parentNode.insertBefore(box, form.nextSibling);

    var res = document.createElement('div');
    res.id = 'tfResults';
    box.parentNode.insertBefore(res, box.nextSibling);

    var d = document.getElementById('tfDate');
    if (d) { d.value = todayISO(); d.min = new Date().toISOString().slice(0, 10); }
  }

  function setMode(m) {
    st.mode = m;
    var sec = document.getElementById('plansec');
    var form = sec && sec.querySelector('.plan-form');
    var sug = m === 'suggest';
    if (form) form.style.display = sug ? 'none' : '';
    document.getElementById('tfForm').style.display = sug ? 'block' : 'none';
    document.getElementById('tfResults').style.display = sug && st.results.length ? 'block' : 'none';
    document.getElementById('tfModeKnow').classList.toggle('on', !sug);
    document.getElementById('tfModeSuggest').classList.toggle('on', sug);
    if (!sug) { // back to normal planner: forget the start city so it isn't added to other plans
      var pr = document.getElementById('planRes');
      if (pr && pr.classList.contains('show') && document.getElementById('ppPlace').value) { try { runFC(); } catch (e) { /* planner not ready */ } }
    } else {
      var pr2 = document.getElementById('planRes');
      if (pr2 && !st.chosen) pr2.classList.remove('show');
    }
  }

  function toggle(kind, v) {
    if (kind === 'who') st.who = v;
    if (kind === 'int') { var i = st.interests.indexOf(v); if (i >= 0) st.interests.splice(i, 1); else st.interests.push(v); }
    if (kind === 'quiet') st.quiet = v;
    if (kind === 'pace') st.pace = v;
    if (kind === 'transport' && MODE[v]) { st.transport = v; saveT(v); }
    var mark = function (id, on) { var w = document.getElementById(id); if (w) w.querySelectorAll('.tf-pill').forEach(function (b) { b.classList.toggle('on', on(b.getAttribute('data-v'))); }); };
    mark('tfWho', function (x) { return x === st.who; });
    mark('tfMode', function (x) { return x === st.transport; });
    mark('tfInt', function (x) { return st.interests.indexOf(x) >= 0; });
    mark('tfStyle', function (x) { return x === 'quiet' ? st.quiet : x === 'any' ? !st.quiet : x === st.pace; });
  }

  function pick(v) {
    if (!v) { st.origin = null; return; }
    if (v === '__loc') {
      if (!navigator.geolocation) { notify('Location is not available on this device — pick your city instead'); return; }
      notify('Finding your location…');
      navigator.geolocation.getCurrentPosition(function (pos) {
        var la = pos.coords.latitude, ln = pos.coords.longitude;
        var inHP = la > 30.3 && la < 33.3 && ln > 75.6 && ln < 79.1;
        var far = km(la, ln, 30.73, 76.78) > 700;
        st.origin = { name: 'your location', lat: la, lng: ln, kind: inHP ? 'hill' : far ? 'far' : 'road' };
        notify('Got it — starting from your location');
      }, function () {
        notify('Could not get your location — pick your city instead');
        var sel = document.getElementById('tfOrigin'); if (sel) sel.value = '';
        st.origin = null;
      }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
      return;
    }
    var o = ORIGINS.filter(function (x) { return x[0] === v; })[0];
    st.origin = o ? { name: o[0], lat: o[1], lng: o[2], kind: o[3] } : null;
  }

  function notify(msg) { try { toast(msg); } catch (e) { /* toast not loaded */ } }

  function run() {
    if (!st.origin) { notify('Please choose where you are starting from'); var s = document.getElementById('tfOrigin'); if (s) s.focus(); return; }
    st.results = suggest();
    st.showAll = false;
    if (st.results[0]) logIntent('suggest', st.results[0].p, { origin: st.origin, date: val('tfDate') || null, nights: parseInt(val('tfNights'), 10) || null });
    st.chosen = null;
    renderResults();
    var r = document.getElementById('tfResults');
    if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderResults() {
    var el = document.getElementById('tfResults');
    if (!el) return;
    el.style.display = 'block';
    var nights = parseInt(val('tfNights'), 10) || 2;
    if (!st.results.length) {
      el.innerHTML = '<div class="tf-empty">No place fits all of that for these dates within ' + (st.maxH === '99' ? 'reach' : maxHoursFor(nights) + ' hours of ' + esc(st.origin.name)) +
        '. Try more nights, a longer travel limit, or fewer interests.</div>';
      return;
    }
    var list = st.showAll ? st.results : st.results.slice(0, 3);
    var note = '';
    if (st.noMatch) {
      var names = st.interests.filter(function (i) { return i !== 'snow'; }).map(function (i) {
        var f = INTERESTS.filter(function (x) { return x[0] === i; })[0]; return f ? f[1].replace(/^\S+\s/, '') : i;
      });
      var d = new Date(val('tfDate') || todayISO());
      note = '<div class="tf-route" style="background:#fbefe7;color:#8a4526;margin-bottom:12px">⚠️ No ' + esc(names.join(' or ').toLowerCase()) +
        ' are in season around ' + d.getDate() + ' ' + MONTH_NAMES[d.getMonth()] + ' within reach of ' + esc(st.origin.name) +
        ' (most high treks close for winter). These quiet places suit your dates instead — or try other dates or interests.</div>';
    }
    el.innerHTML = '<div class="tf-head">✨ Our picks for you · from ' + esc(st.origin.name) + ' · ' + nights + ' night' + (nights > 1 ? 's' : '') + '</div>' + note +
      '<div class="tf-cards">' + list.map(card).join('') + '</div>' +
      (!st.showAll && st.results.length > 3 ? '<button type="button" class="tf-more" onclick="PPTrip.more()">Show ' + (st.results.length - 3) + ' more ideas</button>' : '');
  }

  function card(r) {
    var p = r.p, tr = r.tr, long = tr.hours > 9;
    var chips = r.why.map(function (w) { return '<span class="tf-chip' + (/monsoon/i.test(w) ? ' warn' : '') + '">' + esc(w) + '</span>'; }).join('');
    return '<div class="tf-card' + (st.chosen === p.id ? ' on' : '') + '">' +
      '<div class="tf-top"><div class="tf-emo">' + esc(p.emoji || '🏔️') + '</div><div><div class="tf-name">' + esc(p.name) + '</div>' +
      '<div class="tf-dist">' + esc(p.district) + ' · ' + esc(p.altitude || '') + '</div></div></div>' +
      '<div class="tf-desc">' + esc(p.famousFor || p.desc || '') + '</div>' +
      '<div class="tf-chips">' + chips + '</div>' +
      '<div class="tf-why"><b>Why this place?</b> ' + esc(whyLine(r)) + '</div>' +
      (r.d && r.d.modeNote ? '<div class="tf-route" style="background:#fbefe7;color:#8a4526">⚠️ ' + esc(r.d.modeNote) + '</div>' : '') +
      (function () { var a = addonsFor(p.id).slice(0, 3); return a.length ? '<div class="tf-desc"><b>Add on the way:</b> ' + esc(a.join(' · ')) + '</div>' : ''; })() +
      '<div class="tf-route">' + (tr.far ? '✈️ Fly into ' + esc(tr.hub) + ', then ' + fmtH(tr.hours) + ' ' + esc((MODE[tr.mode] || MODE.car).word) : ({ car: '🚗 ', bike: '🏍️ ', bus: '🚌 ', taxi: '🚕 ' }[tr.mode] || '🚗 ') + fmtH(tr.hours) + ' from ' + esc(st.origin.name) + ' ' + esc(tr.route)) +
        (long ? ({ bike: '. Long ride: start before sunrise or break it overnight.', bus: '. Long journey: an overnight bus works best.', taxi: '. Long journey: start before sunrise or break it overnight.' }[tr.mode] || '. Long drive: start before sunrise or break it overnight.') : '') + '</div>' +
      '<button type="button" class="tf-plan" onclick="PPTrip.plan(' + Number(p.id) + ')">Plan this trip →</button>' +
      '</div>';
  }

  function plan(id) {
    var p = places().filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    st.chosen = id;
    renderResults();
    var who = WHO.filter(function (w) { return w[0] === st.who; })[0] || WHO[0];
    window.PP_FINDER = { type: st.who === 'solo' ? 'friends' : st.who, pace: st.pace };
    logIntent('plan', p, { origin: st.origin, date: val('tfDate') || null, nights: parseInt(val('tfNights'), 10) || null });
    var set = function (i, v) { var e = document.getElementById(i); if (e) e.value = v; };
    set('ppDate', val('tfDate') || todayISO());
    set('ppNights', Math.max(1, Math.min(14, parseInt(val('tfNights'), 10) || 2)));
    set('ppTravellers', who[2]);
    try { selectPlanPlace(p.id, p.name + ' — ' + p.district); } catch (e) { notify('Could not open the planner — please refresh'); }
    // runFC() scrolls to the itinerary once it is ready.
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
