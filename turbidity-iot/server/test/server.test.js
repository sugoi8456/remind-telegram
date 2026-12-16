// ทดสอบเซิร์ฟเวอร์ทั้งระบบผ่าน HTTP (ใช้ฐานข้อมูลชั่วคราว ไม่แตะข้อมูลจริง)
//   npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaguard-test-'));
Object.assign(process.env, {
  DATA_DIR: tmp,
  DEVICE_KEY: 'test-device-key-123',
  ADMIN_PASSWORD: 'test-admin-pw',
  LINE_CHANNEL_ACCESS_TOKEN: '',
  LINE_CHANNEL_SECRET: 'line-secret-for-test',
  LINE_REGISTER_CODE: '9999',
  TZ_OFFSET_MINUTES: '420',
});

const app = require('../server');
let base, server;

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const req = (method, p, { body, headers = {} } = {}) => fetch(base + p, {
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
});
const json = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });
const DEV = { 'X-Device-Key': 'test-device-key-123' };
const ADMIN = { 'X-Admin-Password': 'test-admin-pw' };

const BOOT = 12345;
const tele = (extra = {}) => ({
  device_id: 'esp32-test', boot_id: BOOT, uptime_s: 10, ntu: 40, voltage: 4.15, valve: 0,
  sensor_fault: false, max_open_lock: false, above_for_s: 0, normal_for_s: 5, mode: 'auto',
  threshold_ntu: 100, rssi: -60, fw: '1.1.0', events: [], ...extra,
});
const send = (extra, headers = DEV) => req('POST', '/api/device/telemetry', { body: tele(extra), headers }).then(json);

test('telemetry ต้องมี DEVICE_KEY ที่ถูกต้อง', async () => {
  assert.equal((await send({}, {})).status, 401);
  assert.equal((await send({}, { 'X-Device-Key': 'wrong' })).status, 401);
});

test('telemetry ที่ข้อมูลผิดรูปแบบถูกปฏิเสธ', async () => {
  assert.equal((await send({ boot_id: 'abc' })).status, 400);
  assert.equal((await send({ events: 'x' })).status, 400);
  const r = await req('POST', '/api/device/telemetry', { body: '{bad json', headers: DEV });
  assert.equal(r.status, 400);
});

test('รับ telemetry แล้วตอบค่าตั้ง + สถานะออนไลน์', async () => {
  const r = await send({});
  assert.equal(r.status, 200);
  assert.equal(r.body.ack_seq, 0);
  assert.deepEqual(Object.keys(r.body.config).sort(),
    ['clean_voltage', 'close_delay_s', 'max_open_s', 'mode', 'open_delay_s', 'threshold_ntu']);
  const { threshold_ntu, open_delay_s, close_delay_s, max_open_s } = r.body.config;
  assert.deepEqual({ threshold_ntu, open_delay_s, close_delay_s, max_open_s },
    { threshold_ntu: 100, open_delay_s: 10, close_delay_s: 10, max_open_s: 30 }, 'ค่าเริ่มต้น เปิด 10 / ปิด 10 / เปิดนานสุด 30 วิ');
  const st = await json(await req('GET', '/api/status'));
  assert.equal(st.body.online, true);
  assert.equal(st.body.device.ntu, 40);
});

test('เหตุการณ์เปิด/ปิดวาล์ว → นับการโบลว์ + ack + ไม่นับซ้ำ', async () => {
  const before = (await json(await req('GET', '/api/status'))).body.counts.today.count;
  let r = await send({ valve: 1, ntu: 250, events: [{ seq: 1, type: 'valve_open', reason: 'auto', ntu: 230, ms_ago: 3000 }] });
  assert.equal(r.body.ack_seq, 1);
  let st = (await json(await req('GET', '/api/status'))).body;
  assert.ok(st.open_blowdown, 'มีรายการโบลว์ที่กำลังเปิด');
  // ส่งซ้ำ (เช่น บอร์ดไม่ได้รับ ack) ต้องไม่สร้างรายการซ้ำ
  r = await send({ valve: 1, ntu: 260, events: [{ seq: 1, type: 'valve_open', reason: 'auto', ntu: 230, ms_ago: 5000 }] });
  assert.equal(r.body.ack_seq, 1);
  r = await send({ valve: 0, ntu: 50, events: [{ seq: 2, type: 'valve_close', reason: 'auto', ntu: 60, ms_ago: 0 }] });
  assert.equal(r.body.ack_seq, 2);
  st = (await json(await req('GET', '/api/status'))).body;
  assert.equal(st.open_blowdown, null);
  assert.equal(st.counts.today.count, before + 1);
  const blow = (await json(await req('GET', '/api/blowdowns'))).body[0];
  assert.ok(blow.duration_s >= 3 && blow.duration_s < 10, `duration ${blow.duration_s}`);
  assert.equal(blow.peak_ntu, 260);
  const ev = (await json(await req('GET', '/api/events'))).body.map((e) => e.type);
  assert.ok(ev.includes('valve_open') && ev.includes('valve_close'));
});

test('เปิดซ้อนโดยไม่มีเหตุการณ์ปิด → ปิดรายการค้างให้เอง', async () => {
  await send({ valve: 1, events: [{ seq: 3, type: 'valve_open', reason: 'auto', ntu: 200, ms_ago: 0 }] });
  await send({ valve: 1, events: [{ seq: 4, type: 'valve_open', reason: 'auto', ntu: 210, ms_ago: 0 }] });
  const open = (await json(await req('GET', '/api/blowdowns'))).body.filter((b) => b.end_ts == null);
  assert.equal(open.length, 1);
  await send({ valve: 0, events: [{ seq: 5, type: 'valve_close', reason: 'auto', ntu: 50, ms_ago: 0 }] });
});

test('แก้ค่าตั้งต้องใช้รหัสผู้ดูแล และค่าถูกจำกัดช่วง', async () => {
  assert.equal((await req('PUT', '/api/config', { body: { threshold_ntu: 50 } })).status, 401);
  const r = await json(await req('PUT', '/api/config', { body: { threshold_ntu: 99999, open_delay_s: 0, mode: 'hack' }, headers: ADMIN }));
  assert.equal(r.status, 200);
  assert.equal(r.body.threshold_ntu, 3000);
  assert.equal(r.body.open_delay_s, 1);
  assert.equal(r.body.mode, 'auto');
  const t = await send({});
  assert.equal(t.body.config.threshold_ntu, 3000, 'บอร์ดได้รับค่าใหม่');
  await req('PUT', '/api/config', { body: { threshold_ntu: 100, open_delay_s: 10 }, headers: ADMIN });
});

test('บอร์ดรีบูต → โหมดกลับเป็นอัตโนมัติ และเริ่มนับ seq ใหม่', async () => {
  await req('PUT', '/api/config', { body: { mode: 'open' }, headers: ADMIN });
  let r = await send({ valve: 1, events: [{ seq: 6, type: 'valve_open', reason: 'manual', ntu: 40, ms_ago: 0 }] });
  assert.equal(r.body.config.mode, 'open');
  r = await send({ boot_id: BOOT + 1, valve: 0, events: [] });
  assert.equal(r.body.ack_seq, 0);
  assert.equal(r.body.config.mode, 'auto');
  const st = (await json(await req('GET', '/api/status'))).body;
  assert.equal(st.open_blowdown, null, 'ปิดรายการโบลว์ที่ค้างตอนรีบูต');
  r = await send({ boot_id: BOOT + 1, events: [{ seq: 1, type: 'sensor_fault', reason: 'fault', ntu: 0, ms_ago: 0 }], sensor_fault: true });
  assert.equal(r.body.ack_seq, 1);
});

test('คาลิเบรตไม่ได้ขณะเซ็นเซอร์ผิดปกติ', async () => {
  const r = await json(await req('POST', '/api/calibrate', { headers: ADMIN }));
  assert.equal(r.status, 400);
  await send({ boot_id: BOOT + 1, sensor_fault: false, voltage: 4.1,
    events: [{ seq: 2, type: 'sensor_ok', reason: 'fault', ntu: 0, ms_ago: 0 }] });
  const ok = await json(await req('POST', '/api/calibrate', { headers: ADMIN }));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.clean_voltage, 4.1);
});

test('สถิติรายวัน/เดือน/ปี และ CSV', async () => {
  const d = (await json(await req('GET', '/api/stats/daily?days=7'))).body;
  assert.equal(d.length, 7);
  assert.ok(d[6].blowdowns >= 1);
  const m = (await json(await req('GET', `/api/stats/monthly?year=${new Date().getFullYear()}`))).body;
  assert.equal(m.length, 12);
  const y = (await json(await req('GET', '/api/stats/yearly'))).body;
  assert.ok(y.length >= 1);
  const buf = Buffer.from(await (await req('GET', '/api/export/blowdowns.csv')).arrayBuffer());
  assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'มี BOM ให้ Excel อ่านภาษาไทยได้');
  const csv = buf.toString('utf8').slice(1);
  assert.match(csv, /^id,start_local,end_local,/);
  assert.equal(csv.trim().split('\n').length, 5);
});

test('LINE webhook ตรวจลายเซ็น', async () => {
  const body = JSON.stringify({ events: [] });
  const bad = await fetch(`${base}/api/line/webhook`, { method: 'POST', body, headers: { 'x-line-signature': 'nope' } });
  assert.equal(bad.status, 401);
  const sig = crypto.createHmac('sha256', 'line-secret-for-test').update(body).digest('base64');
  const good = await fetch(`${base}/api/line/webhook`, { method: 'POST', body, headers: { 'x-line-signature': sig } });
  assert.equal(good.status, 200);
});

test('ใส่รหัสผู้ดูแลผิดหลายครั้ง → ถูกล็อกชั่วคราว', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await req('PUT', '/api/config', { body: {}, headers: { 'X-Admin-Password': 'guess' + i } });
  assert.equal(last.status, 429);
});

test('หน้าเว็บและไลบรารีกราฟเสิร์ฟได้', async () => {
  const page = await req('GET', '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await req('GET', '/vendor/chart.umd.js')).status, 200);
  assert.equal((await req('GET', '/api/health')).status, 200);
});

test('ค้นหาเซิร์ฟเวอร์อัตโนมัติ: ตอบบอร์ดผ่าน UDP พร้อมลายเซ็น', async () => {
  const discovery = require('../src/discovery');
  const dgram = require('dgram');
  // เวกเตอร์เดียวกับที่เฟิร์มแวร์ทดสอบ (firmware/test/test_firmware.cpp [2b])
  assert.equal(discovery.sign('test-key-for-vector', '00112233445566778899aabbccddeeff', 3000),
    '9dda7e9368419bb3120241207e0260de983986a4cbbf64c76d6580e4109abe0f');
  assert.equal(discovery.reply(Buffer.from('hello'), 'k', 3000), null);
  assert.equal(discovery.reply(Buffer.from('AQG1 DISCOVER 00112233445566778899aabbccddeeff'), '', 3000), null);

  const srv = discovery.start({ port: 0, httpPort: 3000, key: 'k', log: null });
  assert.equal(srv, null, 'port 0 = ปิด');
  const sock = discovery.start({ port: 41999, httpPort: 3456, key: 'secret-key', log: null });
  await new Promise((r) => sock.once('listening', r));
  const cli = dgram.createSocket('udp4');
  const nonce = crypto.randomBytes(16).toString('hex');
  const got = await new Promise((resolve, reject) => {
    cli.once('message', (m) => resolve(m.toString()));
    setTimeout(() => reject(new Error('timeout')), 2000);
    cli.send(`AQG1 DISCOVER ${nonce}`, 41999, '127.0.0.1');
  });
  cli.close(); sock.close();
  assert.equal(got, `AQG1 SERVER 3456 ${discovery.sign('secret-key', nonce, 3456)}`);
});
