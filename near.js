/* PahariPath — "What's near me?" engine
 * ---------------------------------------------------------------------------
 * Drive time between any two places in Himachal, over a small real road
 * network (/roads.json, built by scripts/build-nearby.js). Straight-line
 * distance is useless in the hills, and hand-made lists always miss places;
 * this checks all 146 destinations every time, so nothing nearby is skipped.
 *
 *   PPNear.ready()                    -> Promise
 *   PPNear.find('nadaun')             -> {name, id?, key} or null (typos OK)
 *   PPNear.parse('places near Nadaun')-> same, only when the text asks "near X"
 *   PPNear.fromGPS(lat, lng)          -> {name, key:'gps', at:[lat,lng], town} or null if outside HP
 *   PPNear.list(base, maxMins)        -> [{id, mins, hike, multi}] nearest first
 *   PPNear.mins(base, id)             -> minutes or null
 *   PPNear.spots(base, maxMins)       -> small day spots (spots.json) in reach
 * ------------------------------------------------------------------------- */
(function () {
  'use strict';
  var G = null, R = null, loading = null, cache = {};
  // Other names people type.
  var ALIAS = { dharamsala: 'Dharamshala', dharmsala: 'Dharamshala', dharmshala: 'Dharamshala', mcleodganj: 'McLeod Ganj', macleodganj: 'McLeod Ganj', mcleod: 'McLeod Ganj',
    jwalaji: 'Jawalamukhi', jwalamukhi: 'Jawalamukhi', jawalaji: 'Jawalamukhi', kangra: 'Kangra Fort', kullu: 'Kullu Town', kulu: 'Kullu Town', chamba: 'Chamba Town', bir: 'Bir Billing', billing: 'Bir Billing',
    spiti: 'Kaza', lahaul: 'Keylong', karsog: 'Karsog Valley', tirthan: 'Tirthan Valley', sangla: 'Sangla Valley', pongdam: 'Pong Dam', ponglake: 'Pong Dam Wetlands', masroor: 'Masrur Rock Temple', masrur: 'Masrur Rock Temple',
    nadon: 'Nadaun', nadoun: 'Nadaun', sujanpur: 'Sujanpur Tira', andreta: 'Andretta', renuka: 'Renuka Ji Lake', renukaji: 'Renuka Ji Lake', paonta: 'Paonta Sahib', peo: 'Reckong Peo', reckongpeo: 'Reckong Peo',
    chintpurni: 'Chintpurni Temple', chintapurni: 'Chintpurni Temple', deotsidh: 'Deotsidh Baba Balak Nath', diotsidh: 'Deotsidh Baba Balak Nath', nainadevi: 'Naina Devi Temple', joginder: 'Jogindernagar', nurpur: 'Nurpur',
    'नादौन': 'Nadaun', 'हमीरपुर': 'Hamirpur', 'शिमला': 'Shimla', 'मनाली': 'Manali', 'धर्मशाला': 'Dharamshala', 'कांगड़ा': 'Kangra Fort', 'पालमपुर': 'Palampur', 'मंडी': 'Mandi', 'कुल्लू': 'Kullu Town', 'ऊना': 'Una', 'बिलासपुर': 'Bilaspur', 'सोलन': 'Solan', 'चंबा': 'Chamba Town', 'डलहौज़ी': 'Dalhousie', 'ज्वालामुखी': 'Jawalamukhi', 'करसोग': 'Karsog Valley' };

  function places() { try { return ALL || []; } catch (e) { return []; } }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFC').replace(/[^a-z0-9\u0900-\u097f]/g, ''); }
  function km(a, b) {
    var r = Math.PI / 180, x = Math.pow(Math.sin((b[0] - a[0]) * r / 2), 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.pow(Math.sin((b[1] - a[1]) * r / 2), 2);
    return 12742 * Math.asin(Math.sqrt(x));
  }
  function build(d) {
    G = d; R = {}; cache = {};
    d.e.forEach(function (x) { (R[x[0]] = R[x[0]] || []).push([x[1], x[2]]); (R[x[1]] = R[x[1]] || []).push([x[0], x[2]]); });
  }
  function ready() {
    if (G) return Promise.resolve(true);
    if (!loading) loading = fetch('/roads.json?v=20261227a').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { build(d); return true; })
      .catch(function (e) { loading = null; console.warn('[near] roads not loaded', e); return false; });
    return loading;
  }
  // Dijkstra. start: {nodeKey: minutes already spent getting to that node}
  function run(start) {
    var d = {}, done = {}, k; for (k in start) d[k] = start[k];
    for (;;) {
      var u = null; for (k in d) if (!done[k] && (u === null || d[k] < d[u])) u = k;
      if (u === null) return d;
      done[u] = 1;
      (R[u] || []).forEach(function (x) { var t = d[u] + x[1]; if (d[x[0]] == null || t < d[x[0]]) d[x[0]] = t; });
    }
  }
  function dists(base) {
    if (!G || !base) return null;
    var ck = base.key === 'gps' ? 'gps' + base.at.join() : base.key;
    if (cache[ck]) return cache[ck];
    var start = {};
    if (base.key === 'gps') {
      // Join the network at every close-by place, not only the nearest one.
      Object.keys(G.n).map(function (k) { return [k, km(base.at, G.n[k])]; }).sort(function (a, b) { return a[1] - b[1]; }).slice(0, 4)
        .forEach(function (x, i) { if (i === 0 || x[1] < 25) start[x[0]] = Math.max(2, x[1] * 2.8); });
    } else start[base.key] = 0;
    return (cache[ck] = run(start));
  }
  function byName(name) {
    var n = norm(name), p = places().find(function (x) { return norm(x.name) === n; });
    if (p) return { name: p.name, key: String(p.id), id: p.id };
    if (G) for (var k in G.n) if (!/^\d+$/.test(k) && norm(k) === n) return { name: k, key: k };
    return null;
  }
  function lev(a, b) {
    var p = [], i, j; for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) { var prev = p[0]; p[0] = i; for (j = 1; j <= b.length; j++) { var t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
    return p[b.length];
  }
  function names() {
    var l = places().map(function (p) { return { name: p.name, key: String(p.id), id: p.id }; });
    if (G) Object.keys(G.n).forEach(function (k) { if (!/^\d+$/.test(k)) l.push({ name: k, key: k }); });
    return l;
  }
  function find(text, strict) {
    var n = norm(text); if (n.length < 2) return null;
    var hit = byName(text); if (hit) return hit;
    if (ALIAS[n]) return byName(ALIAS[n]);
    if (n.length < 4) return null;
    var l = names();
    hit = l.filter(function (x) { return norm(x.name).indexOf(n) === 0; })[0]; if (hit) return hit;
    if (strict) return null;
    hit = l.filter(function (x) { return norm(x.name).indexOf(n) > 0; })[0]; if (hit) return hit;
    // spelling slips: 1 letter in short names, 2 in longer ones (whole name or its first word)
    var best = null, bd = n.length >= 7 ? 2 : 1;
    l.concat(Object.keys(ALIAS).map(function (k) { return { alias: k }; })).forEach(function (x) {
      var c = x.alias ? [x.alias] : [norm(x.name), norm(String(x.name).split(' ')[0])];
      c.forEach(function (y) { if (y.length < 4) return; var v = lev(n, y); if (v <= bd && (!best || v < best.v)) best = { v: v, x: x }; });
    });
    return best ? (best.x.alias ? byName(ALIAS[best.x.alias]) : best.x) : null;
  }
  // "places near nadaun", "nadaun ke paas", "near me", "नादौन के पास"
  function parse(q) {
    var s = String(q || '').trim(), m;
    if (/^(?:.*\b)?(?:near|around|close to)\s*(?:me|here)$|^nearby$|^mere (?:paas|pass)|^मेरे पास/i.test(s)) return { me: true };
    m = s.match(/\b(?:near(?:by)?|around|close to|next to)\s+(?:to\s+)?(.+)$/i) || s.match(/^(.+?)\s+(?:ke|k)\s+(?:paas|pass|aas ?paas|nazdeek|najdeek)\b/i) || s.match(/^(.+?)\s+के\s+(?:पास|आसपास|नज़दीक)/) || s.match(/^(.+?)\s+near\s?by\b/i);
    return m ? find(m[1].replace(/^(?:the|places|jagah)\s+/i, '')) : null;
  }
  function mins(base, id) { var d = dists(base); return d && d[id] != null ? Math.round(d[id]) : null; }
  function list(base, max) {
    var d = dists(base); if (!d) return [];
    return places().filter(function (p) { return p.id !== base.id && d[p.id] != null && d[p.id] <= (max || 120); })
      .map(function (p) { return { id: p.id, p: p, mins: Math.max(5, Math.round(d[p.id] / 5) * 5), hike: G.hike.indexOf(p.id) >= 0, multi: G.multi.indexOf(p.id) >= 0 }; })
      .sort(function (a, b) { return a.mins - b.mins; });
  }
  function spots(base, max) {
    var d = dists(base), best = {}; if (!d || !window.PPSpots) return [];
    places().forEach(function (p) {
      if (d[p.id] == null || d[p.id] > max) return;
      PPSpots.of(p.id).forEach(function (s) {
        var m = d[p.id] + (s.m || 0), k = norm(s.n);
        if (m <= max && (!best[k] || m < best[k].mins)) best[k] = { s: s, p: p, mins: Math.max(5, Math.round(m / 5) * 5) };
      });
    });
    return Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return (a.s.busy ? 15 : 0) + a.mins - (b.s.busy ? 15 : 0) - b.mins; });
  }
  function fromGPS(lat, lng) {
    if (!G) return null;
    var b = null; for (var k in G.n) { var v = km([lat, lng], G.n[k]); if (!b || v < b.v) b = { k: k, v: v }; }
    if (!b || b.v > 45) return null;
    var p = places().find(function (x) { return String(x.id) === b.k; });
    return { name: p ? p.name : b.k, key: 'gps', at: [lat, lng], town: p ? p.name : b.k };
  }
  window.PPNear = { ready: ready, find: find, parse: parse, byName: byName, list: list, mins: mins, spots: spots, fromGPS: fromGPS, names: names, _build: build };
  ready();
})();
