// One-time signed upload links for photos. The browser uploads straight to storage with
// the link, so uploads work whatever the bucket's browser (RLS) rules are, for guests,
// hosts and admin alike, and the file name is always chosen by the server.
const { randomBytes } = require('crypto');
const PHOTO_EXT = ['jpg', 'png', 'webp'];

// Returns { path, token } or { error: [status, message] }.
async function signPhotoUpload({ url, headers, bucket, prefix, ext }) {
  const e = String(ext || '').toLowerCase().replace('jpeg', 'jpg');
  if (!PHOTO_EXT.includes(e)) return { error: [400, 'Please choose a JPG, PNG or WebP photo'] };
  const path = `${prefix}-${randomBytes(8).toString('hex')}.${e}`;
  try {
    const r = await fetch(`${url}/storage/v1/object/upload/sign/${bucket}/${path}`, { method: 'POST', headers, body: '{}' });
    const j = await r.json().catch(() => ({}));
    const token = r.ok ? ((String(j.url || j.signedURL || '').match(/[?&]token=([^&]+)/) || [])[1] || j.token) : null;
    if (token) return { path, token: decodeURIComponent(token) };
    console.error('photo sign failed', bucket, r.status, JSON.stringify(j).slice(0, 200));
  } catch (err) { console.error('photo sign failed', bucket, err.message); }
  return { error: [500, 'Could not start the photo upload — please try again'] };
}
module.exports = { signPhotoUpload };
