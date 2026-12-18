// ตัวจำลอง LINE Messaging API สำหรับทดสอบ (พอร์ต 9110 หรือ LINE_MOCK_PORT)
//   ยอมรับ token "test-line-token" เท่านั้น · บันทึกทุกข้อความไว้ให้ชุดทดสอบตรวจ
//   ควบคุม: GET /__log, POST /__reset, POST /__mode {"quota_exceeded":true}
const http = require('http');
const PORT = Number(process.env.LINE_MOCK_PORT || 9110);
const TOKEN = 'test-line-token';
const ID_RE = /^[UCR][0-9a-f]{32}$/;
let log = [];
let mode = { quota_exceeded: false };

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
      if (!j.replyToken || !Array.isArray(j.messages)) return send(res, 400, { message: 'Invalid reply token' });
      log.push({ kind: 'reply', to: j.replyToken, text: j.messages[0].text, at: Date.now() });
      return send(res, 200, {});
    }
    if (req.method !== 'POST' || !['/v2/bot/message/push', '/v2/bot/message/broadcast'].includes(url)) return send(res, 404, { message: 'Not found' });
    let j;
    try { j = JSON.parse(body); } catch { return send(res, 400, { message: 'The request body has 1 error(s)' }); }
    const msgs = j.messages;
    if (!Array.isArray(msgs) || !msgs.length || msgs.some((m) => m.type !== 'text' || typeof m.text !== 'string' || !m.text.length || m.text.length > 5000))
      return send(res, 400, { message: 'The request body has 1 error(s)' });
    if (url.endsWith('/push') && !ID_RE.test(j.to || '')) return send(res, 400, { message: "The property, 'to', in the request body is invalid" });
    if (mode.quota_exceeded) return send(res, 429, { message: 'You have reached your monthly limit.' });
    log.push({ kind: url.endsWith('/push') ? 'push' : 'broadcast', to: j.to || null, text: msgs[0].text, at: Date.now() });
    send(res, 200, {});
  });
}).listen(PORT, '127.0.0.1', () => console.log(`LINE mock on :${PORT}`));
