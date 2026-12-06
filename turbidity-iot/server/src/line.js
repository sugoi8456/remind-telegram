// LINE Official Account — Messaging API
const crypto = require('crypto');
const db = require('./db');

const API = 'https://api.line.me/v2/bot';
const token = () => process.env.LINE_CHANNEL_ACCESS_TOKEN || '';
const secret = () => process.env.LINE_CHANNEL_SECRET || '';

function enabled() {
  return Boolean(token());
}

function verifySignature(rawBody, signature) {
  if (!secret() || !signature) return false;
  const expected = crypto.createHmac('sha256', secret()).update(rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function call(pathname, body) {
  const res = await fetch(API + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LINE ${pathname} ${res.status}: ${text.slice(0, 200)}`);
  }
}

function textMessage(text) {
  return { type: 'text', text: text.slice(0, 4900) };
}

async function reply(replyToken, text) {
  if (!enabled()) return;
  await call('/message/reply', { replyToken, messages: [textMessage(text)] });
}

// ส่งถึงผู้รับทุกคนที่ลงทะเบียนไว้ — คืนค่าจำนวนที่ส่งสำเร็จ
async function broadcast(text) {
  if (!enabled()) return 0;
  const rows = db.prepare('SELECT id FROM line_recipients WHERE active = 1').all();
  let ok = 0;
  for (const r of rows) {
    try {
      await call('/message/push', { to: r.id, messages: [textMessage(text)] });
      ok++;
    } catch (err) {
      console.error('[line] push failed:', r.id.slice(0, 6) + '…', err.message);
    }
  }
  return ok;
}

async function fetchName(source) {
  try {
    const url = source.type === 'group'
      ? `${API}/group/${source.groupId}/summary`
      : `${API}/profile/${source.userId}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token()}` } });
    if (!res.ok) return null;
    const j = await res.json();
    return j.displayName || j.groupName || null;
  } catch {
    return null;
  }
}

module.exports = { enabled, verifySignature, reply, broadcast, fetchName };
