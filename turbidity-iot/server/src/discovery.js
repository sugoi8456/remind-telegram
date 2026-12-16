// ตอบบอร์ด ESP32 ที่ตั้ง SERVER_URL "auto" ให้รู้ว่าเซิร์ฟเวอร์อยู่ที่ IP/พอร์ตไหน
//   บอร์ด broadcast UDP 41234 : "AQG1 DISCOVER <nonce 32 hex>"
//   ตอบกลับ                   : "AQG1 SERVER <http port> <HMAC-SHA256(DEVICE_KEY, "AQG1|nonce|port")>"
// บอร์ดตรวจลายเซ็นก่อนใช้ → เครื่องที่ไม่รู้ DEVICE_KEY ปลอมเป็นเซิร์ฟเวอร์ไม่ได้
const dgram = require('dgram');
const crypto = require('crypto');
const os = require('os');

const REQ = /^AQG1 DISCOVER ([0-9a-f]{32})$/;

function sign(key, nonce, port) {
  return crypto.createHmac('sha256', key).update(`AQG1|${nonce}|${port}`).digest('hex');
}

function reply(msg, key, httpPort) {
  const m = REQ.exec(msg.toString('utf8').trim());
  if (!m || !key) return null;
  return `AQG1 SERVER ${httpPort} ${sign(key, m[1], httpPort)}`;
}

// IPv4 ของคอมเครื่องนี้ (ไว้บอกผู้ใช้ว่าเปิดเว็บจากมือถือที่ไหน)
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
    }
  }
  return out;
}

function start({ port, httpPort, key, log = console }) {
  if (!port) return null;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let last = 0, count = 0;
  sock.on('message', (msg, rinfo) => {
    const now = Date.now();                     // จำกัดไม่เกิน 20 คำตอบ/วินาที
    if (now - last > 1000) { last = now; count = 0; }
    if (++count > 20) return;
    const r = reply(msg, key, httpPort);
    if (!r) return;
    sock.send(r, rinfo.port, rinfo.address);
    if (log) log.log(`[discover] ตอบบอร์ดที่ ${rinfo.address}`);
  });
  sock.on('error', (err) => {
    if (log) log.warn(`⚠️  เปิดพอร์ตค้นหาอัตโนมัติ UDP ${port} ไม่ได้ (${err.code || err.message}) — บอร์ดที่ตั้ง SERVER_URL "auto" จะหาเซิร์ฟเวอร์ไม่เจอ ให้ใส่ IP ใน secrets.h แทน`);
    sock.close();
  });
  sock.bind(port);
  return sock;
}

module.exports = { start, reply, sign, lanAddresses };
