// /api/dest-admin.js
// Consolidated endpoint for everything under "Destinations control":
// add / edit / delete destinations, and Plan-My-Journey verdict overrides.
// One file, routed by `action`, to stay under Vercel's Hobby 12-function cap
// (same pattern as /api/crowd.js).
//
// REQUEST BODY (POST, JSON): { action, ...fields, access_token }
//   action: 'add'            — create a brand-new destination
//   action: 'update'         — edit fields on an existing destination (built-in or added)
//   action: 'delete'         — remove a destination (soft-delete for built-ins)
//   action: 'restore'        — undo a delete
//   action: 'journey-set'    — force a Plan My Journey verdict for a destination
//   action: 'journey-clear'  — remove the override, go back to the formula

// /api/dest-admin.js
// Consolidated endpoint for "Destinations control" AND "PAHADI Task control".
// One file, routed by `action`, to stay under Vercel's Hobby 12-function cap
// (same pattern as /api/crowd.js).
//
// REQUEST BODY (POST, JSON): { action, ...fields, access_token }
//   -- Destinations (admin only) --
//   action: 'add'            — create a brand-new destination
//   action: 'update'         — edit fields on an existing destination (built-in or added)
//   action: 'delete'         — remove a destination (soft-delete for built-ins)
//   action: 'restore'        — undo a delete
//   action: 'journey-set'    — force a Plan My Journey verdict for a destination
//   action: 'journey-clear'  — remove the override, go back to the formula
//   -- PAHADI Tasks (admin only, except task-propose which any logged-in host can call) --
//   action: 'task-add'       — admin adds a task directly (goes live immediately)
//   action: 'task-update'    — admin edits a task (built-in or added)
//   action: 'task-delete'    — admin removes a task (soft-delete for built-ins)
//   action: 'task-restore'   — undo a soft-delete on a built-in task
//   action: 'task-propose'   — HOST submits a task idea for admin review (any logged-in user)
//   action: 'task-review'    — admin approves or rejects a pending proposal

const { isAdminEmail, notifyEmail } = require('./_lib/admin');
const SUPABASE_URL = 'https://fcrkfemeirmfhhxhomgw.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZjcmtmZW1laXJtZmhoeGhvbWd3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4MDE0NjksImV4cCI6MjA5NzM3NzQ2OX0.6OH8shrt0js3E-uh_GHxm2NFASygzTmKeMaNYobclM4';
const { sendEmail } = require('./_lib/email');
const chat = require('./_lib/chat');
const notify = require('./_lib/notify');
const { setupChecklist } = require('./_lib/host');

// Any logged-in user (host or traveller) — just checks the token is valid.
async function verifyUser(access_token) {
  if (!access_token) return null;
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${access_token}` },
  });
  if (!userRes.ok) return null;
  const user = await userRes.json();
  return user.email ? user : null;
}

// Must be logged in AND match ADMIN_EMAIL. Returns {user} on success,
// or {errorReason} with a specific, actionable cause on failure —
// so a mismatch is never a silent generic "not admin" error.
async function verifyAdmin(access_token, adminEmail) {
  if (!adminEmail) return { errorReason: 'ADMIN_EMAIL is not set on the server (Vercel env vars)' };
  if (!access_token) return { errorReason: 'No login session was sent with this request — please log out and back in' };
  const user = await verifyUser(access_token);
  if (!user) return { errorReason: 'Your login session has expired — please log out and back in' };
  if (!isAdminEmail(user.email)) {
    return { errorReason: `Logged in as ${user.email}, which does not match the ADMIN_EMAIL set on the server` };
  }
  return { user };
}

function slugify(name) {
  return String(name || '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}


const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A stored file reference: a bare "bucket/filename" (new applications) or a full
// Supabase storage URL (older applications). Anything else is ignored.
function parseStorageRef(v) {
  if (typeof v !== 'string') return null;
  let s = v.trim();
  const m = s.match(/\/storage\/v1\/object\/(?:public|sign)\/([^?]+)/);
  if (m) { try { s = decodeURIComponent(m[1]); } catch (e) { return null; } }
  else if (/^https?:\/\//i.test(s)) return null;
  const parts = s.split('/');
  if (parts.length !== 2 || !['stay-photos', 'host-verification'].includes(parts[0])) return null;
  if (!/^[A-Za-z0-9._-]{1,160}$/.test(parts[1])) return null;
  return { bucket: parts[0], path: parts[1] };
}
// Short-lived signed link so private files (ID proofs) can be reviewed without a public bucket.
async function signStorageRef(ref, svcHeaders) {
  const r = parseStorageRef(ref);
  if (!r) return null;
  try {
    const sr = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${r.bucket}/${r.path}`, {
      method: 'POST', headers: svcHeaders, body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (sr.ok) {
      const j = await sr.json();
      const p = j.signedURL || j.signedUrl;
      if (p) return `${SUPABASE_URL}/storage/v1${p.startsWith('/') ? '' : '/'}${p}`;
    }
  } catch (e) { /* fall through */ }
  return r.bucket === 'stay-photos' ? `${SUPABASE_URL}/storage/v1/object/public/${r.bucket}/${r.path}` : null;
}

const { signPhotoUpload } = require('./_lib/uploads');
const HOST_ONLY_ACTIONS = new Set(['task-propose']);

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!serviceKey) {
    res.status(500).json({ error: 'Server not configured — missing SUPABASE_SERVICE_ROLE_KEY' });
    return;
  }
  const svcHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  const { action, access_token } = req.body || {};
  let user;
  if (HOST_ONLY_ACTIONS.has(action)) {
    user = await verifyUser(access_token);
    if (!user) { res.status(403).json({ error: 'Please log in to submit a task idea' }); return; }
  } else {
    const result = await verifyAdmin(access_token, adminEmail);
    if (!result.user) { res.status(403).json({ error: result.errorReason || 'Only the admin account can do that' }); return; }
    user = result.user;
  }

  try {
    // ═══════════════════════════════════════════════
    // action: 'add' — brand-new destination
    // fields: name, district, desc, emoji, crowd, vibes[], color,
    //         bestTime, altitude, famousFor, zone, mx, my, lat, lng
    // ═══════════════════════════════════════════════
    if (action === 'add') {
      const b = req.body;
      if (!b.name || !b.district) {
        res.status(400).json({ error: 'Name and district are required' });
        return;
      }
      // New ids start at 1000 to never collide with the 146 built-ins (1–146).
      const maxRes = await fetch(`${SUPABASE_URL}/rest/v1/destination_additions?select=id&order=id.desc&limit=1`, { headers: svcHeaders });
      const maxRows = await maxRes.json();
      const nextId = Array.isArray(maxRows) && maxRows[0] ? maxRows[0].id + 1 : 1000;

      const slug = slugify(b.slug || b.name) + '-' + nextId;
      const payload = {
        id: nextId, name: b.name, district: b.district, description: b.desc || '',
        emoji: b.emoji || '📍', crowd: parseInt(b.crowd) || 20,
        vibes: Array.isArray(b.vibes) ? b.vibes : [],
        color: b.color || '#dde8d4', best_time: b.bestTime || '',
        altitude: b.altitude || '', famous_for: b.famousFor || '',
        zone: b.zone || '', mx: parseInt(b.mx) || null, my: parseInt(b.my) || null,
        lat: b.lat ? parseFloat(b.lat) : null, lng: b.lng ? parseFloat(b.lng) : null,
        slug, updated_at: new Date().toISOString(),
      };
      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/destination_additions`, {
        method: 'POST', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(payload),
      });
      if (!insRes.ok) { res.status(400).json({ error: 'Add failed: ' + await insRes.text() }); return; }
      const [row] = await insRes.json();
      res.status(200).json({ success: true, destination: row });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'update' — edit any field on a built-in (1–146) or an
    // admin-added (1000+) destination
    // fields: id, isBuiltIn, + any of the editable fields above
    // ═══════════════════════════════════════════════
    if (action === 'update') {
      const b = req.body;
      const id = parseInt(b.id);
      if (!id) { res.status(400).json({ error: 'Missing destination id' }); return; }

      const fieldMap = {
        name: b.name, district: b.district, description: b.desc, emoji: b.emoji,
        vibes: Array.isArray(b.vibes) ? b.vibes : undefined,
        best_time: b.bestTime, altitude: b.altitude, famous_for: b.famousFor, zone: b.zone,
      };
      const fields = {};
      Object.entries(fieldMap).forEach(([k, v]) => { if (v !== undefined) fields[k] = v; });

      if (id >= 1000) {
        // Admin-added destination — update in place.
        const upd = await fetch(`${SUPABASE_URL}/rest/v1/destination_additions?id=eq.${id}`, {
          method: 'PATCH', headers: svcHeaders, body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
        });
        if (!upd.ok) { res.status(400).json({ error: 'Update failed: ' + await upd.text() }); return; }
      } else {
        // Built-in destination — upsert an override row.
        const upd = await fetch(`${SUPABASE_URL}/rest/v1/destination_overrides?on_conflict=place_id`, {
          method: 'POST', headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ place_id: id, ...fields, updated_at: new Date().toISOString() }),
        });
        if (!upd.ok) { res.status(400).json({ error: 'Update failed: ' + await upd.text() }); return; }
      }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'delete' — soft-delete a built-in, hard-delete an added one
    // fields: id
    // ═══════════════════════════════════════════════
    if (action === 'delete') {
      const id = parseInt(req.body.id);
      if (!id) { res.status(400).json({ error: 'Missing destination id' }); return; }

      if (id >= 1000) {
        const del = await fetch(`${SUPABASE_URL}/rest/v1/destination_additions?id=eq.${id}`, { method: 'DELETE', headers: svcHeaders });
        if (!del.ok) { res.status(400).json({ error: 'Delete failed: ' + await del.text() }); return; }
      } else {
        const ins = await fetch(`${SUPABASE_URL}/rest/v1/destination_deletions?on_conflict=place_id`, {
          method: 'POST', headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ place_id: id, deleted_at: new Date().toISOString(), deleted_by: user.email }),
        });
        if (!ins.ok) { res.status(400).json({ error: 'Delete failed: ' + await ins.text() }); return; }
      }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'restore' — undo a soft-delete on a built-in
    // fields: id
    // ═══════════════════════════════════════════════
    if (action === 'restore') {
      const id = parseInt(req.body.id);
      if (!id) { res.status(400).json({ error: 'Missing destination id' }); return; }
      const del = await fetch(`${SUPABASE_URL}/rest/v1/destination_deletions?place_id=eq.${id}`, { method: 'DELETE', headers: svcHeaders });
      if (!del.ok) { res.status(400).json({ error: 'Restore failed: ' + await del.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'journey-set' — force a Plan My Journey verdict
    // fields: id, verdict ('good'|'caution'|'not_recommended'), reason
    // ═══════════════════════════════════════════════
    if (action === 'journey-set') {
      const id = parseInt(req.body.id);
      const verdict = req.body.verdict;
      if (!id || !['good', 'caution', 'not_recommended'].includes(verdict)) {
        res.status(400).json({ error: 'Missing or invalid fields' });
        return;
      }
      const upd = await fetch(`${SUPABASE_URL}/rest/v1/journey_overrides?on_conflict=place_id`, {
        method: 'POST', headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ place_id: id, verdict, reason: req.body.reason || '', active: true, updated_at: new Date().toISOString(), updated_by: user.email }),
      });
      if (!upd.ok) { res.status(400).json({ error: 'Save failed: ' + await upd.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'journey-clear' — remove the override
    // fields: id
    // ═══════════════════════════════════════════════
    if (action === 'journey-clear') {
      const id = parseInt(req.body.id);
      if (!id) { res.status(400).json({ error: 'Missing destination id' }); return; }
      const del = await fetch(`${SUPABASE_URL}/rest/v1/journey_overrides?place_id=eq.${id}`, { method: 'DELETE', headers: svcHeaders });
      if (!del.ok) { res.status(400).json({ error: 'Clear failed: ' + await del.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-add' — admin adds a task directly, goes live immediately
    // fields: tierIdx, icon, taskText, points
    // ═══════════════════════════════════════════════
    if (action === 'task-add') {
      const b = req.body;
      const tierIdx = parseInt(b.tierIdx);
      if (isNaN(tierIdx) || !b.taskText) { res.status(400).json({ error: 'Tier and task text are required' }); return; }
      const payload = {
        tier_idx: tierIdx, icon: b.icon || '⭐', task_text: b.taskText,
        points: parseInt(b.points) || 20, source: 'admin', submitted_by: user.email,
      };
      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_additions`, {
        method: 'POST', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(payload),
      });
      if (!insRes.ok) { res.status(400).json({ error: 'Add failed: ' + await insRes.text() }); return; }
      const [row] = await insRes.json();
      res.status(200).json({ success: true, task: row });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-update' — edit a task (built-in via task_key, or added via dbId)
    // fields: taskKey (for built-ins) OR dbId (for admin/host-added), icon, taskText, points
    // ═══════════════════════════════════════════════
    if (action === 'task-update') {
      const b = req.body;
      const fields = {};
      if (b.icon !== undefined) fields.icon = b.icon;
      if (b.taskText !== undefined) fields.task_text = b.taskText;
      if (b.points !== undefined) fields.points = parseInt(b.points);

      if (b.dbId) {
        const upd = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_additions?id=eq.${parseInt(b.dbId)}`, {
          method: 'PATCH', headers: svcHeaders, body: JSON.stringify(fields),
        });
        if (!upd.ok) { res.status(400).json({ error: 'Update failed: ' + await upd.text() }); return; }
      } else if (b.taskKey) {
        const upd = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_overrides?on_conflict=task_key`, {
          method: 'POST', headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ task_key: b.taskKey, ...fields, updated_at: new Date().toISOString() }),
        });
        if (!upd.ok) { res.status(400).json({ error: 'Update failed: ' + await upd.text() }); return; }
      } else {
        res.status(400).json({ error: 'Missing taskKey or dbId' }); return;
      }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-delete' — soft-delete a built-in, hard-delete an added one
    // fields: taskKey (for built-ins) OR dbId (for added)
    // ═══════════════════════════════════════════════
    if (action === 'task-delete') {
      const b = req.body;
      if (b.dbId) {
        const del = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_additions?id=eq.${parseInt(b.dbId)}`, { method: 'DELETE', headers: svcHeaders });
        if (!del.ok) { res.status(400).json({ error: 'Delete failed: ' + await del.text() }); return; }
      } else if (b.taskKey) {
        const ins = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_deletions?on_conflict=task_key`, {
          method: 'POST', headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ task_key: b.taskKey, deleted_at: new Date().toISOString(), deleted_by: user.email }),
        });
        if (!ins.ok) { res.status(400).json({ error: 'Delete failed: ' + await ins.text() }); return; }
      } else {
        res.status(400).json({ error: 'Missing taskKey or dbId' }); return;
      }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-restore' — undo a soft-delete on a built-in task
    // fields: taskKey
    // ═══════════════════════════════════════════════
    if (action === 'task-restore') {
      const taskKey = req.body.taskKey;
      if (!taskKey) { res.status(400).json({ error: 'Missing taskKey' }); return; }
      const del = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_deletions?task_key=eq.${encodeURIComponent(taskKey)}`, { method: 'DELETE', headers: svcHeaders });
      if (!del.ok) { res.status(400).json({ error: 'Restore failed: ' + await del.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-propose' — HOST submits a task idea for review
    // fields: tierIdx, icon, taskText, points
    // ═══════════════════════════════════════════════
    if (action === 'task-propose') {
      const b = req.body;
      const tierIdx = parseInt(b.tierIdx);
      if (isNaN(tierIdx) || !b.taskText) { res.status(400).json({ error: 'Tier and task text are required' }); return; }
      const payload = {
        tier_idx: tierIdx, icon: b.icon || '⭐', task_text: b.taskText,
        points: parseInt(b.points) || 20, host_email: user.email, status: 'pending',
      };
      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_proposals`, {
        method: 'POST', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(payload),
      });
      if (!insRes.ok) { res.status(400).json({ error: 'Submit failed: ' + await insRes.text() }); return; }
      res.status(200).json({ success: true, message: 'Submitted for admin review' });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-review' — admin approves or rejects a pending proposal
    // fields: proposalId, decision ('approve'|'reject')
    // ═══════════════════════════════════════════════
    if (action === 'task-review') {
      const proposalId = parseInt(req.body.proposalId);
      const decision = req.body.decision;
      if (!proposalId || !['approve', 'reject'].includes(decision)) { res.status(400).json({ error: 'Missing or invalid fields' }); return; }

      const getRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_proposals?id=eq.${proposalId}&select=*`, { headers: svcHeaders });
      const [proposal] = await getRes.json();
      if (!proposal) { res.status(404).json({ error: 'Proposal not found' }); return; }

      if (decision === 'approve') {
        const insRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_additions`, {
          method: 'POST', headers: svcHeaders,
          body: JSON.stringify({
            tier_idx: proposal.tier_idx, icon: proposal.icon, task_text: proposal.task_text,
            points: proposal.points, source: 'host', submitted_by: proposal.host_email,
          }),
        });
        if (!insRes.ok) { res.status(400).json({ error: 'Approve failed: ' + await insRes.text() }); return; }
      }
      const updRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_proposals?id=eq.${proposalId}`, {
        method: 'PATCH', headers: svcHeaders,
        body: JSON.stringify({ status: decision === 'approve' ? 'approved' : 'rejected', reviewed_at: new Date().toISOString(), reviewed_by: user.email }),
      });
      if (!updRes.ok) { res.status(400).json({ error: 'Review save failed: ' + await updRes.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'task-proposals-list' — admin fetches the pending queue
    // ═══════════════════════════════════════════════
    if (action === 'task-proposals-list') {
      const listRes = await fetch(`${SUPABASE_URL}/rest/v1/pahadi_task_proposals?status=eq.pending&order=created_at.desc`, { headers: svcHeaders });
      if (!listRes.ok) { res.status(400).json({ error: 'Fetch failed: ' + await listRes.text() }); return; }
      const proposals = await listRes.json();
      res.status(200).json({ success: true, proposals });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'review-list' — admin fetches all reviews for a stay (or all stays)
    // fields: stayId (optional)
    // ═══════════════════════════════════════════════
    if (action === 'review-list') {
      const stayId = req.body.stayId;
      const url = stayId
        ? `${SUPABASE_URL}/rest/v1/stay_reviews?stay_id=eq.${parseInt(stayId)}&order=created_at.desc`
        : `${SUPABASE_URL}/rest/v1/stay_reviews?order=created_at.desc&limit=200`;
      const listRes = await fetch(url, { headers: svcHeaders });
      if (!listRes.ok) { res.status(400).json({ error: 'Fetch failed: ' + await listRes.text() }); return; }
      const reviews = await listRes.json();
      res.status(200).json({ success: true, reviews });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'review-moderate' — admin hides or restores a review
    // fields: reviewId, status ('published'|'hidden')
    // ═══════════════════════════════════════════════
    if (action === 'review-moderate') {
      const reviewId = parseInt(req.body.reviewId);
      const status = req.body.status;
      if (!reviewId || !['published', 'hidden'].includes(status)) { res.status(400).json({ error: 'Missing or invalid fields' }); return; }
      const upd = await fetch(`${SUPABASE_URL}/rest/v1/stay_reviews?id=eq.${reviewId}`, {
        method: 'PATCH', headers: svcHeaders, body: JSON.stringify({ status }),
      });
      if (!upd.ok) { res.status(400).json({ error: 'Update failed: ' + await upd.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'host-app-list' — admin fetches partner applications
    // fields: status (optional: 'pending'|'approved'|'rejected')
    // ═══════════════════════════════════════════════
    if (action === 'host-app-list') {
      const status = req.body.status;
      const url = status
        ? `${SUPABASE_URL}/rest/v1/partner_applications?status=eq.${encodeURIComponent(status)}&order=created_at.desc`
        : `${SUPABASE_URL}/rest/v1/partner_applications?order=created_at.desc&limit=200`;
      const listRes = await fetch(url, { headers: svcHeaders });
      if (!listRes.ok) { res.status(400).json({ error: 'Fetch failed: ' + await listRes.text() }); return; }
      const rows = await listRes.json();
      const applications = await Promise.all((Array.isArray(rows) ? rows : []).map(async a => ({
        ...a,
        photo_urls: (await Promise.all((Array.isArray(a.property_photos) ? a.property_photos : []).slice(0, 8).map(p => signStorageRef(p, svcHeaders)))).filter(Boolean),
        id_url: a.id_document_url ? await signStorageRef(a.id_document_url, svcHeaders) : null,
        registration_url: a.registration_doc ? await signStorageRef(a.registration_doc, svcHeaders) : null,
        payout: await fetch(`${SUPABASE_URL}/rest/v1/host_payout_details?application_id=eq.${a.id}&select=upi_id,account_number,ifsc,account_holder&limit=1`, { headers: svcHeaders })
          .then(r => r.json()).then(rows => {
            const p = Array.isArray(rows) && rows[0];
            if (!p) return null;
            return p.upi_id ? `UPI ${p.upi_id}` : p.account_number ? `Bank ••••${String(p.account_number).slice(-4)} · ${p.ifsc} · ${p.account_holder}` : null;
          }).catch(() => null),
      })));
      res.status(200).json({ success: true, applications });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'host-app-approve' — creates a real login for the host,
    // a live stays listing, and emails them their credentials.
    // fields: applicationId
    // ═══════════════════════════════════════════════
    if (action === 'host-app-approve') {
      const appId = parseInt(req.body.applicationId);
      if (!appId) { res.status(400).json({ error: 'Missing applicationId' }); return; }
      const getRes = await fetch(`${SUPABASE_URL}/rest/v1/partner_applications?id=eq.${appId}&select=*`, { headers: svcHeaders });
      const found = await getRes.json();
      const app = Array.isArray(found) ? found[0] : null;
      if (!app) { res.status(404).json({ error: 'Application not found' }); return; }
      if (app.status !== 'pending') { res.status(409).json({ error: `This application is already ${app.status}.` }); return; }
      if (!app.email) { res.status(400).json({ error: 'This application has no email on file — cannot create a host login. Contact them to get one, then retry.' }); return; }
      // The stay must be linked to its village so the host's crowd + itinerary tools work.
      const placeId = parseInt(req.body.placeId) || 0;
      if (!placeId) { res.status(400).json({ error: 'Pick the destination (village) this stay belongs to, then approve.' }); return; }
      // Price is agreed with the host on the call and set here (hosts can't set it themselves).
      const price = parseInt(req.body.price) || parseInt(app.price_per_night) || 0;
      if (!(price >= 100 && price <= 100000)) { res.status(400).json({ error: 'Enter the price per night you agreed with the host (₹100 to ₹1,00,000).' }); return; }
      // Short application (Nov 2026): no papers yet, so Setup asks for them and we check them before go-live.
      const shortApp = !app.registration_doc || !app.id_document_url;

      // Claim it first, so a double-click or a second admin tab can never create two listings.
      const claimRes = await fetch(`${SUPABASE_URL}/rest/v1/partner_applications?id=eq.${appId}&status=eq.pending`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'approved', reviewed_at: new Date().toISOString(), reviewed_by: user.email }),
      });
      const claimed = claimRes.ok ? await claimRes.json() : [];
      if (!Array.isArray(claimed) || !claimed.length) { res.status(409).json({ error: 'This application was just handled by someone else — refresh the list.' }); return; }
      const revert = () => fetch(`${SUPABASE_URL}/rest/v1/partner_applications?id=eq.${appId}`, {
        method: 'PATCH', headers: svcHeaders, body: JSON.stringify({ status: 'pending', reviewed_at: null, reviewed_by: null }),
      }).catch(() => {});

      const tempPassword = require('crypto').randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 14) + 'Aa!1';
      const createUserRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: 'POST', headers: svcHeaders,
        body: JSON.stringify({ email: app.email, password: tempPassword, email_confirm: true, user_metadata: { must_change_password: true } }),
      });
      const createdUser = await createUserRes.json().catch(() => ({}));
      let createdUserId = null, loginExisted = false;
      if (createUserRes.ok) {
        createdUserId = createdUser.id || null;
      } else {
        const msg = String(createdUser.msg || createdUser.error_description || createdUser.message || '');
        if (createdUser.error_code === 'email_exists' || /already (been )?registered|already exists/i.test(msg)) loginExisted = true;
        else { await revert(); res.status(400).json({ error: 'Could not create host login: ' + (msg || createUserRes.statusText) }); return; }
      }

      const colors = ['#d5e8d0', '#e4dcc8', '#d4e6da', '#e0dce8', '#dcd8e8', '#d4dce8', '#d8e4d4'];
      // Only the applicant's public property photos go live — never anything from the private ID bucket.
      const livePhotos = (Array.isArray(app.property_photos) ? app.property_photos : [])
        .map(parseStorageRef).filter(r => r && r.bucket === 'stay-photos').slice(0, 5)
        .map(r => `${SUPABASE_URL}/storage/v1/object/public/${r.bucket}/${r.path}`);
      const stayPayload = {
        name: app.property_name, loc: app.location, type: app.property_type || 'Homestay',
        eco: !!app.eco_friendly, pn: price, price: '₹' + price.toLocaleString('en-IN') + '/night',
        // No made-up rating: the site shows "New" until real guest reviews arrive.
        rating: null, emoji: '🏡', color: colors[appId % colors.length], contact: app.phone,
        // Approved stays start HIDDEN in setup mode; the host makes them live from their
        // dashboard once the setup checklist is complete (see _lib/host.js).
        nights: 2, placeid: placeId, status: 'hidden', setup_pending: true, setup_steps: shortApp ? { v2: true } : {},
        host_email: String(app.email).toLowerCase(), verified: false, photos: livePhotos,
        description: app.description || null, host_phone: /^[6-9]\d{9}$/.test(String(app.phone || '')) ? app.phone : null,
        rooms: app.rooms || null, max_guests: app.max_guests || null, address: app.address || null, map_url: app.map_url || null,
        checkin_time: app.checkin_time || null, checkout_time: app.checkout_time || null, house_rules: app.house_rules || null,
        registration_no: app.registration_no || null, gstin: app.gstin || null,
      };
      const insStayRes = await fetch(`${SUPABASE_URL}/rest/v1/stays`, {
        method: 'POST', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(stayPayload),
      });
      if (!insStayRes.ok) {
        // Undo everything so the admin can simply retry.
        if (createdUserId) await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${createdUserId}`, { method: 'DELETE', headers: svcHeaders }).catch(() => {});
        await revert();
        res.status(400).json({ error: 'Could not create the stay listing, so nothing was approved — you can retry. Details: ' + await insStayRes.text() });
        return;
      }
      const newStayRows = await insStayRes.json();
      const newStay = Array.isArray(newStayRows) ? newStayRows[0] : newStayRows;
      // Link the host's payout details to the new stay.
      if (newStay && newStay.id) {
        await fetch(`${SUPABASE_URL}/rest/v1/host_payout_details?application_id=eq.${appId}`, {
          method: 'PATCH', headers: svcHeaders, body: JSON.stringify({ stay_id: newStay.id, host_email: app.email }),
        }).catch(() => {});
      }

      const credentialsHtml = loginExisted
        ? `<p>You already have a PahariPath account with this email, so sign in with your existing password at <a href="https://paharipath.in/host-login">paharipath.in/host-login</a>. Your listing will appear in your host dashboard.</p>`
        : `<p><b>Email:</b> ${esc(app.email)}<br/><b>Temporary password:</b> ${esc(tempPassword)}</p>
          <p style="font-size:13px;color:#666">Log in at <a href="https://paharipath.in/host-login">paharipath.in/host-login</a> — you'll be asked to choose your own password the first time.</p>`;
      const emailSent = await sendEmail({
        to: app.email,
        subject: 'Welcome to PahariPath — you\'re approved',
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
          <h2 style="color:#2d5a3d">You're approved, ${esc(app.owner_name)}! 🎉</h2>
          <p><b>${esc(app.property_name)}</b> has been verified by PahariPath.</p>
          ${credentialsHtml}
          ${shortApp
            ? `<p><b>Next:</b> after you log in, the <b>Setup</b> tab shows a short checklist — add your address, HP homestay registration, an ID proof and your UPI or bank details, then describe your stay, add photos, set check-in times and house rules, and accept the host agreement. We check your papers (usually within a day). Then tap <b>Go live</b> and travellers can find you.</p>`
            : `<p><b>One last step:</b> after you log in, the <b>Setup</b> tab shows a short checklist — describe your stay, set check-in times and house rules, block the dates you're away and accept the host agreement. It takes about 10 minutes. As soon as it's done, tap <b>Go live</b> and travellers can find you.</p>`}
        </div>`,
      });

      // sendEmail never throws (see _lib/email.js), so surface a failed send here and hand the
      // admin whatever they need to relay it manually.
      let warning;
      if (!emailSent) {
        warning = loginExisted
          ? `The stay is approved (hidden until setup is finished), but the welcome email failed to send. ${app.email} already had a login — tell them to sign in with their existing password.`
          : `Login was created but the welcome email failed to send. Share this temporary password with ${app.email} manually: ${tempPassword}`;
      } else if (loginExisted) {
        warning = `The stay is approved but not on the site yet — the host must finish Setup and tap Go live, or use “Make live now” in Host Onboarding. ${app.email} already had a login, so no new password was created — they were told to use their existing one.`;
      }
      res.status(200).json({
        success: true, stay: newStay, emailSent, loginExisted,
        ...(warning ? { warning } : {}),
        ...(!emailSent && !loginExisted ? { tempPassword } : {}),
      });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'payouts-list' — paid bookings whose host payout is due or done
    // fields: status ('due' | 'paid', default 'due')
    // ═══════════════════════════════════════════════
    if (action === 'payouts-list') {
      const st = req.body.status === 'paid' ? 'paid' : 'due';
      const br = await fetch(`${SUPABASE_URL}/rest/v1/bookings?payout_status=eq.${st}&select=id,stay_id,stay_name,guest,dates,checkin_date,checkout_date,status,amount,base_amount,gst_amount,paid_amount,cancellation_fee_amount,payout_ref,paid_out_at&order=checkin_date.asc&limit=300`, { headers: svcHeaders });
      const rows = br.ok ? await br.json() : [];
      const stayIds = [...new Set(rows.map(r => r.stay_id).filter(Boolean))];
      const pd = stayIds.length ? await fetch(`${SUPABASE_URL}/rest/v1/host_payout_details?stay_id=in.(${stayIds.join(',')})&select=stay_id,upi_id,account_holder,account_number,ifsc`, { headers: svcHeaders }).then(r => r.json()).catch(() => []) : [];
      const byStay = {}; (Array.isArray(pd) ? pd : []).forEach(p => { byStay[p.stay_id] = p; });
      const payouts = rows.map(b => ({
        ...b,
        // Host gets the stay price; for a cancelled booking, the cancellation fee the guest paid.
        host_amount: b.status === 'cancelled' ? (parseInt(b.cancellation_fee_amount) || 0) : (parseInt(b.base_amount) || 0),
        payout_to: byStay[b.stay_id] || null,
      }));
      res.status(200).json({ success: true, payouts });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'payout-mark' — admin records a host payout as sent
    // fields: bookingId, payoutRef (UTR / UPI ref)
    // ═══════════════════════════════════════════════
    if (action === 'payout-mark') {
      const id = String(req.body.bookingId || '');
      const ref = String(req.body.payoutRef || '').trim().slice(0, 60);
      if (!id || !ref) { res.status(400).json({ error: 'Booking and payment reference are required' }); return; }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/bookings?id=eq.${encodeURIComponent(id)}&payout_status=eq.due`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ payout_status: 'paid', payout_ref: ref, paid_out_at: new Date().toISOString() }),
      });
      const done = up.ok ? await up.json() : [];
      if (!Array.isArray(done) || !done.length) { res.status(409).json({ error: 'Already marked paid, or not found' }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'host-app-reject' — fields: applicationId, notes
    // ═══════════════════════════════════════════════
    if (action === 'host-app-reject') {
      const appId = parseInt(req.body.applicationId);
      if (!appId) { res.status(400).json({ error: 'Missing applicationId' }); return; }
      const notes = String(req.body.notes || '').trim().slice(0, 1000);
      const upd = await fetch(`${SUPABASE_URL}/rest/v1/partner_applications?id=eq.${appId}`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'rejected', reviewed_at: new Date().toISOString(), reviewed_by: user.email, admin_notes: notes,
          ...(req.body.notify === true ? { public_reason: notes || null } : {}) }),
      });
      if (!upd.ok) { res.status(400).json({ error: 'Reject failed: ' + await upd.text() }); return; }
      const [app] = await upd.json().catch(() => []);
      // fields: notify (true = email the applicant; the reason is included)
      let emailSent = false;
      if (req.body.notify === true && app && app.email) {
        emailSent = await sendEmail({
          to: app.email,
          subject: 'About your PahariPath listing request',
          html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
            <p>Namaste ${esc(app.owner_name)},</p>
            <p>Thank you for applying to list <b>${esc(app.property_name)}</b> on PahariPath. We are not able to approve it right now.</p>
            ${notes ? `<p><b>Reason:</b> ${esc(notes)}</p>` : ''}
            <p>If this can be fixed, you are welcome to apply again. Questions: reply to this email or write to hello@paharipath.in.</p></div>`,
        });
      }
      res.status(200).json({ success: true, emailSent });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'host-app-info' — ask the applicant for something before deciding.
    // The application stays pending; the applicant sees the question by email
    // and in "Check application status". fields: applicationId, message
    // ═══════════════════════════════════════════════
    if (action === 'host-app-info') {
      const appId = parseInt(req.body.applicationId);
      const message = String(req.body.message || '').trim().slice(0, 1000);
      if (!appId || message.length < 5) { res.status(400).json({ error: 'Write what you need from the applicant' }); return; }
      const upd = await fetch(`${SUPABASE_URL}/rest/v1/partner_applications?id=eq.${appId}&status=eq.pending`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ info_request: message, info_requested_at: new Date().toISOString() }),
      });
      if (!upd.ok) { const t = await upd.text(); res.status(400).json({ error: /info_request/.test(t) ? 'Run host-onboarding.sql in Supabase first' : 'Could not save: ' + t }); return; }
      const [app] = await upd.json().catch(() => []);
      if (!app) { res.status(409).json({ error: 'This application is no longer pending' }); return; }
      const emailSent = await sendEmail({
        to: app.email,
        subject: 'PahariPath needs one more thing for your listing',
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
          <p>Namaste ${esc(app.owner_name)},</p>
          <p>We're reviewing <b>${esc(app.property_name)}</b> and need one more thing before we can approve it:</p>
          <p style="background:#f6f1e7;border-radius:8px;padding:12px">${esc(message)}</p>
          <p>Please reply to this email or send it on WhatsApp to +91 93171 10366.</p></div>`,
      });
      res.status(200).json({ success: true, emailSent });
      return;
    }

    // ═══════════════════════════════════════════════
    // HOST ONBOARDING (admin): stays still in setup, photos waiting for review,
    // and stays with no destination linked.
    // ═══════════════════════════════════════════════
    if (action === 'onboarding-list') {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/stays?select=*&order=id.asc`, { headers: svcHeaders });
      if (!r.ok) { res.status(400).json({ error: 'Could not load stays: ' + await r.text() }); return; }
      const all = await r.json();
      const rows = all.filter(s => s.setup_pending || (Array.isArray(s.pending_photos) && s.pending_photos.length) || (s.host_email && !(parseInt(s.placeid) > 0)))
        .map(s => ({
          id: s.id, name: s.name, loc: s.loc, status: s.status, host_email: s.host_email, host_phone: s.host_phone || s.contact || null,
          placeid: s.placeid, setup_pending: !!s.setup_pending, photos: Array.isArray(s.photos) ? s.photos : [],
          pending_photos: Array.isArray(s.pending_photos) ? s.pending_photos : [], checklist: setupChecklist(s),
          v2: !!(s.setup_steps && s.setup_steps.v2), registration_no: s.registration_no || null,
          _reg: s.setup_steps && s.setup_steps.registration_doc, _id: s.setup_steps && s.setup_steps.id_doc,
          docs_verified_at: (s.setup_steps && s.setup_steps.docs_verified_at) || null,
          payout_hint: (s.setup_steps && s.setup_steps.payout_hint) || null, address: s.address || null,
        }));
      // Short-lived links to the private papers, so they can be checked here.
      await Promise.all(rows.map(async r => {
        if (r._reg) r.registration_url = await signStorageRef(r._reg, svcHeaders);
        if (r._id) r.id_url = await signStorageRef(r._id, svcHeaders);
        r.docs_uploaded = !!(r._reg && r._id);
        delete r._reg; delete r._id;
      }));
      res.status(200).json({ success: true, stays: rows });
      return;
    }

    // action: 'room-photo-upload-url' — one-time upload link for a room photo. fields: stayId, ext
    if (action === 'room-photo-upload-url') {
      const id = parseInt(req.body.stayId);
      if (!id) { res.status(400).json({ error: 'Choose a stay first' }); return; }
      const u = await signPhotoUpload({ url: SUPABASE_URL, headers: svcHeaders, bucket: 'stay-photos', prefix: `room-${id}`, ext: req.body.ext });
      if (u.error) { res.status(u.error[0]).json({ error: u.error[1] }); return; }
      res.status(200).json({ success: true, path: u.path, token: u.token });
      return;
    }

    // action: 'photo-review' — fields: stayId, photo (url), decision 'approve'|'reject'
    if (action === 'photo-review') {
      const id = parseInt(req.body.stayId), photo = String(req.body.photo || '');
      const r = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}&select=*`, { headers: svcHeaders });
      const s = (r.ok ? await r.json() : [])[0];
      if (!s) { res.status(404).json({ error: 'Stay not found' }); return; }
      const pending = Array.isArray(s.pending_photos) ? s.pending_photos : [];
      if (!pending.includes(photo)) { res.status(409).json({ error: 'That photo was already handled — refresh' }); return; }
      const patch = { pending_photos: pending.filter(x => x !== photo) };
      if (req.body.decision === 'approve') patch.photos = (Array.isArray(s.photos) ? s.photos : []).concat(photo).slice(0, 15);
      const up = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}`, { method: 'PATCH', headers: svcHeaders, body: JSON.stringify(patch) });
      if (!up.ok) { res.status(400).json({ error: 'Could not save: ' + await up.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // action: 'onboarding-docs-ok' — admin has checked a short application's HP registration
    // and ID proof. fields: stayId
    if (action === 'onboarding-docs-ok') {
      const id = parseInt(req.body.stayId);
      const r = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}&select=id,name,host_email,registration_no,setup_steps`, { headers: svcHeaders });
      const s = (r.ok ? await r.json() : [])[0];
      if (!s) { res.status(404).json({ error: 'Stay not found' }); return; }
      const steps = s.setup_steps && typeof s.setup_steps === 'object' ? s.setup_steps : {};
      if (!steps.registration_doc || !steps.id_doc || !String(s.registration_no || '').trim()) { res.status(400).json({ error: 'The host has not sent both documents and the registration number yet.' }); return; }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}`, {
        method: 'PATCH', headers: svcHeaders,
        body: JSON.stringify({ setup_steps: { ...steps, docs_verified_at: new Date().toISOString(), docs_verified_by: user.email } }),
      });
      if (!up.ok) { res.status(400).json({ error: 'Could not save: ' + await up.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // action: 'onboarding-force-live' — admin puts a stay live without the host finishing setup. fields: stayId
    if (action === 'onboarding-force-live') {
      const id = parseInt(req.body.stayId);
      if (!id) { res.status(400).json({ error: 'Missing stay' }); return; }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'active', setup_pending: false, went_live_at: new Date().toISOString() }),
      });
      const rows = up.ok ? await up.json() : [];
      if (!rows.length) { res.status(400).json({ error: 'Could not update the stay' }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════════════════════
    // SIGNED PAPER AGREEMENTS — admin only. Photos/scans of the stamp-paper
    // agreement Shiv signs with the owner. Stored in the private
    // host-verification bucket; hosts never see them (no host API reads this).
    //   'paper-copy-list'       { stayId }            → { copies: [{id, url, signed_on, note, uploaded_at}], online }
    //   'paper-copy-upload-url' { stayId, ext }       → one-time upload link
    //   'paper-copy-save'       { stayId, path, signedOn?, note? }
    //   'paper-copy-delete'     { id }
    // ═══════════════════════════════════════════════════════════════
    if (action === 'paper-copy-list' || action === 'paper-copy-upload-url' || action === 'paper-copy-save' || action === 'paper-copy-delete') {
      const PAPER_EXT = ['jpg', 'png', 'webp', 'pdf'];
      const stayId = parseInt(req.body.stayId);
      if (action !== 'paper-copy-delete') {
        const sr = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${stayId || 0}&select=id`, { headers: svcHeaders });
        if (!stayId || !(sr.ok && (await sr.json())[0])) { res.status(404).json({ error: 'Stay not found' }); return; }
      }
      if (action === 'paper-copy-list') {
        const [pr, ar] = await Promise.all([
          fetch(`${SUPABASE_URL}/rest/v1/host_paper_agreements?stay_id=eq.${stayId}&select=id,file_ref,signed_on,note,uploaded_at,uploaded_by&order=uploaded_at.asc`, { headers: svcHeaders }),
          fetch(`${SUPABASE_URL}/rest/v1/host_agreements?stay_id=eq.${stayId}&select=agreement_no,signed_name,signed_at`, { headers: svcHeaders }),
        ]);
        if (!pr.ok) { res.status(400).json({ error: 'Run supabase/host-paper-agreements.sql first' }); return; }
        const copies = await pr.json();
        await Promise.all(copies.map(async c => { c.url = await signStorageRef(c.file_ref, svcHeaders); c.pdf = /\.pdf$/i.test(c.file_ref); delete c.file_ref; }));
        res.status(200).json({ success: true, copies, online: ar.ok ? ((await ar.json())[0] || null) : null });
        return;
      }
      if (action === 'paper-copy-upload-url') {
        const ext = String(req.body.ext || '').toLowerCase().replace('jpeg', 'jpg');
        if (!PAPER_EXT.includes(ext)) { res.status(400).json({ error: 'Choose a photo (JPG, PNG) or a PDF' }); return; }
        const path = `paper-${stayId}-${require('crypto').randomBytes(8).toString('hex')}.${ext}`;
        const r = await fetch(`${SUPABASE_URL}/storage/v1/object/upload/sign/host-verification/${path}`, { method: 'POST', headers: svcHeaders, body: '{}' });
        const j = r.ok ? await r.json().catch(() => ({})) : {};
        const token = (String(j.url || j.signedURL || '').match(/[?&]token=([^&]+)/) || [])[1] || j.token;
        if (!token) { res.status(500).json({ error: 'Could not start the upload — please try again' }); return; }
        res.status(200).json({ success: true, path, token: decodeURIComponent(token) });
        return;
      }
      if (action === 'paper-copy-save') {
        const m = String(req.body.path || '').match(/^(paper-(\d+)-[a-f0-9]{16}\.(jpg|png|webp|pdf))$/);
        if (!m || parseInt(m[2]) !== stayId) { res.status(400).json({ error: 'The upload did not arrive — please try again' }); return; }
        const signedOn = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.signedOn || '')) ? req.body.signedOn : null;
        const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 300) || null : null;
        const ins = await fetch(`${SUPABASE_URL}/rest/v1/host_paper_agreements`, {
          method: 'POST', headers: { ...svcHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({ stay_id: stayId, file_ref: `host-verification/${m[1]}`, signed_on: signedOn, note, uploaded_by: user.email || null }),
        });
        if (!ins.ok) { res.status(400).json({ error: 'Could not save: ' + await ins.text() }); return; }
        res.status(200).json({ success: true });
        return;
      }
      // paper-copy-delete
      const id = parseInt(req.body.id);
      const gr = await fetch(`${SUPABASE_URL}/rest/v1/host_paper_agreements?id=eq.${id || 0}&select=id,file_ref`, { headers: svcHeaders });
      const row = gr.ok ? (await gr.json())[0] : null;
      if (!row) { res.status(404).json({ error: 'Already removed' }); return; }
      const ref = parseStorageRef(row.file_ref);
      if (ref) await fetch(`${SUPABASE_URL}/storage/v1/object/${ref.bucket}`, { method: 'DELETE', headers: svcHeaders, body: JSON.stringify({ prefixes: [ref.path] }) }).catch(() => {});
      const del = await fetch(`${SUPABASE_URL}/rest/v1/host_paper_agreements?id=eq.${id}`, { method: 'DELETE', headers: svcHeaders });
      if (!del.ok) { res.status(400).json({ error: 'Could not remove: ' + await del.text() }); return; }
      res.status(200).json({ success: true });
      return;
    }

    // ═══════════════════════════════════════════════════════════════
    // ADMIN CONTROL — runs with the service key, so it works on every
    // row no matter what the database's row rules say. Admin only.
    // ═══════════════════════════════════════════════════════════════

    // action: 'stays-list' — every stay, including hidden / paused ones
    if (action === 'stays-list') {
      const [r, pr, ar] = await Promise.all([
        fetch(`${SUPABASE_URL}/rest/v1/stays?select=*&order=id.asc`, { headers: svcHeaders }),
        fetch(`${SUPABASE_URL}/rest/v1/host_paper_agreements?select=stay_id`, { headers: svcHeaders }).catch(() => null),
        fetch(`${SUPABASE_URL}/rest/v1/host_agreements?select=stay_id`, { headers: svcHeaders }).catch(() => null),
      ]);
      if (!r.ok) { res.status(400).json({ error: 'Could not load stays: ' + await r.text() }); return; }
      const paper = pr && pr.ok ? await pr.json() : [], online = ar && ar.ok ? await ar.json() : [];
      const stays = (await r.json()).map(s => Object.assign(s, {
        paper_copies: paper.filter(p => p.stay_id === s.id).length,
        online_signed: online.some(a => a.stay_id === s.id),
      }));
      res.status(200).json({ success: true, stays });
      return;
    }

    // action: 'stay-update' — fields: id, changes{ only the keys below }
    if (action === 'stay-update') {
      const id = parseInt(req.body.id);
      const c = req.body.changes || {};
      if (!id) { res.status(400).json({ error: 'Missing stay id' }); return; }
      const STATUSES = ['active', 'paused', 'full', 'hidden'];
      const patch = {};
      if (c.status !== undefined) {
        if (!STATUSES.includes(c.status)) { res.status(400).json({ error: 'Status must be one of: ' + STATUSES.join(', ') }); return; }
        patch.status = c.status;
      }
      if (c.verified !== undefined) patch.verified = !!c.verified;
      if (c.eco !== undefined) patch.eco = !!c.eco;
      if (c.name !== undefined) { const v = String(c.name).trim(); if (v.length < 2 || v.length > 80) { res.status(400).json({ error: 'Name must be 2–80 characters' }); return; } patch.name = v; }
      if (c.loc !== undefined) patch.loc = String(c.loc).trim().slice(0, 120);
      if (c.type !== undefined) patch.type = String(c.type).trim().slice(0, 40);
      if (c.contact !== undefined) patch.contact = String(c.contact).trim().slice(0, 40);
      if (c.host_email !== undefined) {
        const v = String(c.host_email).trim().toLowerCase();
        if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { res.status(400).json({ error: 'Host email looks wrong' }); return; }
        patch.host_email = v || null;
      }
      if (c.pn !== undefined) {
        const pn = parseInt(c.pn);
        if (!(pn >= 0 && pn <= 200000)) { res.status(400).json({ error: 'Price per night looks wrong' }); return; }
        patch.pn = pn; patch.price = '₹' + pn.toLocaleString('en-IN') + '/night';
      }
      if (c.placeid !== undefined) patch.placeid = parseInt(c.placeid) || 0;
      if (c.max_guests !== undefined) patch.max_guests = parseInt(c.max_guests) || null;
      if (!Object.keys(patch).length) { res.status(400).json({ error: 'Nothing to change' }); return; }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/stays?id=eq.${id}`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(patch),
      });
      const rows = up.ok ? await up.json() : null;
      if (!up.ok || !rows || !rows.length) { res.status(400).json({ error: 'Update failed' + (up.ok ? ' — stay not found' : ': ' + await up.text()) }); return; }
      res.status(200).json({ success: true, stay: rows[0] });
      return;
    }

    // action: 'bookings-list' — every booking (newest first)
    // fields: status (optional filter), limit (default 300)
    if (action === 'bookings-list') {
      const lim = Math.min(1000, Math.max(1, parseInt(req.body.limit) || 300));
      const st = String(req.body.status || '').replace(/[^a-z_]/g, '');
      const q = `${SUPABASE_URL}/rest/v1/bookings?select=*${st ? '&status=eq.' + st : ''}&order=created_at.desc&limit=${lim}`;
      const r = await fetch(q, { headers: svcHeaders });
      if (!r.ok) { res.status(400).json({ error: 'Could not load bookings: ' + await r.text() }); return; }
      res.status(200).json({ success: true, bookings: await r.json() });
      return;
    }

    // action: 'booking-update' — fields: id, status
    // Admin can confirm a request, cancel, or mark a no-show.
    // ('completed' is set automatically after check-in by the daily job,
    //  which also awards PAHADI points — so it isn't set by hand here.)
    if (action === 'booking-update') {
      const id = String(req.body.id || '');
      const status = String(req.body.status || '');
      const ALLOWED = ['requested', 'confirmed', 'cancelled', 'no_show'];
      if (!id || !/^[A-Za-z0-9_-]{3,40}$/.test(id)) { res.status(400).json({ error: 'Missing or invalid booking reference' }); return; }
      if (!ALLOWED.includes(status)) { res.status(400).json({ error: 'Status must be one of: ' + ALLOWED.join(', ') }); return; }
      const patch = { status };
      if (status === 'cancelled') patch.cancelled_at = new Date().toISOString();
      if (status === 'confirmed') {
        // Confirming must never double-book. A pending request goes through the same
        // accept flow as the host (date check, guest email, chat note, overlapping
        // requests declined); any other row gets the same date check before it is confirmed.
        const cur = await fetch(`${SUPABASE_URL}/rest/v1/bookings?id=eq.${encodeURIComponent(id)}&select=id,status,stay_id,checkin_date,checkout_date`, { headers: svcHeaders }).then(r => r.json()).catch(() => []);
        const b = Array.isArray(cur) ? cur[0] : null;
        if (!b) { res.status(404).json({ error: 'Booking not found' }); return; }
        if (b.status === 'requested') {
          const [code, out] = await chat.actionRespond({ bookingRef: id, decision: 'accept', access_token }, { headers: svcHeaders, SUPABASE_URL, SUPABASE_ANON }, notify);
          res.status(code).json(code === 200 ? { success: true, booking: { ...(out.booking || {}), id, status: 'confirmed' } } : out);
          return;
        }
        if (b.stay_id && b.checkin_date && b.checkout_date) {
          const [conf, blocked] = await Promise.all([
            fetch(`${SUPABASE_URL}/rest/v1/bookings?stay_id=eq.${b.stay_id}&id=neq.${encodeURIComponent(id)}&status=in.(confirmed,pending_payment)&checkin_date=lt.${b.checkout_date}&checkout_date=gt.${b.checkin_date}&select=id`, { headers: svcHeaders }).then(r => r.json()).catch(() => []),
            fetch(`${SUPABASE_URL}/rest/v1/host_blocked_dates?stay_id=eq.${b.stay_id}&blocked_date=gte.${b.checkin_date}&blocked_date=lt.${b.checkout_date}&select=id`, { headers: svcHeaders }).then(r => r.json()).catch(() => []),
          ]);
          if ((Array.isArray(conf) && conf.length) || (Array.isArray(blocked) && blocked.length)) {
            res.status(409).json({ error: 'Cannot confirm — these dates overlap another confirmed booking or host-blocked dates for this stay.' });
            return;
          }
        }
        patch.confirmed_at = new Date().toISOString();
      }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/bookings?id=eq.${encodeURIComponent(id)}&status=neq.completed`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify(patch),
      });
      const rows = up.ok ? await up.json() : null;
      if (!up.ok) { res.status(400).json({ error: 'Update failed: ' + await up.text() }); return; }
      if (!rows || !rows.length) { res.status(409).json({ error: 'Not found, or the stay is already completed' }); return; }
      res.status(200).json({ success: true, booking: rows[0] });
      return;
    }

    // ═══════════════════════════════════════════════
    // action: 'prizes-list' — Pahari Passport physical prizes (to send + recently sent)
    // action: 'prize-mark'  — fields: id, status ('sent' | 'to_send')
    // ═══════════════════════════════════════════════
    if (action === 'prizes-list') {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/passport_prizes?physical=eq.true&select=*&order=created_at.desc&limit=200`, { headers: svcHeaders });
      if (!r.ok) { res.status(200).json({ success: true, prizes: [], notReady: true }); return; } // table not created yet
      res.status(200).json({ success: true, prizes: await r.json() });
      return;
    }
    if (action === 'prize-mark') {
      const id = parseInt(req.body.id);
      const status = req.body.status === 'to_send' ? 'to_send' : 'sent';
      if (!id) { res.status(400).json({ error: 'Missing prize id' }); return; }
      const up = await fetch(`${SUPABASE_URL}/rest/v1/passport_prizes?id=eq.${id}&physical=eq.true`, {
        method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ status, sent_at: status === 'sent' ? new Date().toISOString() : null }),
      });
      const done = up.ok ? await up.json() : [];
      if (!Array.isArray(done) || !done.length) { res.status(404).json({ error: 'Prize not found' }); return; }
      res.status(200).json({ success: true, prize: done[0] });
      return;
    }

    // action: 'dashboard' — what needs attention today
    if (action === 'dashboard') {
      const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST date
      const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
      const get = async (path) => { try { const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: svcHeaders }); return r.ok ? await r.json() : []; } catch (e) { return []; } };
      const [requested, upcoming, recent, apps, stays] = await Promise.all([
        get(`bookings?status=eq.requested&select=id,stay_name,guest,guest_phone,dates,checkin_date,created_at&order=created_at.asc&limit=50`),
        get(`bookings?status=eq.confirmed&checkin_date=gte.${today}&select=id,stay_name,guest,guest_phone,dates,checkin_date&order=checkin_date.asc&limit=20`),
        get(`bookings?created_at=gte.${encodeURIComponent(weekAgo)}&select=id,status,amount&limit=500`),
        get(`partner_applications?status=eq.pending&select=id,created_at&limit=100`),
        get(`stays?select=id,status`),
      ]);
      const count = (arr, f) => (Array.isArray(arr) ? arr.filter(f).length : 0);
      res.status(200).json({
        success: true,
        today,
        requested: Array.isArray(requested) ? requested : [],
        upcoming: Array.isArray(upcoming) ? upcoming : [],
        bookingsThisWeek: Array.isArray(recent) ? recent.length : 0,
        cancelledThisWeek: count(recent, b => b.status === 'cancelled'),
        pendingHostApplications: Array.isArray(apps) ? apps.length : 0,
        staysLive: count(stays, s => (s.status || 'active') === 'active'),
        staysHidden: count(stays, s => s.status === 'hidden'),
      });
      return;
    }

    res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    res.status(500).json({ error: 'Server error: ' + err.message });
  }
};
