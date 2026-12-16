// Room types (stay_rooms table — see supabase/room-types.sql).
// A stay with no active rooms behaves exactly as before: one price, one booking blocks the whole stay.
// A stay with rooms: each booking holds `room_count` rooms of one type, and the stay is only
// "full" for a room type when every room of that type is taken on an overlapping date.

async function getRooms(stayId, headers, SUPABASE_URL) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/stay_rooms?stay_id=eq.${encodeURIComponent(stayId)}&active=eq.true&select=*&order=sort.asc,id.asc`, { headers });
  if (!r.ok) return []; // table not created yet → behave like a stay without rooms
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

// Price for one room for one night, using the check-in month for season / off-season.
function roomPrice(room, checkinDate) {
  const month = parseInt(String(checkinDate || '').slice(5, 7)) || 0;
  const off = Array.isArray(room.offseason_months) && room.offseason_months.map(Number).includes(month);
  return off && room.offseason_price ? parseInt(room.offseason_price) : parseInt(room.price);
}

// Is there room for `wantCount` rooms of `roomId` between the dates?
// `others` = overlapping bookings that hold rooms (confirmed / live payment holds), excluding this one.
// A whole-stay booking (room_id null) at a stay with rooms blocks everything, as before.
function roomsLeft(room, others) {
  let used = 0;
  for (const o of others || []) {
    if (!o.room_id) return 0;
    if (String(o.room_id) === String(room.id)) used += parseInt(o.room_count) || 1;
  }
  return Math.max((parseInt(room.room_count) || 1) - used, 0);
}

// Total for one room across the stay, pricing every night by its own month (like real booking sites:
// a 28 Feb → 2 Mar stay pays off-season for Feb and season for Mar).
function roomTotal(room, checkin, checkout) {
  let total = 0, d = new Date(checkin + 'T00:00:00Z');
  const end = new Date(checkout + 'T00:00:00Z');
  for (let i = 0; d < end && i < 60; i++) { total += roomPrice(room, d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return total;
}

// Rooms left per room type for a date range (confirmed bookings + live payment holds).
async function availability(stayId, checkin, checkout, headers, SUPABASE_URL) {
  const list = await getRooms(stayId, headers, SUPABASE_URL);
  if (!list.length) return [];
  const r = await fetch(`${SUPABASE_URL}/rest/v1/bookings?stay_id=eq.${encodeURIComponent(stayId)}&status=in.(confirmed,pending_payment)&checkin_date=lt.${encodeURIComponent(checkout)}&checkout_date=gt.${encodeURIComponent(checkin)}&select=id,room_id,room_count`, { headers });
  const held = r.ok ? await r.json() : null;
  if (!Array.isArray(held)) return list.map(x => ({ id: x.id, left: parseInt(x.room_count) || 1 }));
  return list.map(x => ({ id: x.id, left: roomsLeft(x, held) }));
}

module.exports = { getRooms, roomPrice, roomsLeft, roomTotal, availability };
