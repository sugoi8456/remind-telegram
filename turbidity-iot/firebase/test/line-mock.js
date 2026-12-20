// ตัวจำลอง LINE Messaging API สำหรับทดสอบ (พอร์ต 9110 หรือ LINE_MOCK_PORT)
//   ตรวจข้อความ text/flex ตามสเปก LINE (altText, สี, ขนาด, โครง box) · ยอมรับ token "test-line-token" เท่านั้น · บันทึกทุกข้อความไว้ให้ชุดทดสอบตรวจ
//   ควบคุม: GET /__log, POST /__reset, POST /__mode {"quota_exceeded":true}
const http = require('http');
const PORT = Number(process.env.LINE_MOCK_PORT || 9110);
const TOKEN = 'test-line-token';
const ID_RE = /^[UCR][0-9a-f]{32}$/;
let log = [];
let mode = { quota_exceeded: false };

// ---- ตรวจโครงสร้าง Flex Message ตามสเปก LINE (เฉพาะส่วนที่ระบบนี้ใช้) ----
const SIZES = ['xxs', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl', '3xl', '4xl', '5xl'];
const SPACE = ['none', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl'];
const COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const LEN_RE = /^(\d+(\.\d+)?(px|%))$/;
const chars = (t) => [...t].length;
function flexErr(n, path, depth = 0) {
  if (!n || typeof n !== 'object') return `${path}: ไม่ใช่ object`;
  if (depth > 12) return `${path}: ซ้อนลึกเกินไป`;
  for (const k of ['color', 'backgroundColor', 'borderColor']) if (k in n && !COLOR_RE.test(n[k])) return `${path}.${k}: สีไม่ถูกต้อง ${n[k]}`;
  for (const k of ['width', 'height', 'maxWidth', 'maxHeight', 'offsetTop', 'offsetStart', 'offsetEnd', 'offsetBottom']) {
    if (k === 'height' && n.type === 'button') { if (!['sm', 'md'].includes(n.height)) return `${path}.height: ปุ่มใช้ sm/md`; continue; }
    if (k in n && !LEN_RE.test(n[k])) return `${path}.${k}: ความยาวไม่ถูกต้อง ${n[k]}`;
  }
  for (const k of ['paddingAll', 'paddingTop', 'paddingStart', 'cornerRadius'])
    if (k in n && !LEN_RE.test(n[k]) && !SPACE.includes(n[k])) return `${path}.${k}: ไม่ถูกต้อง ${n[k]}`;
  for (const k of ['spacing', 'margin']) if (k in n && !SPACE.includes(n[k]) && !LEN_RE.test(n[k])) return `${path}.${k}: ไม่ถูกต้อง ${n[k]}`;
  if ('position' in n && !['relative', 'absolute'].includes(n.position)) return `${path}.position`;
  if ('flex' in n && !(Number.isInteger(n.flex) && n.flex >= 0)) return `${path}.flex`;
  switch (n.type) {
    case 'box':
      if (!['vertical', 'horizontal', 'baseline'].includes(n.layout)) return `${path}.layout`;
      if (!Array.isArray(n.contents)) return `${path}.contents: ต้องเป็น array`;
      for (let i = 0; i < n.contents.length; i++) {
        const c = n.contents[i];
        if (n.layout === 'baseline' && !['text', 'icon', 'filler', 'span'].includes(c.type)) return `${path}.contents[${i}]: baseline box ใส่ ${c.type} ไม่ได้`;
        const e = flexErr(c, `${path}.contents[${i}]`, depth + 1); if (e) return e;
      }
      return null;
    case 'text':
      if (typeof n.text !== 'string' || !n.text.length) return `${path}.text: ว่าง`;
      if ('size' in n && !SIZES.includes(n.size)) return `${path}.size`;
      if ('weight' in n && !['regular', 'bold'].includes(n.weight)) return `${path}.weight`;
      if ('align' in n && !['start', 'end', 'center'].includes(n.align)) return `${path}.align`;
      return null;
    case 'separator': return null;
    case 'filler': return null;
    case 'button': {
      const a = n.action || {};
      if (!['primary', 'secondary', 'link', undefined].includes(n.style)) return `${path}.style`;
      if (a.type !== 'uri' && a.type !== 'message' && a.type !== 'postback') return `${path}.action.type`;
      if (!a.label || chars(a.label) > 40) return `${path}.action.label`;
      if (a.type === 'uri' && !/^(https?|line|tel):/.test(a.uri || '')) return `${path}.action.uri`;
      return null;
    }
    default: return `${path}: ไม่รู้จักชนิด ${n.type}`;
  }
}
function bubbleErr(b, path) {
  if (!b || b.type !== 'bubble') return `${path}: ต้องเป็น bubble`;
  if ('size' in b && !['nano', 'micro', 'deca', 'hecto', 'kilo', 'mega', 'giga'].includes(b.size)) return `${path}.size`;
  for (const part of ['header', 'hero', 'body', 'footer']) {
    if (!(part in b)) continue;
    if (b[part].type !== 'box') return `${path}.${part}: ต้องเป็น box`;
    const e = flexErr(b[part], `${path}.${part}`); if (e) return e;
  }
  if (!b.body && !b.header) return `${path}: ไม่มีเนื้อหา`;
  return null;
}
function messageErr(m) {
  if (m.type === 'text') return typeof m.text === 'string' && m.text.length && m.text.length <= 5000 ? null : 'text ไม่ถูกต้อง';
  if (m.type !== 'flex') return `ไม่รองรับชนิด ${m.type}`;
  if (typeof m.altText !== 'string' || !m.altText.length || chars(m.altText) > 400) return 'altText ต้องมี 1–400 ตัวอักษร';
  if (Buffer.byteLength(JSON.stringify(m.contents)) > 30000) return 'Flex ใหญ่เกิน 30 KB';
  if (m.contents && m.contents.type === 'carousel') {
    if (!Array.isArray(m.contents.contents) || !m.contents.contents.length || m.contents.contents.length > 12) return 'carousel ต้องมี 1–12 bubble';
    for (let i = 0; i < m.contents.contents.length; i++) { const e = bubbleErr(m.contents.contents[i], `contents[${i}]`); if (e) return e; }
    return null;
  }
  return bubbleErr(m.contents, 'contents');
}
const DUMP = process.env.LINE_MOCK_DUMP;   // ไฟล์เก็บการ์ดทุกใบที่ส่งผ่าน (ใช้ทำภาพตัวอย่าง: flex-preview.js)
const entry = (kind, to, msgs) => {
  if (DUMP && msgs[0].type === 'flex') require('fs').appendFileSync(DUMP, JSON.stringify({ kind, altText: msgs[0].altText, contents: msgs[0].contents }) + '\n');
  return entry0(kind, to, msgs);
};
const entry0 = (kind, to, msgs) => ({ kind, to, text: msgs[0].type === 'flex' ? msgs[0].altText : msgs[0].text, flex: msgs[0].type === 'flex' ? msgs[0].contents : undefined, at: Date.now() });

const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const url = req.url.split('?')[0];
    if (url === '/__log') return send(res, 200, log);
    if (url === '/__reset') { log = []; mode = { quota_exceeded: false }; return send(res, 200, {}); }
    if (url === '/__mode') { mode = { ...mode, ...JSON.parse(body || '{}') }; return send(res, 200, mode); }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { message: 'Authentication failed. Confirm that the access token in the authorization header is valid.' });
    if (req.method === 'GET' && url === '/v2/bot/message/quota') return send(res, 200, { type: 'limited', value: 300 });
    if (req.method === 'GET' && url === '/v2/bot/message/quota/consumption') return send(res, 200, { totalUsage: log.reduce((n, m) => n + (m.to ? 1 : 3), 0) });
    let mm;
    if (req.method === 'GET' && (mm = /^\/v2\/bot\/profile\/([UCR][0-9a-f]{32})$/.exec(url))) return send(res, 200, { userId: mm[1], displayName: 'ผู้ใช้ทดสอบ' });
    if (req.method === 'GET' && (mm = /^\/v2\/bot\/group\/(C[0-9a-f]{32})\/summary$/.exec(url))) return send(res, 200, { groupId: mm[1], groupName: 'กลุ่มฟาร์มทดสอบ' });
    if (req.method === 'POST' && url === '/v2/bot/message/reply') {
      const j = JSON.parse(body || '{}');
      if (!j.replyToken || !Array.isArray(j.messages) || !j.messages.length) return send(res, 400, { message: 'Invalid reply token' });
      const re = j.messages.map(messageErr).find(Boolean);
      if (re) return send(res, 400, { message: 'The request body has 1 error(s)', details: [{ message: re }] });
      log.push(entry('reply', j.replyToken, j.messages));
      return send(res, 200, {});
    }
    if (req.method !== 'POST' || !['/v2/bot/message/push', '/v2/bot/message/broadcast'].includes(url)) return send(res, 404, { message: 'Not found' });
    let j;
    try { j = JSON.parse(body); } catch { return send(res, 400, { message: 'The request body has 1 error(s)' }); }
    const msgs = j.messages;
    if (!Array.isArray(msgs) || !msgs.length || msgs.length > 5) return send(res, 400, { message: 'The request body has 1 error(s)' });
    const err = msgs.map(messageErr).find(Boolean);
    if (err) { console.error('[line-mock] ปฏิเสธ:', err); return send(res, 400, { message: 'The request body has 1 error(s)', details: [{ message: err }] }); }
    if (url.endsWith('/push') && !ID_RE.test(j.to || '')) return send(res, 400, { message: "The property, 'to', in the request body is invalid" });
    if (mode.quota_exceeded) return send(res, 429, { message: 'You have reached your monthly limit.' });
    log.push(entry(url.endsWith('/push') ? 'push' : 'broadcast', j.to || null, msgs));
    send(res, 200, {});
  });
}).listen(PORT, '127.0.0.1', () => console.log(`LINE mock on :${PORT}`));
