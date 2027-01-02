/* PahariPath — room types (Family Suite, Deluxe Room …) for stays with more than one kind of room.
   Loaded after app.js. Data: stay_rooms table (supabase/room-types.sql).
   A stay with no rooms works exactly as before. A stay with rooms:
   - cards show "From ₹X/night" (cheapest room right now)
   - the stay page lists each room with photos, price and guests
   - the booking form asks which room and how many; price comes from the room
   - only the server decides if a room is free (other room types stay bookable)
   - admin adds/edits rooms in Admin → Stays → "Room types". */
(function () {
  'use strict';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const INR = n => '₹' + (parseInt(n) || 0).toLocaleString('en-IN');
  const stays = () => { try { return STAYS; } catch (e) { return []; } };
  const findStay = id => stays().find(s => s.id === id);
  let ROOMS = {}; // stay_id → [rooms]
  let loadedOnce = false;

  // Price for one room for one night, by check-in month (same rule as the server, api/_lib/rooms.js).
  function priceFor(r, ymd) {
    const m = parseInt(String(ymd || '').slice(5, 7)) || (new Date().getMonth() + 1);
    const off = (r.offseason_months || []).map(Number).includes(m);
    return off && r.offseason_price ? parseInt(r.offseason_price) : parseInt(r.price);
  }
  function totalFor(r, ci, co) {
    if (!ci || !co || co <= ci) return priceFor(r, ci);
    let t = 0, d = new Date(ci + 'T00:00:00Z'); const end = new Date(co + 'T00:00:00Z');
    for (let i = 0; d < end && i < 60; i++) { t += priceFor(r, d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    return t;
  }
  const todayYMD = () => (typeof ppYMD === 'function' ? ppYMD(new Date()) : new Date().toISOString().slice(0, 10));
  const offLabel = r => {
    const ms = (r.offseason_months || []).map(Number).sort((a, b) => a - b);
    return r.offseason_price && ms.length ? `${INR(r.offseason_price)} in ${ms.map(m => MONTHS[m - 1]).join(', ')}` : '';
  };

  function applyRooms() {
    stays().forEach(s => {
      const rs = ROOMS[s.id];
      if (s._basePrice === undefined) { s._basePrice = s.price; s._basePn = s.pn; s._baseMax = s.max_guests; }
      if (rs && rs.length) {
        s._rooms = rs;
        const min = Math.min(...rs.map(r => priceFor(r, todayYMD())));
        s.pn = min; s.price = 'From ' + INR(min) + '/night';
        s.max_guests = rs.reduce((a, r) => a + (parseInt(r.max_guests) || 2) * (parseInt(r.room_count) || 1), 0);
      } else {
        delete s._rooms; s.price = s._basePrice; s.pn = s._basePn; s.max_guests = s._baseMax;
      }
    });
  }

  async function loadRooms(rerender) {
    if (typeof _sb === 'undefined') return;
    try {
      const { data, error } = await _sb.from('stay_rooms').select('*').order('sort').order('id');
      if (error) return; // table not set up yet → site works as before
      ROOMS = {};
      (data || []).filter(r => r.active !== false).forEach(r => { (ROOMS[r.stay_id] = ROOMS[r.stay_id] || []).push(r); });
      window._ppAllRooms = data || [];
      applyRooms();
      if (rerender && typeof renderStays === 'function' && document.getElementById('stgrid')) renderStays();
    } catch (e) { /* rooms optional */ }
  }

  // Re-apply after every stays reload.
  if (typeof loadStays === 'function') {
    const orig = loadStays;
    window.loadStays = async function () { const r = await orig.apply(this, arguments); await loadRooms(false); return r; };
  }
  // First load: wait for stays to arrive, then fetch rooms once.
  const t0 = Date.now();
  (function wait() {
    if (loadedOnce) return;
    if (stays().length || Date.now() - t0 > 20000) { loadedOnce = true; loadRooms(true); return; }
    setTimeout(wait, 400);
  })();

  // Booked ranges: for stays with rooms, one booking no longer blocks the whole stay.
  // The server checks room counts when the host accepts. Host-blocked dates still block everything.
  if (typeof ppBookedRanges === 'function') {
    const orig = ppBookedRanges;
    window.ppBookedRanges = async function (stayId) {
      const s = findStay(stayId);
      if (s && s._rooms) return { data: [], error: null };
      return orig.apply(this, arguments);
    };
  }

  // ── Stay page: list the rooms ─────────────────────────────────────────
  function roomCard(s, r) {
    const ph = (r.photos || []).filter(Boolean);
    const now = priceFor(r, todayYMD());
    const off = offLabel(r);
    return `<div style="border:1px solid #e6e6e2;border-radius:14px;overflow:hidden;margin-bottom:12px;background:#fff">
      ${ph.length ? `<div style="display:flex;gap:4px;overflow-x:auto;background:#f5f5f3">${ph.slice(0, 8).map((u, i) =>
        `<img src="${E(u)}" alt="${E(r.name)} photo ${i + 1}" loading="lazy" onclick="ppRoomPhotos(${s.id},${r.id},${i})" style="height:130px;width:${ph.length === 1 ? '100%' : '180px'};object-fit:cover;flex-shrink:0;cursor:pointer"/>`).join('')}</div>` : ''}
      <div style="padding:12px 14px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
          <div>
            <div style="font-size:15px;font-weight:700;color:var(--ink)">${E(r.name)}</div>
            <div style="font-size:12px;color:var(--stone);margin-top:2px">👥 Up to ${E(r.max_guests)} guest${r.max_guests > 1 ? 's' : ''} per room${r.room_count > 1 ? ` · ${E(r.room_count)} rooms like this` : ''}</div>
          </div>
          <div style="text-align:right;white-space:nowrap">
            <div style="font-family:var(--fd);font-size:18px;color:var(--pine)">${INR(now)}</div>
            <div style="font-size:10.5px;color:var(--stone)">per room / night</div>
          </div>
        </div>
        ${r.description ? `<div style="font-size:12.5px;color:#555;line-height:1.55;margin-top:8px">${E(r.description)}</div>` : ''}
        ${off ? `<div style="font-size:11.5px;color:#1e6b3c;margin-top:6px">${now < parseInt(r.price) ? `🍂 Off-season price right now (season ${E(INR(r.price))})` : `🍂 Off-season: ${E(off)}`}</div>` : ''}
        ${typeof ppBookable === 'function' && ppBookable(s) && s.status !== 'full' && s.status !== 'paused'
          ? `<button class="pay-btn" onclick="closeMo();openBookMo(${s.id},${r.id})" style="width:100%;margin-top:10px;padding:11px">${typeof ppRequestMode === 'function' && ppRequestMode() ? '📨 Request this room' : 'Book this room'}</button>` : ''}
      </div>
    </div>`;
  }

  window.ppRoomPhotos = function (stayId, roomId, i) {
    const r = (ROOMS[stayId] || []).find(x => x.id === roomId);
    if (!r || typeof openStayPhotos !== 'function') return;
    const s = findStay(stayId);
    // Reuse the stay lightbox with this room's photos.
    const orig = window.getStayPhotos;
    window.getStayPhotos = id => (id === stayId ? (r.photos || []) : orig(id));
    try { openStayPhotos(stayId, i || 0); } finally { window.getStayPhotos = orig; }
    const cap = document.querySelector('#stayLightbox .slx-caption');
    if (cap && s) cap.textContent = `${s.name} · ${r.name}`;
  };

  if (typeof openStayDetail === 'function') {
    const orig = openStayDetail;
    window.openStayDetail = function (id) {
      orig.apply(this, arguments);
      const s = findStay(id);
      if (!s || !s._rooms) return;
      const rev = document.getElementById('sdReviews');
      if (!rev) return;
      const box = document.createElement('div');
      box.id = 'sdRooms';
      box.style.cssText = 'margin-top:20px;padding-top:16px;border-top:1px solid #eee';
      box.innerHTML = `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--stone);margin-bottom:10px">🛏 Choose your room</div>` +
        s._rooms.map(r => roomCard(s, r)).join('');
      rev.parentNode.insertBefore(box, rev);
    };
  }

  // ── Rooms left for the chosen dates (from the server) ────────────────
  let AVAIL = {}, availKey = '';
  async function refreshAvail() {
    const p = picked(); if (!p) return;
    const ci = document.getElementById('ciD')?.value, co = document.getElementById('coD')?.value;
    if (!ci || !co || co <= ci) return;
    const key = p.s.id + ':' + ci + ':' + co; if (key === availKey) return; availKey = key;
    try {
      const d = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'room-availability', stay_id: p.s.id, checkin_date: ci, checkout_date: co }) }).then(r => r.json());
      if (key !== availKey) return;
      AVAIL = {}; (d.rooms || []).forEach(x => { AVAIL[x.id] = x.left; });
    } catch (e) { AVAIL = {}; }
    const s = p.s, box = document.getElementById('ppRoomPick');
    // If the chosen room sold out, move to the first room that's free.
    const cur = s._rooms.find(r => r.id === window._ppRoomId);
    if (cur && AVAIL[cur.id] === 0) { const free = s._rooms.find(r => AVAIL[r.id] !== 0); if (free) { window._ppRoomId = free.id; window._ppRoomCount = 1; } }
    if (box) box.outerHTML = pickerHTML(s);
    syncPick(); recalcBooking(s.pn);
  }
  const leftOf = r => (AVAIL[r.id] === undefined ? parseInt(r.room_count) || 1 : AVAIL[r.id]);

  // ── Booking form: room + number of rooms ──────────────────────────────
  function picked() {
    const s = (() => { try { return curBooking; } catch (e) { return null; } })();
    if (!s || !s._rooms) return null;
    const room = s._rooms.find(r => r.id === window._ppRoomId) || s._rooms[0];
    const count = Math.min(Math.max(parseInt(window._ppRoomCount) || 1, 1), Math.max(leftOf(room), 1));
    return { s, room, count };
  }

  function pickerHTML(s) {
    const p = { room: s._rooms.find(r => r.id === window._ppRoomId) || s._rooms[0] };
    const maxN = Math.max(leftOf(p.room), 1);
    const cnt = Math.min(parseInt(window._ppRoomCount) || 1, maxN);
    const tag = r => { const l = leftOf(r); return l === 0 ? ' — SOLD OUT for these dates' : (l === 1 || (l <= 2 && l < (parseInt(r.room_count) || 1))) ? ` — only ${l} left` : ''; };
    return `<div id="ppRoomPick" style="background:#f8faf8;border:1.5px solid rgba(74,124,95,.2);border-radius:12px;padding:12px 14px;margin-bottom:14px">
      <div class="fg" style="margin-bottom:10px"><label>Room type</label>
        <select class="fi" id="ppRoomSel" onchange="ppRoomChange()">${s._rooms.map(r =>
          `<option value="${r.id}" ${r.id === p.room.id ? 'selected' : ''} ${leftOf(r) === 0 ? 'disabled' : ''}>${E(r.name)} — ${INR(priceFor(r, document.getElementById('ciD')?.value || todayYMD()))}/night · up to ${E(r.max_guests)} guests${tag(r)}</option>`).join('')}</select></div>
      <div class="fg" style="margin-bottom:0"><label>Number of rooms</label>
        <select class="fi" id="ppRoomCnt" onchange="ppRoomChange()">${Array.from({ length: Math.min(maxN, 10) }, (_, i) =>
          `<option value="${i + 1}" ${i + 1 === cnt ? 'selected' : ''}>${i + 1} room${i ? 's' : ''}</option>`).join('')}</select></div>
      <div id="ppRoomNote" style="font-size:11.5px;color:var(--stone);margin-top:8px"></div>
    </div>`;
  }

  function syncPick() {
    const p = picked(); if (!p) return;
    window._ppRoomId = p.room.id; window._ppRoomCount = p.count;
    p.s.max_guests = (parseInt(p.room.max_guests) || 2) * p.count; // used by the guest-count check in app.js
    const note = document.getElementById('ppRoomNote');
    if (note) note.textContent = `Fits up to ${p.s.max_guests} guest${p.s.max_guests > 1 ? 's' : ''}. ${p.room.room_count > 1 ? `This stay has ${p.room.room_count} ${p.room.name} rooms.` : ''}`;
  }

  window.ppRoomChange = function () {
    const s = (() => { try { return curBooking; } catch (e) { return null; } })();
    if (!s || !s._rooms) return;
    const sel = document.getElementById('ppRoomSel'), cnt = document.getElementById('ppRoomCnt');
    const newId = parseInt(sel && sel.value);
    if (newId !== window._ppRoomId) { window._ppRoomId = newId; window._ppRoomCount = 1; }
    else window._ppRoomCount = parseInt(cnt && cnt.value) || 1;
    const box = document.getElementById('ppRoomPick');
    if (box) box.outerHTML = pickerHTML(s);
    syncPick();
    recalcBooking(s.pn);
  };

  if (typeof openBookMo === 'function') {
    const orig = openBookMo;
    window.openBookMo = function (id, roomId) {
      const s = findStay(id);
      if (s && s._rooms) {
        if (roomId) { window._ppRoomId = roomId; window._ppRoomCount = 1; }
        else if (!s._rooms.some(r => r.id === window._ppRoomId)) { window._ppRoomId = s._rooms[0].id; window._ppRoomCount = 1; }
      } else { window._ppRoomId = null; window._ppRoomCount = 1; }
      const r = orig.apply(this, arguments);
      syncPick();
      return r;
    };
  }

  if (typeof buildBookForm === 'function') {
    const orig = buildBookForm;
    window.buildBookForm = function (s) {
      const html = orig.apply(this, arguments);
      if (!s || !s._rooms) return html;
      const at = html.indexOf('<div class="fg-row">');
      const out = at < 0 ? pickerHTML(s) + html : html.slice(0, at) + pickerHTML(s) + html.slice(at);
      setTimeout(syncPick, 0);
      return out;
    };
  }

  if (typeof recalcBooking === 'function') {
    const orig = recalcBooking;
    window.recalcBooking = function (pn) {
      const p = picked();
      if (!p) return orig.apply(this, arguments);
      const ci = document.getElementById('ciD'), co = document.getElementById('coD');
      // Too many guests for the rooms chosen → add rooms automatically (if free), like real booking sites.
      const g = parseInt(document.getElementById('gGuests')?.value) || 1;
      const per1 = parseInt(p.room.max_guests) || 2;
      const need = Math.ceil(g / per1);
      if (need > p.count && need <= leftOf(p.room)) {
        window._ppRoomCount = need;
        const box = document.getElementById('ppRoomPick'); if (box) box.outerHTML = pickerHTML(p.s);
        syncPick(); return window.recalcBooking(pn);
      }
      setTimeout(refreshAvail, 0);
      const nights = (typeof getNights === 'function' ? getNights() : 1) || 1;
      const stayTotal = totalFor(p.room, ci && ci.value, co && co.value);
      const per = Math.round(stayTotal / nights);
      // app.js multiplies the price by the nights, so pass the average night (exact total when prices are flat).
      const r = orig.call(this, (stayTotal * p.count) / nights);
      // Label the first line with the room, e.g. "Family Suite × 2 · ₹3,000 × 2 nights".
      const line = document.querySelector('#bookingBreakdown span');
      if (line) {
        const n = (typeof getNights === 'function' ? getNights() : 1) || 1;
        line.textContent = `${p.room.name}${p.count > 1 ? ' × ' + p.count : ''} · ${per * n === stayTotal ? INR(per) + ' × ' + n + ' night' + (n !== 1 ? 's' : '') : n + ' nights (season + off-season rates)'}`;
      }
      return r;
    };
  }

  // Booking payload: which room (read by app.js when it builds the request).
  window.ppRoomPayload = function () {
    const p = picked();
    return p ? { room_id: p.room.id, room_count: p.count } : { room_id: null, room_count: 1 };
  };

  // ── Admin: Room types editor ──────────────────────────────────────────
  let editingId = null;
  function adminStaySel() { return parseInt(document.getElementById('rmStay')?.value) || 0; }

  function adminPanelHTML() {
    const opts = stays().slice().sort((a, b) => String(a.name).localeCompare(b.name))
      .map(s => `<option value="${s.id}">${E(s.name)} — ${E(s.loc || '')}${s.status === 'demo' ? ' (sample)' : ''}</option>`).join('');
    return `<div class="adm-panel" id="ppRoomsAdmin">
      <h3>🛏 Room types</h3>
      <p style="font-size:13px;color:var(--stone);margin-bottom:12px;line-height:1.6">For stays with different rooms (Family Suite, Deluxe Room…). Once a stay has room types, guests pick a room and the price comes from the room. Stays with no rooms work as before.</p>
      <select class="ai" id="rmStay" onchange="ppRmList()" style="margin-bottom:12px"><option value="">Choose a stay…</option>${opts}</select>
      <div id="rmList"></div>
      <div id="rmForm" style="display:none;border-top:1px solid #eee;padding-top:12px;margin-top:8px">
        <div style="font-weight:700;margin-bottom:8px" id="rmFormTitle">Add a room type</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <input class="ai" id="rmName" placeholder="Room name, e.g. Family Suite" maxlength="60" style="grid-column:1/-1"/>
          <input class="ai" id="rmPrice" type="number" min="100" placeholder="Season price / night (₹)"/>
          <input class="ai" id="rmOff" type="number" min="100" placeholder="Off-season price (optional)"/>
          <input class="ai" id="rmGuests" type="number" min="1" max="20" placeholder="Max guests per room"/>
          <input class="ai" id="rmCount" type="number" min="1" max="50" placeholder="How many rooms of this type"/>
        </div>
        <div style="font-size:11px;font-weight:600;text-transform:uppercase;color:var(--stone);margin:10px 0 4px">Off-season months</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px" id="rmMonths">${MONTHS.map((m, i) => `<label style="font-size:12px"><input type="checkbox" value="${i + 1}"/> ${m}</label>`).join('')}</div>
        <textarea class="ai" id="rmDesc" rows="2" maxlength="600" placeholder="Short description (optional)" style="margin-top:8px;width:100%"></textarea>
        <textarea class="ai" id="rmPhotos" rows="3" placeholder="Photo links, one per line or comma separated" style="margin-top:8px;width:100%"></textarea>
        <label class="ab" style="display:inline-block;margin-top:6px;cursor:pointer;background:#f4f5f2;color:var(--stone);border:1px solid #ddd">📷 Upload photos<input type="file" accept="image/*" multiple style="display:none" onchange="ppRmUpload(this)"/></label>
        <span id="rmUpMsg" style="font-size:12px;color:var(--stone);margin-left:8px"></span>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="ab ab-p" onclick="ppRmSave()">Save room</button>
          <button class="ab" style="background:#f4f5f2;color:var(--stone);border:1px solid #ddd" onclick="ppRmCancel()">Cancel</button>
        </div>
      </div>
    </div>`;
  }

  async function fetchStayRooms(stayId) {
    const { data, error } = await _sb.from('stay_rooms').select('*').eq('stay_id', stayId).order('sort').order('id');
    if (error) { toast(/stay_rooms/.test(error.message) ? 'Run supabase/room-types.sql in Supabase first' : 'Error: ' + error.message); return null; }
    return data || [];
  }

  window.ppRmList = async function () {
    const id = adminStaySel(), list = document.getElementById('rmList');
    ppRmCancel();
    if (!id) { list.innerHTML = ''; return; }
    list.innerHTML = '<div style="font-size:12px;color:var(--stone)">Loading…</div>';
    const rows = await fetchStayRooms(id);
    if (!rows) { list.innerHTML = ''; return; }
    window._rmRows = rows;
    list.innerHTML = (rows.length ? rows.map(r => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #f0f0ee;${r.active ? '' : 'opacity:.5'}">
        <div><b>${E(r.name)}</b>${r.active ? '' : ' (hidden)'}<div style="font-size:12px;color:var(--stone)">${INR(r.price)}${offLabel(r) ? ' · ' + E(offLabel(r)) : ''} · ${E(r.room_count)} room(s) · up to ${E(r.max_guests)} guests · 📷 ${(r.photos || []).length}</div></div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="ab" onclick="ppRmEdit(${r.id})">Edit</button>
          <button class="ab ${r.active ? 'ab-d' : ''}" onclick="ppRmToggle(${r.id},${!r.active})">${r.active ? 'Hide' : 'Show'}</button>
        </div></div>`).join('') : '<div style="font-size:12.5px;color:var(--stone);padding:6px 0">No room types yet — this stay uses its single price.</div>') +
      `<button class="ab ab-p" style="margin-top:10px" onclick="ppRmEdit(0)">+ Add room type</button>`;
  };

  window.ppRmEdit = function (id) {
    const r = id ? (window._rmRows || []).find(x => x.id === id) : null;
    editingId = r ? r.id : null;
    const v = (k, x) => { const el = document.getElementById(k); if (el) el.value = x == null ? '' : x; };
    document.getElementById('rmFormTitle').textContent = r ? 'Edit ' + r.name : 'Add a room type';
    v('rmName', r && r.name); v('rmPrice', r && r.price); v('rmOff', r && r.offseason_price);
    v('rmGuests', r ? r.max_guests : 2); v('rmCount', r ? r.room_count : 1); v('rmDesc', r && r.description);
    v('rmPhotos', r ? (r.photos || []).join('\n') : '');
    const ms = (r && r.offseason_months || []).map(Number);
    document.querySelectorAll('#rmMonths input').forEach(c => { c.checked = ms.includes(parseInt(c.value)); });
    document.getElementById('rmForm').style.display = 'block';
    document.getElementById('rmName').focus();
  };
  window.ppRmCancel = function () { editingId = null; const f = document.getElementById('rmForm'); if (f) f.style.display = 'none'; };

  window.ppRmSave = async function () {
    const stayId = adminStaySel(); if (!stayId) return toast('Choose a stay first');
    const g = k => (document.getElementById(k)?.value || '').trim();
    const name = g('rmName'), price = parseInt(g('rmPrice')), off = parseInt(g('rmOff')) || null;
    if (name.length < 2) return toast('Room name is required');
    if (!(price >= 100 && price <= 100000)) return toast('Enter the season price (₹100 – ₹1,00,000)');
    if (off !== null && !(off >= 100 && off <= 100000)) return toast('Off-season price must be ₹100 – ₹1,00,000');
    const months = Array.from(document.querySelectorAll('#rmMonths input:checked')).map(c => parseInt(c.value));
    if (off && !months.length) return toast('Tick the off-season months, or clear the off-season price');
    const photos = g('rmPhotos').split(/[\n,]+/).map(x => x.trim()).filter(x => /^https:\/\//.test(x)).slice(0, 20);
    const row = {
      stay_id: stayId, name, price, offseason_price: off, offseason_months: off ? months : [],
      max_guests: Math.min(Math.max(parseInt(g('rmGuests')) || 2, 1), 20),
      room_count: Math.min(Math.max(parseInt(g('rmCount')) || 1, 1), 50),
      description: g('rmDesc') || null, photos,
    };
    const q = editingId ? _sb.from('stay_rooms').update(row).eq('id', editingId) : _sb.from('stay_rooms').insert({ ...row, sort: (window._rmRows || []).length });
    const { error } = await q;
    if (error) return toast('Error saving room: ' + error.message);
    toast('✓ Room saved — live on the site');
    await ppRmList(); await loadRooms(true);
  };

  window.ppRmToggle = async function (id, on) {
    const { error } = await _sb.from('stay_rooms').update({ active: on }).eq('id', id);
    if (error) return toast('Error: ' + error.message);
    toast(on ? 'Room shown on the site' : 'Room hidden from the site');
    await ppRmList(); await loadRooms(true);
  };

  window.ppRmUpload = async function (input) {
    const stayId = adminStaySel(); const files = Array.from(input.files || []).filter(ppIsPhoto); input.value = '';
    if (!stayId) return toast('Choose a stay first');
    if (!files.length) return toast('Please choose photos (JPG or PNG)');
    const msg = document.getElementById('rmUpMsg'), box = document.getElementById('rmPhotos');
    const link = async ext => {
      const { data: { session } } = await _sb.auth.getSession();
      if (!session) return { error: 'Your admin session has expired — please sign in again' };
      const q = await fetch('/api/dest-admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'room-photo-upload-url', access_token: session.access_token, stayId, ext }) });
      const d = await q.json().catch(() => ({}));
      return q.ok ? d : { error: d.error || 'Could not start the photo upload' };
    };
    let ok = 0, why = '';
    const n = Math.min(files.length, 20);
    for (let i = 0; i < n; i++) {
      if (msg) msg.textContent = `Uploading ${i + 1} of ${n}…`;
      const s = await ppSendPhoto('stay-photos', files[i], link);
      if (!s.path) { why = s.error; continue; }
      const { data } = _sb.storage.from('stay-photos').getPublicUrl(s.path);
      box.value = (box.value.trim() ? box.value.trim() + '\n' : '') + data.publicUrl; ok++;
    }
    if (msg) msg.textContent = (ok ? `${ok} photo${ok > 1 ? 's' : ''} added — press Save room` : '') + (why ? `${ok ? ' · ' : ''}${n - ok} failed: ${why}` : '');
  };

  if (typeof adTab === 'function') {
    const orig = adTab;
    window.adTab = function () {
      const r = orig.apply(this, arguments);
      // Shown under the stay form (Stays tab) and under stay photos (Media tab).
      const anchor = document.getElementById('sName') || document.getElementById('stayPhotoUrls');
      if (anchor && !document.getElementById('ppRoomsAdmin')) {
        const panel = anchor.closest('.adm-panel');
        if (panel) panel.insertAdjacentHTML('afterend', adminPanelHTML());
      }
      return r;
    };
  }
})();
