// ทดสอบ Google Apps Script (apps-script/Code.gs) บนคอมพิวเตอร์
//   จำลองบริการของ Google (UrlFetchApp, SpreadsheetApp, PropertiesService, CacheService, LockService, ScriptApp, ContentService)
//   แต่คำขอ HTTP ส่งจริงเข้า Firebase Emulator (:9099 / :9000) และตัวจำลอง LINE (line-mock.js :9110)
//   รัน: node firebase/test/gas-test.js   (run_tests.sh เรียกให้)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');

const DB = 'http://127.0.0.1:9000', NS = 'demo-aquaguard-default-rtdb';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com';
const LINE_MOCK = 'http://127.0.0.1:9110';
const DEV = 'esp32-turbidity-01';
const U1 = 'U0123456789abcdef0123456789abcdef', U2 = 'U11111111111111111111111111111111'.replace(/1/g, 'a').replace(/^a/, 'U');
const G1 = 'C0123456789abcdef0123456789abcdef';

let fails = 0, checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { fails++; console.log('  FAIL:', msg); } else console.log('  ok  ', msg); };

// ---------------------------------------------------------------- HTTP แบบ synchronous (เหมือน UrlFetchApp)
function curl(method, url, { payload, contentType, headers = {} } = {}) {
  const args = ['-s', '-X', method.toUpperCase(), '-w', '\n%{http_code}', url];
  if (contentType) args.push('-H', `Content-Type: ${contentType}`);
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (payload != null) args.push('--data-binary', '@-');
  const out = execFileSync('curl', args, { input: payload ?? '', encoding: 'utf8' });
  const i = out.lastIndexOf('\n');
  return { code: Number(out.slice(i + 1)), text: out.slice(0, i) };
}
const owner = (m, p, body) => {
  const r = curl(m, `${DB}/${p}.json?ns=${NS}`, { payload: body === undefined ? null : JSON.stringify(body), contentType: 'application/json', headers: { Authorization: 'Bearer owner' } });
  return { code: r.code, json: r.text ? JSON.parse(r.text) : null };
};
const signUp = (email, password) => JSON.parse(curl('POST', `${AUTH}/v1/accounts:signUp?key=fake`, { payload: JSON.stringify({ email, password, returnSecureToken: true }), contentType: 'application/json' }).text);
const asUser = (tok, m, p, body) => curl(m, `${DB}/${p}.json?ns=${NS}&auth=${tok}`, { payload: body === undefined ? null : JSON.stringify(body), contentType: 'application/json' }).code;
const lineLog = () => JSON.parse(curl('GET', `${LINE_MOCK}/__log`).text);
const lineReset = () => curl('POST', `${LINE_MOCK}/__reset`, { payload: '{}' });

// ---------------------------------------------------------------- บริการ Google จำลอง
function makeGoogle() {
  const props = new Map(), cache = new Map(), triggers = [];
  const sheets = new Map();
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    setValues(v) {
      v.forEach((row, i) => { const rr = this.r + i - 1; while (this.sh.rows.length <= rr) this.sh.rows.push([]); row.forEach((x, j) => { this.sh.rows[rr][this.c + j - 1] = x; }); });
      return this;
    }
    getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.rows[this.r + i - 1] || []; o.push(Array.from({ length: this.nc }, (_, j) => row[this.c + j - 1] ?? '')); } return o; }
    setFontWeight() { return this; }
    setNumberFormat() { return this; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.rows = []; this.frozen = 0; }
    getLastRow() { return this.rows.length; }
    getRange(r, c, nr = 1, nc = 1) { return typeof r === 'string' ? new Range(this, 1, 1, 0, 0) : new Range(this, r, c, nr, nc); }
    setFrozenRows(n) { this.frozen = n; }
  }
  const ss = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = new Sheet(n); sheets.set(n, s); return s; },
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST-SHEET/edit',
  };
  const store = (m) => ({ getProperty: (k) => (m.has(k) ? m.get(k) : null), setProperty: (k, v) => m.set(k, String(v)), deleteProperty: (k) => m.delete(k) });
  const g = {
    console: { log: () => {}, warn: () => {}, error: (...a) => g.__errors.push(a.map(String).join(' ')) },
    __errors: [], __fetches: 0,
    PropertiesService: { getScriptProperties: () => store(props) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, String(v)), remove: (k) => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (n) => ({ create: () => { const t = { fn, n, getHandlerFunction: () => fn }; triggers.push(t); return t; } }) }) }),
    },
    ContentService: { MimeType: { JSON: 'json', TEXT: 'text' }, createTextOutput: (s) => ({ content: s, setMimeType() { return this; } }) },
    UrlFetchApp: {
      fetch: (url, o = {}) => {
        g.__fetches++;
        const r = curl(o.method || 'get', url, { payload: o.payload, contentType: o.contentType, headers: o.headers || {} });
        if (r.code >= 400 && !o.muteHttpExceptions) throw new Error(`HTTP ${r.code}`);
        return { getResponseCode: () => r.code, getContentText: () => r.text };
      },
    },
  };
  return { g, props, cache, sheets, triggers };
}

function loadScript(extraProps) {
  const env = makeGoogle();
  const ctx = vm.createContext(env.g);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8') + '\n;this.__api = { setup, tick, doPost, doGet, testLine, fb_, fmtThai_ };', ctx);
  for (const [k, v] of Object.entries(extraProps)) env.props.set(k, v);
  return { ...env, api: ctx.__api };
}

const webhook = (api, events) => api.doPost({ postData: { contents: JSON.stringify({ destination: 'x', events }) } });
const msg = (text, source, tok = 'rt-' + Math.random().toString(36).slice(2)) => ({ type: 'message', replyToken: tok, source, message: { type: 'text', text } });
const replies = () => lineLog().filter((m) => m.kind === 'reply').map((m) => m.text);

// ---------------------------------------------------------------- เริ่มทดสอบ
(async () => {
  if (curl('DELETE', 'http://127.0.0.1:9099/emulator/v1/projects/demo-aquaguard/accounts').code !== 200) { console.log('Firebase Emulator ไม่ทำงาน'); process.exit(2); }
  if (lineReset().code !== 200) { console.log('ตัวจำลอง LINE ไม่ทำงาน (node firebase/test/line-mock.js)'); process.exit(2); }
  owner('DELETE', '');
  const admin = signUp('owner@example.org', 'admin-pass-123');
  const hubAcc = signUp('apps-script@aquaguard-hub.example.com', 'hub-pass-123');
  const stranger = signUp('stranger@example.org', 'stranger-pass-1');
  owner('PUT', `admins/${admin.localId}`, true);
  owner('PUT', `admins/${hubAcc.localId}`, true);
  const now = Date.now();
  owner('PUT', `devices/${DEV}/ctrl`, { threshold_ntu: 5, open_delay_s: 10, close_delay_s: 10, max_open_s: 30, mode: 'auto', alert_on_open: true, alert_on_close: true, alert_offline: true, daily_summary_hour: 18 });
  owner('PUT', `devices/${DEV}/status`, { ntu: 1.2, valve: 0, ts: now, mode: 'auto', threshold_ntu: 5, line: { on: true, to: 0 } });

  const PROPS = {
    FIREBASE_API_KEY: 'fake-api-key', FIREBASE_DB_URL: DB, DB_QUERY_EXTRA: `&ns=${NS}`, AUTH_URL: AUTH,
    HUB_EMAIL: 'apps-script@aquaguard-hub.example.com', HUB_PASSWORD: 'hub-pass-123',
    LINE_CHANNEL_ACCESS_TOKEN: 'test-line-token', LINE_API_URL: LINE_MOCK, REGISTER_CODE: '4821', ADMIN_CODE: '7777',
  };
  let S = loadScript(PROPS);
  const fullTick = () => { S.props.delete('last_sync'); S.api.tick(); };   // บังคับรอบซิงก์ชีต (ปกติทุก 5 นาที)

  console.log('[1] setup(): สร้างชีต + ตั้งเวลาทุก 1 นาที + รายงานสถานะขึ้น Firebase');
  const r = S.api.setup();
  check(/ติดตั้งเสร็จ/.test(r), 'setup() สำเร็จ');
  check(['เหตุการณ์', 'สรุปรายวัน', 'ความขุ่นรายชั่วโมง'].every((n) => S.sheets.has(n)), 'สร้างชีต 3 แผ่น');
  check(S.sheets.get('เหตุการณ์').rows[0][0] === 'เวลา' && S.sheets.get('เหตุการณ์').frozen === 1, 'หัวตารางภาษาไทย + ตรึงแถวแรก');
  check(S.triggers.length === 1 && S.triggers[0].fn === 'tick' && S.triggers[0].n === 1, 'ตั้งเวลาเรียก tick() ทุก 1 นาที');
  S.api.setup();
  check(S.triggers.length === 1, 'เรียก setup() ซ้ำไม่สร้างตัวตั้งเวลาซ้ำ');
  let hub = owner('GET', `devices/${DEV}/hub`).json;
  check(hub && hub.ok === true && hub.ts > now - 60000 && hub.sheet_url.includes('docs.google.com') && hub.line === true && hub.register === true, 'devices/<id>/hub: ทำงานปกติ + ลิงก์ชีต');

  console.log('[2] เหตุการณ์ → ชีต "เหตุการณ์" (ไม่ซ้ำ)');
  const push = (e) => owner('POST', `devices/${DEV}/events`, e);
  push({ type: 'valve_open', reason: 'auto', ntu: 12.3, thr: 5, ts: now - 50000 });
  push({ type: 'valve_close', reason: 'max_open', ntu: 9.1, dur_s: 30, peak_ntu: 15.2, thr: 5, ts: now - 20000 });
  push({ type: 'sensor_fault', reason: 'fault', ntu: 0, ts: now - 10000 });
  fullTick();
  let ev = S.sheets.get('เหตุการณ์').rows.slice(1);
  check(ev.length === 3, `บันทึก 3 เหตุการณ์ (${ev.length})`);
  check(ev[0][1] === 'เปิดวาล์ว' && ev[0][2] === 'อัตโนมัติ (ค่าความขุ่น)' && ev[0][3] === 12.3 && /^\d\d\/\d\d\/25\d\d \d\d:\d\d น\.$/.test(ev[0][0]), 'แถวเปิดวาล์ว: ภาษาไทย, เวลา พ.ศ., ค่า NTU');
  check(ev[1][1] === 'ปิดวาล์ว (เปิดครบเวลาสูงสุด)' && ev[1][5] === 30 && ev[1][6] === 15.2, 'แถวปิดวาล์ว: เปิดนาน 30 วิ สูงสุด 15.2');
  fullTick();
  check(S.sheets.get('เหตุการณ์').rows.length === 4, 'tick ซ้ำไม่บันทึกซ้ำ');
  push({ type: 'sensor_ok', reason: 'fault', ntu: 1, ts: now - 5000 });
  fullTick();
  ev = S.sheets.get('เหตุการณ์').rows.slice(1);
  check(ev.length === 4 && ev[3][1] === 'เซ็นเซอร์กลับมาปกติ', 'เหตุการณ์ใหม่ต่อท้าย');

  console.log('[3] สรุปรายวัน → ชีต "สรุปรายวัน" (อัปเดตแถวเดิม)');
  owner('PUT', `devices/${DEV}/daily/2026-12-17`, { blowdowns: 4, open_s: 600, turbid_s: 900, ntu_sum: 300, ntu_n: 100, ntu_min: 0.5, ntu_max: 22, updated: now - 86400000 });
  owner('PUT', `devices/${DEV}/daily/2026-12-18`, { blowdowns: 2, open_s: 60, turbid_s: 120, ntu_sum: 50, ntu_n: 20, ntu_min: 1, ntu_max: 9, updated: now });
  fullTick();
  let dy = S.sheets.get('สรุปรายวัน').rows.slice(1);
  check(dy.length === 2 && dy[0][0] === '2026-12-17' && dy[0][1] === 4 && dy[0][2] === 10 && dy[0][3] === 3 && dy[0][6] === 15, 'นำเข้า 2 วัน (ครั้ง, นาที, ค่าเฉลี่ย)');
  owner('PATCH', `devices/${DEV}/daily/2026-12-18`, { blowdowns: 3 });
  fullTick();
  dy = S.sheets.get('สรุปรายวัน').rows.slice(1);
  check(dy.length === 2 && dy[1][1] === 3, 'วันนี้เปิดเพิ่ม → แก้แถวเดิม ไม่เพิ่มแถว');

  console.log('[4] ค่าความขุ่นรายชั่วโมง (สรุปจาก history)');
  const H = 3600000, h0 = Math.floor(now / H) * H;
  for (let i = 0; i < 6; i++) owner('POST', `devices/${DEV}/history`, { ts: h0 - 2 * H + 60000 + i * 20000, ntu: 2 + i, valve: i >= 4 ? 1 : 0 });
  owner('POST', `devices/${DEV}/history`, { ts: h0 - 2 * H + 300000, ntu: 0, valve: 0, fault: 1 });
  owner('POST', `devices/${DEV}/history`, { ts: h0 - 30 * 60000 > now ? now - 60000 : h0 + 1000, ntu: 50, valve: 1 });   // ชั่วโมงปัจจุบัน (ยังไม่จบ)
  S.props.set('hr_cursor', String(h0 - 3 * H));
  fullTick();
  const hr = S.sheets.get('ความขุ่นรายชั่วโมง').rows.slice(1);
  check(hr.length === 1 && hr[0][2] === 4.5 && hr[0][3] === 2 && hr[0][4] === 7 && hr[0][5] === 33 && hr[0][6] === 6, 'ชั่วโมงที่มีข้อมูล: เฉลี่ย 4.5 ต่ำสุด 2 สูงสุด 7 วาล์วเปิด 33% (ไม่นับค่าเซ็นเซอร์เสีย)');
  check(/^\d\d:00–\d\d:00$/.test(hr[0][1]), 'ช่วงเวลาแสดงเป็นเวลาไทย');
  check(Number(S.props.get('hr_cursor')) === h0, 'ไม่สรุปชั่วโมงปัจจุบันที่ยังไม่จบ');

  console.log('[5] เฝ้าบอร์ด: ขาดการเชื่อมต่อ → LINE · กลับมา → ล้างสถานะ');
  S.g.__fetches = 0; S.api.tick();
  check(S.g.__fetches === 1, `นาทีปกติ (ไม่ถึงรอบซิงก์) ใช้คำขอเดียว — ประหยัดโควตา Apps Script (${S.g.__fetches})`);
  push({ type: 'valve_open', reason: 'manual', ntu: 3, thr: 5, ts: Date.now() });
  const evRows = S.sheets.get('เหตุการณ์').rows.length;
  S.api.tick();
  check(S.sheets.get('เหตุการณ์').rows.length === evRows, 'ยังไม่ครบ 5 นาที → ยังไม่ซิงก์ชีต');
  S.props.set('last_sync', String(Date.now() - 5 * 60000));
  S.api.tick();
  check(S.sheets.get('เหตุการณ์').rows.length === evRows + 1, 'ครบ 5 นาที → ซิงก์ชีต');
  lineReset();
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() - 5 * 60000, valve: 1, ntu: 8.4 });
  S.api.tick();
  let ll = lineLog();
  check(ll.length === 1 && ll[0].kind === 'broadcast' && ll[0].text.includes('📴 อุปกรณ์ขาดการเชื่อมต่อ') && ll[0].text.includes('5 นาทีที่แล้ว') && ll[0].text.includes('วาล์วล่าสุด: เปิด'), 'บอร์ดเงียบ 5 นาที → แจ้ง LINE (broadcast)');
  { const f = JSON.stringify(ll[0].flex || {});
    check(ll[0].flex && f.includes('"backgroundColor":"#475569"') && f.includes('"text":"นาที"') && f.includes('วาล์วล่าสุด') && f.includes('8.4 NTU'), 'แจ้งขาดการเชื่อมต่อเป็นการ์ด Flex (แถบเทา · นาทีที่หลุด · วาล์ว/ความขุ่นล่าสุด) — LINE mock ตรวจโครงสร้างผ่าน'); }
  check(owner('GET', `devices/${DEV}/hub`).json.offline === true, 'hub.offline = true (หน้าเว็บแสดงได้)');
  S.api.tick();
  check(lineLog().length === 1, 'ไม่แจ้งซ้ำทุกนาที');
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now(), valve: 0 });
  S.api.tick();
  check(lineLog().length === 1, 'กลับมาออนไลน์ + บอร์ดมี LINE token → ให้บอร์ดแจ้งเอง (สคริปต์ไม่ส่งซ้ำ)');
  check(owner('GET', `devices/${DEV}/hub`).json.offline === false, 'hub.offline = false');
  check(S.sheets.get('เหตุการณ์').rows.slice(-2).map((x) => x[1]).join() === 'ขาดการเชื่อมต่อ,กลับมาออนไลน์', 'บันทึกช่วงขาดการเชื่อมต่อลงชีต');
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() - 4 * 60000, line: { on: false } });
  S.api.tick();
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() });
  S.api.tick();
  ll = lineLog();
  check(ll.length === 3 && ll[2].text.includes('📶 อุปกรณ์กลับมาออนไลน์'), 'บอร์ดไม่มี LINE token → สคริปต์แจ้ง "กลับมาออนไลน์" ให้');
  owner('PATCH', `devices/${DEV}/ctrl`, { alert_offline: false });
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() - 4 * 60000 });
  S.api.tick();
  check(lineLog().length === 3, 'ปิด "แจ้งออฟไลน์" ในหน้าเว็บ → ไม่ส่ง');
  owner('PATCH', `devices/${DEV}/ctrl`, { alert_offline: true });
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now(), line: { on: true } });
  S.api.tick();

  console.log('[6] LINE Webhook: สมัคร / สถานะ / ยกเลิก');
  lineReset();
  webhook(S.api, [msg('สมัคร 1111', { type: 'user', userId: U1 })]);
  check(replies().at(-1)?.includes('รหัสไม่ถูกต้อง') && !owner('GET', `devices/${DEV}/ctrl/line_to`).json, 'รหัสผิด → ไม่เพิ่ม');
  webhook(S.api, [msg('สมัคร 4821', { type: 'user', userId: U1 })]);
  check(owner('GET', `devices/${DEV}/ctrl/line_to/${U1}`).json === 'ผู้ใช้ทดสอบ', 'รหัสถูก → เพิ่ม User ID พร้อมชื่อจากโปรไฟล์ LINE');
  check(replies().at(-1)?.includes('✅ ลงทะเบียนรับแจ้งเตือน AquaGuard แล้ว (ผู้ใช้ทดสอบ)'), 'ตอบกลับยืนยันการสมัคร');
  webhook(S.api, [msg('สมัคร 4821', { type: 'group', groupId: G1, userId: U2 })]);
  check(owner('GET', `devices/${DEV}/ctrl/line_to/${G1}`).json === 'กลุ่มฟาร์มทดสอบ', 'สมัครในกลุ่ม → เพิ่ม Group ID ชื่อกลุ่ม');
  webhook(S.api, [msg('สถานะ', { type: 'user', userId: U1 })]);
  check(/🟢 ออนไลน์/.test(replies().at(-1)) && /ความขุ่น: .* NTU/.test(replies().at(-1)) && /วาล์ว: ปิด/.test(replies().at(-1)), 'พิมพ์ "สถานะ" → ตอบค่าปัจจุบัน');
  { const f = JSON.stringify(lineLog().filter((m) => m.kind === 'reply').at(-1).flex || {});
    check(f.includes('สถานะ AquaGuard') && f.includes('"text":"NTU"') && f.includes('offsetStart') && f.includes('"text":"วาล์ว"'), 'ตอบ "สถานะ" เป็นการ์ด: ตัวเลข NTU + เกจมาตรฐาน + ช่องวาล์ว/โหมด'); }
  webhook(S.api, [msg('สถานะ', { type: 'user', userId: U2 })]);
  check(replies().at(-1)?.includes('ดูสถานะได้หลังสมัคร'), 'ยังไม่สมัคร → ไม่บอกสถานะ');
  const nRep = replies().length;
  webhook(S.api, [msg('คุยเล่นในกลุ่ม', { type: 'group', groupId: G1, userId: U2 })]);
  check(replies().length === nRep, 'ข้อความทั่วไปในกลุ่ม → ไม่ตอบ (ไม่รบกวน)');
  webhook(S.api, [msg('สวัสดี', { type: 'user', userId: U2 })]);
  check(replies().at(-1)?.includes('คำสั่งที่ใช้ได้'), 'แชต 1:1 ข้อความอื่น → บอกคำสั่ง');
  webhook(S.api, [{ type: 'follow', replyToken: 'rt-follow', source: { type: 'user', userId: U2 } }]);
  check(replies().at(-1)?.includes('สมัคร <รหัส>'), 'เพิ่มเพื่อน → ข้อความต้อนรับ');
  for (let i = 0; i < 5; i++) webhook(S.api, [msg('สมัคร 0000', { type: 'user', userId: U2 })]);
  webhook(S.api, [msg('สมัคร 4821', { type: 'user', userId: U2 })]);
  check(replies().at(-1)?.includes('ใส่รหัสผิดหลายครั้ง') && !owner('GET', `devices/${DEV}/ctrl/line_to/${U2}`).json, 'เดารหัสผิด 5 ครั้ง → ล็อก 1 ชั่วโมง');
  lineReset();
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() - 5 * 60000 });
  S.api.tick();
  ll = lineLog();
  check(ll.length === 2 && ll.every((m) => m.kind === 'push' && m.text.includes('ขาดการเชื่อมต่อ')) && ll.some((m) => m.to === U1) && ll.some((m) => m.to === G1), 'มีผู้รับที่สมัครแล้ว → แจ้งออฟไลน์ถึงผู้รับทั้ง 2 ราย');
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() });
  S.api.tick();
  webhook(S.api, [msg('ยกเลิก', { type: 'user', userId: U1 })]);
  check(owner('GET', `devices/${DEV}/ctrl/line_to/${U1}`).json === null && replies().at(-1)?.includes('ยกเลิกการรับแจ้งเตือนแล้ว'), 'พิมพ์ "ยกเลิก" → ลบออกจากผู้รับ');
  const out = webhook(S.api, [{ type: 'message', replyToken: 'x', source: { type: 'user', userId: U1 }, message: { type: 'sticker' } }]);
  check(out.content === '{"ok":true}', 'Webhook ตอบ 200 {"ok":true} เสมอ');
  check(/Hub ทำงานอยู่/.test(S.api.doGet().content), 'เปิด URL ด้วยเบราว์เซอร์ → แจ้งว่าทำงานอยู่');

  console.log('[6b] ผู้ดูแลใน LINE: ขอรับแจ้งเตือน / อนุมัติ / ปฏิเสธ / ลบ / เปลี่ยนรหัส');
  const U3 = 'U' + 'b'.repeat(32), U4 = 'U' + 'c'.repeat(32), U5 = 'U' + 'e'.repeat(32), U6 = 'U' + 'f'.repeat(32), G2 = 'C' + 'd'.repeat(32);
  const mg = (p) => owner('GET', `devices/${DEV}/line_mgmt${p ? '/' + p : ''}`).json;
  const to = (id) => owner('GET', `devices/${DEV}/ctrl/line_to/${id}`).json;
  lineReset();
  webhook(S.api, [msg('ขอรับแจ้งเตือน', { type: 'user', userId: U4 })]);
  check(replies().at(-1)?.includes('ยังไม่มีผู้ดูแลใน LINE') && !mg(), 'ยังไม่มีผู้ดูแล → แจ้งให้ใช้รหัสแทน ไม่สร้างคำขอ');
  webhook(S.api, [msg('ผู้ดูแล 1234', { type: 'user', userId: U3 })]);
  check(replies().at(-1)?.includes('รหัสผู้ดูแลไม่ถูกต้อง') && !mg('admins'), 'รหัสผู้ดูแลผิด → ไม่ตั้ง');
  webhook(S.api, [msg('ผู้ดูแล 7777', { type: 'group', groupId: G1, userId: U3 })]);
  check(!mg('admins'), 'พิมพ์รหัสผู้ดูแลในกลุ่ม → ไม่ตั้ง (ใช้ได้เฉพาะแชต 1:1)');
  webhook(S.api, [msg('ผู้ดูแล 7777', { type: 'user', userId: U3 })]);
  check(mg(`admins/${U3}`) === 'ผู้ใช้ทดสอบ' && replies().at(-1)?.includes('คำสั่งผู้ดูแล'), 'รหัสถูก → เป็นผู้ดูแลใน LINE + แสดงคำสั่ง');
  webhook(S.api, [msg('ขอรับแจ้งเตือน', { type: 'user', userId: U4 })]);
  let pushes = lineLog().filter((x) => x.kind === 'push');
  check(mg(`pending/${U4}`)?.name === 'ผู้ใช้ทดสอบ' && replies().at(-1)?.includes('ส่งคำขอถึงผู้ดูแลแล้ว'), 'ผู้ใช้ขอรับแจ้งเตือน → บันทึกคำขอ');
  check(pushes.length === 1 && pushes[0].to === U3 && pushes[0].text.includes('อนุมัติ 1'), 'แจ้งผู้ดูแลใน LINE ทันที พร้อมคำสั่ง "อนุมัติ 1"');
  webhook(S.api, [msg('ขอรับแจ้งเตือน', { type: 'user', userId: U4 })]);
  check(replies().at(-1)?.includes('ส่งคำขอไว้แล้ว') && lineLog().filter((x) => x.kind === 'push').length === 1, 'ขอซ้ำ → ไม่แจ้งผู้ดูแลซ้ำ');
  webhook(S.api, [msg('สมัคร', { type: 'group', groupId: G2, userId: U4 })]);
  check(mg(`pending/${G2}`)?.name === 'กลุ่มฟาร์มทดสอบ', '"สมัคร" (ไม่มีรหัส) ในกลุ่ม → ส่งคำขอของกลุ่ม');
  webhook(S.api, [msg('รายชื่อ', { type: 'group', groupId: G1, userId: U3 })]);
  check(!replies().at(-1)?.includes('ผู้รับแจ้งเตือน'), 'คำสั่งผู้ดูแลในกลุ่ม → ไม่ตอบรายชื่อ (กันข้อมูลรั่วในกลุ่ม)');
  webhook(S.api, [msg('รายชื่อ', { type: 'user', userId: U3 })]);
  let lst = replies().at(-1) || '';
  check(/ผู้รับแจ้งเตือน 1\/20/.test(lst) && lst.includes('1. กลุ่มฟาร์มทดสอบ (กลุ่ม)') && lst.includes('รออนุมัติ 2') && lst.includes('🔑 สมัครด้วยรหัส: เปิด'), '"รายชื่อ" → ผู้รับ + คำขอรออนุมัติ + สถานะรหัส');
  webhook(S.api, [msg('อนุมัติ 1', { type: 'user', userId: U3 })]);
  pushes = lineLog().filter((x) => x.kind === 'push');
  check(to(U4) === 'ผู้ใช้ทดสอบ' && !mg(`pending/${U4}`), 'อนุมัติ 1 → ย้ายเป็นผู้รับแจ้งเตือน');
  check(pushes.at(-1)?.to === U4 && pushes.at(-1).text.includes('ผู้ดูแลอนุมัติแล้ว'), 'แจ้งผู้ขอว่าได้รับอนุมัติ');
  webhook(S.api, [msg('ปฏิเสธ 1', { type: 'user', userId: U3 })]);
  check(!mg(`pending/${G2}`) && to(G2) === null && replies().at(-1)?.includes('ปฏิเสธคำขอของ กลุ่มฟาร์มทดสอบ'), 'ปฏิเสธ 1 → ลบคำขอ ไม่เพิ่มเป็นผู้รับ');
  webhook(S.api, [msg('ลบ 9', { type: 'user', userId: U3 })]);
  check(replies().at(-1)?.includes('ไม่พบลำดับที่ 9'), 'ลบเลขที่ไม่มี → แจ้ง ไม่ลบอะไร');
  webhook(S.api, [msg('รายชื่อ', { type: 'user', userId: U3 })]);
  const n4 = /(\d+)\. ผู้ใช้ทดสอบ/.exec(replies().at(-1) || '')?.[1];
  webhook(S.api, [msg('ลบ ' + n4, { type: 'user', userId: U3 })]);
  check(to(U4) === null && to(G1) === 'กลุ่มฟาร์มทดสอบ' && replies().at(-1)?.includes('นำ ผู้ใช้ทดสอบ ออก'), 'ลบ <เลข> → นำผู้รับรายนั้นออก รายอื่นอยู่ครบ');
  webhook(S.api, [msg('ลบ 1', { type: 'user', userId: U5 })]);
  check(to(G1) === 'กลุ่มฟาร์มทดสอบ' && replies().at(-1)?.includes('คำสั่งที่ใช้ได้'), 'คนที่ไม่ใช่ผู้ดูแลพิมพ์ "ลบ 1" → ไม่มีผล');
  webhook(S.api, [msg('รหัสสมัคร 12', { type: 'user', userId: U3 })]);
  check(replies().at(-1)?.includes('4–20 ตัว') && S.props.get('REGISTER_CODE') === '4821', 'รหัสสั้นเกิน → ไม่เปลี่ยน');
  webhook(S.api, [msg('รหัสสมัคร 9999', { type: 'user', userId: U3 })]);
  webhook(S.api, [msg('สมัคร 4821', { type: 'user', userId: U5 })]);
  check(to(U5) === null && replies().at(-1)?.includes('รหัสไม่ถูกต้อง'), 'เปลี่ยนรหัสสมัคร → รหัสเก่าใช้ไม่ได้');
  webhook(S.api, [msg('สมัคร 9999', { type: 'user', userId: U5 })]);
  check(to(U5) === 'ผู้ใช้ทดสอบ', 'รหัสใหม่ใช้ได้');
  webhook(S.api, [msg('ยกเลิก', { type: 'user', userId: U5 })]);
  webhook(S.api, [msg('รหัสสมัคร ปิด', { type: 'user', userId: U3 })]);
  webhook(S.api, [msg('สมัคร 9999', { type: 'user', userId: U6 })]);
  check(to(U6) === null && replies().at(-1)?.includes('ยังไม่เปิดการสมัครด้วยรหัส'), 'รหัสสมัคร ปิด → สมัครด้วยรหัสไม่ได้ (ยังขออนุมัติได้)');
  fullTick();
  check(owner('GET', `devices/${DEV}/hub`).json.register === false, 'หน้าเว็บเห็นว่าปิดการสมัครด้วยรหัส');
  webhook(S.api, [msg('สถานะ', { type: 'user', userId: U3 })]);
  check(/วาล์ว:/.test(replies().at(-1)), 'ผู้ดูแลดู "สถานะ" ได้แม้ไม่ได้รับแจ้งเตือน');
  check([401, 403].includes(asUser(stranger.idToken, 'PUT', `devices/${DEV}/line_mgmt/admins/${U5}`, 'x')), 'ผู้ใช้ทั่วไปตั้งผู้ดูแล LINE เองไม่ได้');
  check([401, 403].includes(asUser(hubAcc.idToken, 'PUT', `devices/${DEV}/line_mgmt/admins/not-an-id`, 'x')), 'ID ผิดรูปแบบ → กฎฐานข้อมูลปฏิเสธ');
  webhook(S.api, [msg('ออกจากผู้ดูแล', { type: 'user', userId: U3 })]);
  check(!mg('admins'), '"ออกจากผู้ดูแล" → ลบตัวเอง');
  S.props.set('REGISTER_CODE', '4821');

  console.log('[7] testLine() + ไม่ใส่ token / รหัสสมัคร');
  lineReset();
  check(S.api.testLine() === 1 && lineLog()[0].text.includes('ทดสอบจาก AquaGuard Hub'), 'testLine() ส่งถึงกลุ่มที่สมัครไว้');
  { const Txt = loadScript({ ...PROPS, LINE_FLEX: 'false' });
    lineReset(); Txt.api.testLine();
    check(lineLog()[0] && !lineLog()[0].flex && lineLog()[0].text.includes('ทดสอบจาก AquaGuard Hub'), 'LINE_FLEX = false → ส่งข้อความตัวอักษรแบบเดิม');
    const Btn = loadScript({ ...PROPS, DASHBOARD_URL: 'https://aquaguard-demo.netlify.app' });
    lineReset(); Btn.api.testLine();
    check(JSON.stringify(lineLog()[0].flex).includes('"uri":"https://aquaguard-demo.netlify.app"'), 'ตั้ง DASHBOARD_URL → การ์ดมีปุ่ม "เปิดแดชบอร์ด"'); }
  const NoLine = loadScript({ ...PROPS, LINE_CHANNEL_ACCESS_TOKEN: '', REGISTER_CODE: '' });
  lineReset();
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() - 5 * 60000 });
  NoLine.api.tick();
  check(lineLog().length === 0 && owner('GET', `devices/${DEV}/hub`).json.line === false, 'ไม่ใส่ LINE token → ไม่ส่ง LINE แต่ยังบันทึกชีต/สถานะ');
  owner('PATCH', `devices/${DEV}/status`, { ts: Date.now() });
  NoLine.api.tick();

  console.log('[8] ความปลอดภัย + ข้อผิดพลาด');
  const Bad = loadScript({ ...PROPS, HUB_PASSWORD: 'wrong' });
  let thrown = null; try { Bad.api.tick(); } catch (e) { thrown = e; }
  check(!thrown, 'รหัสผ่านสคริปต์ผิด → tick() ไม่ล้ม');
  check(Bad.g.__errors.some((e) => e.includes('ล็อกอิน Firebase ไม่สำเร็จ')), 'บันทึกสาเหตุ "ล็อกอิน Firebase ไม่สำเร็จ" ใน Executions log');
  const lone = signUp('apps-script2@aquaguard-hub.example.com', 'hub-pass-456');
  const NotAdmin = loadScript({ ...PROPS, HUB_EMAIL: 'apps-script2@aquaguard-hub.example.com', HUB_PASSWORD: 'hub-pass-456' });
  thrown = null; try { NotAdmin.api.fb_('GET', `devices/${DEV}/status`); } catch (e) { thrown = e; }
  check(thrown && /admins/.test(thrown.message), 'บัญชีสคริปต์ยังไม่อยู่ใน admins → แจ้งวิธีแก้');
  check([401, 403].includes(asUser(stranger.idToken, 'PUT', `devices/${DEV}/hub`, { ts: 1 })), 'ผู้ใช้ทั่วไปเขียน hub ไม่ได้');
  check([401, 403].includes(asUser(lone.idToken, 'PUT', `devices/${DEV}/ctrl/line_to/${U1}`, 'x')), 'บัญชีที่ไม่ใช่ผู้ดูแลเพิ่มผู้รับไม่ได้');
  check(S.api.fmtThai_(1765990800000) === '18/12/2568 00:00 น.', 'รูปแบบเวลาไทย พ.ศ.');

  console.log(`\n${checks - fails}/${checks} checks passed`);
  process.exit(fails ? 1 : 0);
})();
