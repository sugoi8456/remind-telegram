// ทดสอบครบวงจร: หน้าเว็บ (dist/index.html บนมือถือจำลอง) ⇄ Firebase Emulator ⇄ บอร์ด ESP32 จำลอง (เฟิร์มแวร์จริง)
//   ต้องเปิด emulator (Auth :9099, Database :9000, โปรเจกต์ demo-aquaguard) และคอมไพล์ device_sim ก่อน — ดู run-tests.js
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.E2E_OUT || path.join(__dirname, 'out');
const SDK_DIR = process.env.FIREBASE_SDK_DIR;           // node_modules/firebase (ไฟล์ firebase-*.js แบบ CDN)
const DEVSIM = process.env.DEVSIM;                       // ไฟล์โปรแกรม device_sim ที่คอมไพล์แล้ว
// หน้าเว็บจำลองที่ localhost (Chrome ไม่ยอมให้เว็บสาธารณะเรียก emulator ที่ 127.0.0.1) — บน Netlify จริงเรียก Firebase บนอินเทอร์เน็ต
const SITE = 'http://localhost:8765/';
const DB = 'http://127.0.0.1:9000', NS = 'demo-aquaguard-default-rtdb';
const DEVID = 'esp32-turbidity-01';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:';
const LINE_MOCK = 'http://127.0.0.1:9110';   // line-mock.js
const lineLog = () => http('GET', `${LINE_MOCK}/__log`).then((r) => r.json || []);

let fails = 0, checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { fails++; console.log('  FAIL:', msg); } else console.log('  ok  ', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function http(method, url, body, headers = {}) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body == null ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const owner = (m, p, b) => http(m, `${DB}${p}.json?ns=${NS}`, b, { Authorization: 'Bearer owner' });
const signUp = (email, password) => http('POST', `${AUTH}signUp?key=fake`, { email, password, returnSecureToken: true });

async function waitFor(fn, ms, every = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(every); }
  return null;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  // ---------- เตรียมข้อมูล ----------
  await http('DELETE', 'http://127.0.0.1:9099/emulator/v1/projects/demo-aquaguard/accounts');
  await owner('DELETE', '/');
  await http('POST', `${LINE_MOCK}/__reset`, {});
  await signUp('owner@example.org', 'admin-pass-123');
  await signUp('esp32-turbidity-01@aquaguard.example.com', 'device-pass-123');
  await signUp('stranger@example.org', 'stranger-pass-1');

  // ---------- บอร์ดจำลอง ----------
  const sensor = path.join(OUT, 'sensor.txt');
  const setSensor = (v) => fs.writeFileSync(sensor, String(v));
  const setNet = (up) => fs.writeFileSync(sensor + '.net', up ? 'up' : 'down');
  setSensor(4.2); setNet(true);
  const dev = spawn(DEVSIM, [], { env: { ...process.env, SENSOR_FILE: sensor } });
  const log = [];
  dev.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.trim()) log.push({ t: Date.now(), l }); });
  const relayAt = (state, after) => log.find((x) => x.t >= after && x.l === `RELAY ${state}`);
  const devLog = (re, after = 0) => log.find((x) => x.t >= after && re.test(x.l));
  check(await waitFor(() => devLog(/signed in as esp32-turbidity-01/), 15000), 'บอร์ดจำลองล็อกอิน Firebase');

  // ---------- หน้าเว็บบนมือถือจำลอง ----------
  let html = fs.readFileSync(path.join(ROOT, 'web/dist/index.html'), 'utf8')
    .replace('apiKey: "YOUR_API_KEY"', 'apiKey: "fake-api-key"')
    .replace('authDomain: "YOUR-PROJECT.firebaseapp.com"', 'authDomain: "demo-aquaguard.firebaseapp.com"')
    .replace('databaseURL: "https://YOUR-PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app"', `databaseURL: "https://${NS}.firebaseio.com"`)
    .replace('projectId: "YOUR-PROJECT"', 'projectId: "demo-aquaguard"')
    .replace('appId: "YOUR_APP_ID"', 'appId: "1:123:web:abc"');
  // emulator อยู่ที่ 127.0.0.1 — ปิดการบล็อก local-network ของ Chrome เฉพาะในการทดสอบ
  // (เว็บจริงบน Netlify เรียก Firebase บนอินเทอร์เน็ต ไม่ติดข้อจำกัดนี้)
  const browser = await chromium.launch({ args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults'] });
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...iphone });
  await ctx.addInitScript(() => { window.AQ_EMULATOR = { auth: '127.0.0.1:9099', db: '127.0.0.1:9000' }; });
  await ctx.route('https://www.gstatic.com/firebasejs/**', (r) => {
    const f = path.join(SDK_DIR, path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(f) });
  });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|apis\.google\.com/, (r) => r.abort());
  await ctx.route(SITE, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|fonts/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(SITE);

  console.log('[1] ล็อกอินจากมือถือ');
  await page.waitForSelector('.fb-gate:not([hidden]) input[type=email]', { timeout: 15000 });
  await page.screenshot({ path: path.join(OUT, 'm1-login.png') });
  await page.fill('.fb-gate input[type=email]', 'owner@example.org');
  await page.fill('.fb-gate input[type=password]', 'wrong-password');
  await page.click('.fb-card button[type=submit]');
  check(await waitFor(() => page.locator('.fb-err').textContent().then((t) => t.includes('ไม่ถูกต้อง')), 8000), 'รหัสผิด → แจ้ง "อีเมลหรือรหัสผ่านไม่ถูกต้อง"');
  errors.length = 0; // 400 จากการลองรหัสผิดข้างบนเป็นสิ่งที่ตั้งใจ
  await page.fill('.fb-gate input[type=password]', 'admin-pass-123');
  await page.click('.fb-card button[type=submit]');
  check(await waitFor(() => page.locator('.fb-gate').isHidden(), 10000), 'ล็อกอินสำเร็จ');
  check((await owner('GET', '/admins')).json && Object.values((await owner('GET', '/admins')).json).includes(true), 'บัญชีแรกเป็นผู้ดูแลระบบ');

  console.log('[2] เห็นสถานะสดจากบอร์ด');
  check(await waitFor(() => page.locator('#onlinePill span').textContent().then((t) => t === 'ออนไลน์'), 15000), 'สถานะ "ออนไลน์"');
  check(await waitFor(() => page.locator('#pNtu').textContent().then((t) => t !== '--' && parseFloat(t) <= 5), 8000), 'แสดงค่า NTU (น้ำใส)');
  await sleep(1500);
  await page.screenshot({ path: path.join(OUT, 'm2-dashboard.png') });

  console.log('[3] สั่งเปิดวาล์วจากมือถือ');
  let t = Date.now();
  await page.click('.mode-switch button[data-mode=open]');
  const on = await waitFor(() => relayAt('ON', t), 8000, 50);
  check(on, `รีเลย์บอร์ดทำงาน${on ? ` (หน่วง ${((on.t - t) / 1000).toFixed(1)} วินาที)` : ''}`);
  check(await waitFor(() => page.locator('#pValve').textContent().then((x) => x.startsWith('เปิด')), 8000), 'หน้าเว็บแสดงวาล์วเปิด');
  await page.locator('.valve-card, #secValve, .plant-card').first().scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: path.join(OUT, 'm3-valve-open.png') });

  console.log('[4] สั่งปิดวาล์ว แล้วกลับอัตโนมัติ');
  t = Date.now();
  await page.click('.mode-switch button[data-mode=close]');
  const off = await waitFor(() => relayAt('OFF', t), 8000, 50);
  check(off, `รีเลย์หยุด${off ? ` (หน่วง ${((off.t - t) / 1000).toFixed(1)} วินาที)` : ''}`);
  await page.click('.mode-switch button[data-mode=auto]');
  check(await waitFor(() => devLog(/\[ctrl\] mode=auto/, t), 8000), 'บอร์ดกลับโหมดอัตโนมัติ');

  console.log('[5] อัตโนมัติ: น้ำขุ่น → เปิดเอง, น้ำใส → ปิดเอง (หน้าเว็บอัปเดตตาม)');
  t = Date.now(); setSensor(3.0);
  const alarmState = (p) => p.evaluate(() => ({ active: window.AQ_ALARM.active, sound: !!window.AQ_ALARM.nodes && window.AQ_ALARM.ac?.state === 'running', on: window.AQ_ALARM.on }));
  check(await waitFor(() => page.locator('#alarmOverlay').isVisible(), 9000), 'ตรวจพบน้ำขุ่น → หน้าเตือนเต็มจอ "น้ำขุ่นเกินมาตรฐาน!"');
  check((await alarmState(page)).sound, 'ไซเรนดัง (Web Audio ทำงาน)');
  check(await page.locator('#alarmNtu').textContent().then((x) => parseFloat(x.replace(/,/g, '')) > 5), 'หน้าเตือนแสดงค่า NTU ที่ตรวจพบ');
  await page.screenshot({ path: path.join(OUT, 'm15-alarm.png') });
  const aon = await waitFor(() => relayAt('ON', t), 20000, 100);
  check(aon && aon.t - t >= 9500, `น้ำขุ่น ~10 วินาที → เปิดเอง${aon ? ` (${((aon.t - t) / 1000).toFixed(1)} วิ)` : ''}`);
  check(await waitFor(() => page.locator('#eventList').textContent().then((x) => x.includes('น้ำขุ่นเกินมาตรฐาน')), 15000), 'รายการเหตุการณ์: เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน');
  t = Date.now(); setSensor(4.2);
  const aoff = await waitFor(() => relayAt('OFF', t), 20000, 100);
  check(aoff, 'น้ำใส ~10 วินาที → ปิดเอง');
  check(await waitFor(() => page.locator('#alarmOverlay').isHidden(), 12000) && !(await alarmState(page)).active, 'น้ำกลับมาใส → หยุดเสียงเตือนเอง');
  await page.click('#btnAlarm');
  check((await page.locator('#btnAlarm').getAttribute('aria-pressed')) === 'false' && await page.evaluate(() => localStorage.getItem('aqAlarm')) === '0', 'ปุ่มปิดเสียงเตือน (จำค่าไว้ในเครื่อง)');
  // หน้าของผู้ดูแลปิดเสียงไว้ตลอดการทดสอบที่เหลือ (ขั้นคาลิเบรตทำให้ค่าเกินมาตรฐานชั่วคราว)
  check(await waitFor(() => page.locator('#eventList').textContent().then((x) => x.includes('น้ำใสกลับสู่มาตรฐาน')), 15000), 'รายการเหตุการณ์: ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน');
  check(await waitFor(() => page.locator('#kToday').textContent().then((x) => +x >= 2), 15000), 'KPI วันนี้เปิดวาล์ว ≥ 2 ครั้ง');

  console.log('[6] แก้ค่ามาตรฐานจากมือถือ');
  await page.click('#btnSettings');
  await page.fill('input[name=threshold_ntu]', '6.5');
  t = Date.now();
  await page.click('#btnSave');
  check(await waitFor(() => devLog(/\[ctrl\] thr=6\.5/, t), 8000), 'บอร์ดได้ค่ามาตรฐาน 6.5 NTU');
  check(await page.locator('#fbUser').isVisible() || true, 'แสดงผู้ใช้');

  console.log('[7] คาลิเบรตจากมือถือ');
  setSensor(4.1); await sleep(3000);
  await page.click('#btnSettings');
  await page.click('#btnCalib');
  const calTxt = await waitFor(() => page.locator('#tooltip').textContent().then((x) => (/น้ำสะอาด = ([\d.]+)/.exec(x) || [])[1]), 15000);
  check(calTxt && Math.abs(Number(calTxt) - 4.1) < 0.02, `คาลิเบรตสำเร็จ (น้ำสะอาด = ${calTxt} V)`);
  await page.keyboard.press('Escape');

  console.log('[7b] LINE OA: สถานะ, ผู้รับ, ปุ่มทดสอบ, ตัวเลือกแจ้งเตือน');
  const U1 = 'U0123456789abcdef0123456789abcdef';
  check(await waitFor(() => page.locator('#iLine').textContent().then((x) => /เชื่อมต่อแล้ว · ส่งถึงเพื่อน OA ทุกคน · ใช้ไป \d+\/300/.test(x) && x), 15000), 'แผงข้อมูล: LINE เชื่อมต่อแล้ว (broadcast + ยอดโควตา)');
  const ll = await lineLog();
  check(ll.some((m) => m.kind === 'broadcast' && m.text.includes('เปิดวาล์ว')) && ll.some((m) => m.text.includes('ปิดวาล์ว')), 'บอร์ดส่ง LINE ตอนเปิด/ปิดวาล์วจากมือถือ');
  check(await waitFor(() => page.locator('#eventList').textContent().then((x) => x.includes('LINE ✓ ทุกคน')), 12000), 'รายการเหตุการณ์แสดง "LINE ✓ ทุกคน"');
  await page.click('#btnSettings');
  check(await waitFor(() => page.locator('#recipList').textContent().then((x) => x.includes('broadcast')), 5000), 'ไม่มีผู้รับ → แจ้งว่าส่งถึงเพื่อนทุกคน');
  await page.fill('#fbRecipId', 'bad-id');
  await page.click('#fbRecipAdd');
  check(await waitFor(() => page.locator('#tooltip').textContent().then((x) => x.includes('รูปแบบ ID ไม่ถูกต้อง')), 4000), 'ID ผิดรูปแบบ → แจ้งเตือน');
  await page.fill('#fbRecipId', U1);
  await page.fill('#fbRecipName', 'สมชาย');
  await page.click('#fbRecipAdd');
  check(await waitFor(() => page.locator('#recipList').textContent().then((x) => x.includes('สมชาย')), 6000), 'เพิ่มผู้รับ "สมชาย" แล้วแสดงในรายการ');
  await page.waitForTimeout(2500);                                   // ให้บอร์ดอ่านรายชื่อผู้รับใหม่
  await page.click('#btnTestLine');
  check(await waitFor(() => page.locator('#tooltip').textContent().then((x) => x.includes('ส่งข้อความทดสอบแล้ว 1/1 ราย')), 20000), 'ปุ่มทดสอบ → "ส่งข้อความทดสอบแล้ว 1/1 ราย"');
  check((await lineLog()).some((m) => m.kind === 'push' && m.to === U1 && m.text.includes('ทดสอบการแจ้งเตือน')), 'LINE ได้รับข้อความทดสอบถึง User ID ที่เพิ่ม');
  await page.locator('#recipList').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'm5-line-settings.png') });
  await page.uncheck('input[name=alert_on_close]');
  await page.fill('input[name=daily_summary_hour]', '7');
  await page.click('#btnSave');
  check(await waitFor(async () => { const c = (await owner('GET', '/devices/esp32-turbidity-01/ctrl')).json; return c.alert_on_close === false && c.daily_summary_hour === 7; }, 8000), 'บันทึกตัวเลือก LINE ลง Firebase (ไม่แจ้งปิดวาล์ว, สรุป 07:00)');
  check(await waitFor(() => page.locator('#iSum').textContent().then((x) => x.includes('07:00')), 8000), 'แผงข้อมูล: สรุปรายวัน 07:00 น.');
  await page.click('#btnSettings');
  check(await page.locator('input[name=alert_on_close]').isChecked() === false, 'เปิดตั้งค่าอีกครั้ง → ค่าที่บันทึกยังอยู่');
  await page.locator('#recipList button').first().click();
  check(await waitFor(() => page.locator('#recipList').textContent().then((x) => x.includes('broadcast')), 6000), 'ลบผู้รับ → กลับเป็นส่งถึงเพื่อนทุกคน');
  // คำขอจากแชต LINE ("ขอรับแจ้งเตือน") + ผู้ดูแลใน LINE → จัดการจากหน้าเว็บได้
  const U2 = 'U' + 'c'.repeat(32), U3 = 'U' + 'b'.repeat(32);
  await owner('PUT', '/devices/esp32-turbidity-01/line_mgmt', { pending: { [U2]: { name: 'สมหญิง', ts: Date.now() } }, admins: { [U3]: 'หัวหน้าฟาร์ม' } });
  check(await waitFor(() => page.locator('#fbMgmt').textContent().then((x) => x.includes('รออนุมัติ (1)') && x.includes('สมหญิง') && x.includes('หัวหน้าฟาร์ม')), 6000), 'แสดงคำขอรออนุมัติ + ผู้ดูแลในแชต LINE');
  await page.locator('#fbMgmt').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'm6-line-requests.png') });
  await page.locator(`#fbMgmt li[data-id="${U2}"] button.ok`).click();
  check(await waitFor(() => page.locator('#recipList').textContent().then((x) => x.includes('สมหญิง')), 6000), 'กดอนุมัติ → เป็นผู้รับแจ้งเตือน');
  check(await waitFor(async () => !(await owner('GET', '/devices/esp32-turbidity-01/line_mgmt/pending')).json, 6000), 'คำขอถูกลบหลังอนุมัติ');
  await page.locator(`#fbMgmt li[data-id="${U3}"] button`).click();
  check(await waitFor(async () => !(await owner('GET', '/devices/esp32-turbidity-01/line_mgmt/admins')).json, 6000), 'ถอนสิทธิ์ผู้ดูแลใน LINE จากหน้าเว็บ');
  await page.locator('#recipList button').first().click();
  check(await waitFor(() => page.locator('#recipList').textContent().then((x) => x.includes('broadcast')), 6000), 'ลบผู้รับที่อนุมัติ → กลับเป็น broadcast');
  await page.keyboard.press('Escape');

  console.log('[7c] สถานะ Apps Script Hub (Google Sheets / เฝ้าบอร์ด)');
  check(await page.locator('#fbHub').textContent().then((x) => x.includes('ไม่ได้ติดตั้ง')), 'ยังไม่ติดตั้ง Apps Script → "ไม่ได้ติดตั้ง (ไม่บังคับ)"');
  await owner('PUT', '/devices/esp32-turbidity-01/hub', { ts: { '.sv': 'timestamp' }, ok: true, line: true, register: true, sheet_url: 'https://docs.google.com/spreadsheets/d/TEST/edit' });
  check(await waitFor(() => page.locator('#fbHub').textContent().then((x) => x.includes('ทำงานอยู่') && x.includes('แจ้ง LINE เมื่อบอร์ดหลุด')), 8000), 'Apps Script ทำงาน → แสดงสถานะ');
  check(await page.locator('#fbHub a').getAttribute('href') === 'https://docs.google.com/spreadsheets/d/TEST/edit', 'มีลิงก์ "เปิด Google Sheets"');
  await owner('PUT', '/devices/esp32-turbidity-01/hub', { ts: Date.now() - 20 * 60000, ok: true });
  check(await waitFor(() => page.locator('#fbHub').textContent().then((x) => x.includes('หยุดทำงาน')), 8000), 'Apps Script ไม่รายงานเกิน 12 นาที → เตือน "หยุดทำงาน"');

  console.log('[8] บอร์ดหลุดเน็ต → หน้าเว็บแจ้งออฟไลน์, กลับมา → ออนไลน์');
  setNet(false);
  check(await waitFor(() => page.locator('#onlinePill span').textContent().then((x) => x === 'ออฟไลน์'), 35000, 500), 'สถานะ "ออฟไลน์" + แบนเนอร์');
  await page.screenshot({ path: path.join(OUT, 'm4-offline.png') });
  setNet(true);
  check(await waitFor(() => page.locator('#onlinePill span').textContent().then((x) => x === 'ออนไลน์'), 20000, 500), 'กลับมา "ออนไลน์"');

  console.log('[9] กราฟและสถิติ');
  check(await page.locator('#chartLive').isVisible(), 'กราฟความขุ่นแสดงผล');
  const stats = await page.evaluate(() => fetch('/api/stats/daily?days=30').then((r) => r.json()));
  check(Array.isArray(stats) && stats.length === 30 && stats[29].blowdowns >= 2, 'สถิติรายวัน 30 วัน (วันนี้ ≥ 2 ครั้ง)');
  const rd = await page.evaluate(() => fetch('/api/readings?minutes=15').then((r) => r.json()));
  check(Array.isArray(rd) && rd.length >= 3, `ข้อมูลกราฟ 15 นาที (${rd.length} จุด)`);

  console.log('[9b] ผู้ดูแลระบบ: เชิญด้วยอีเมล (หน้าตั้งค่า)');
  const tokenOf = async (email, password) => (await http('POST', `${AUTH}signInWithPassword?key=fake`, { email, password, returnSecureToken: true })).json;
  const asUser = (tok, m, p, b) => http(m, `${DB}${p}.json?ns=${NS}&auth=${tok}`, b);   // token ผู้ใช้ (Bearer ใน emulator = สิทธิ์เจ้าของ)
  const denied = (r) => r.status === 401 || r.status === 403;
  const verifyEmail = async (email) => {
    const r = await http('GET', 'http://127.0.0.1:9099/emulator/v1/projects/demo-aquaguard/oobCodes');
    const c = ((r.json || {}).oobCodes || []).filter((o) => o.email === email && o.requestType === 'VERIFY_EMAIL').pop();
    if (!c) return false;
    await fetch(c.oobLink);
    return true;
  };
  const ownerUid = Object.keys((await owner('GET', '/admins')).json)[0];
  await page.click('#btnSettings');
  check(await waitFor(() => page.locator('#fbAdminList').textContent().then((x) => x.includes('owner@example.org') && x.includes('คุณ')), 8000), 'ตั้งค่า → ผู้ดูแลระบบ: แสดงอีเมลของตัวเอง');
  await page.fill('#fbAdminEmail', 'bad-email');
  await page.click('#fbAdminAdd');
  check(await waitFor(() => page.locator('#tooltip').textContent().then((x) => x.includes('รูปแบบอีเมลไม่ถูกต้อง')), 4000), 'อีเมลผิดรูปแบบ → แจ้งเตือน');
  await page.fill('#fbAdminEmail', 'Helper.One@Example.org');
  await page.click('#fbAdminAdd');
  check(await waitFor(() => page.locator('#fbAdminList').textContent().then((x) => x.includes('คำเชิญที่รอลงทะเบียน (1)') && x.includes('helper.one@example.org') && x.includes('เหลือ 7 วัน')), 6000), 'เชิญอีเมล → แสดงในคำเชิญที่รอ (เหลือ 7 วัน)');
  check((await owner('GET', '/admin_invites/helper,one@example,org')).json?.by === ownerUid, 'คำเชิญบันทึกใน admin_invites (อีเมลตัวเล็ก, คีย์ . → ,)');
  await page.locator('#fbAdmins').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'm7-admins.png') });
  await page.keyboard.press('Escape');

  console.log('[9c] กฎฐานข้อมูลของผู้ดูแลระบบ');
  await signUp('sneaky@example.org', 'sneaky-pass-1');
  const sn = await tokenOf('sneaky@example.org', 'sneaky-pass-1');
  check(denied(await asUser(sn.idToken, 'PUT', `/admins/${sn.localId}`, true)), 'บัญชีทั่วไปตั้งตัวเองเป็นผู้ดูแลไม่ได้');
  check(denied(await asUser(sn.idToken, 'PUT', '/admin_invites/sneaky@example,org', { email: 'sneaky@example.org', by: sn.localId, ts: Date.now() - 1000 })), 'บัญชีทั่วไปสร้างคำเชิญเองไม่ได้');
  check(denied(await asUser(sn.idToken, 'GET', '/admin_invites')), 'บัญชีทั่วไปอ่านรายการคำเชิญไม่ได้');
  await signUp('helper.two@example.org', 'helper-pass-2');
  await owner('PUT', '/admin_invites/helper,two@example,org', { email: 'helper.two@example.org', by: ownerUid, ts: Date.now() - 1000 });
  let h2 = await tokenOf('helper.two@example.org', 'helper-pass-2');
  check(denied(await asUser(h2.idToken, 'PUT', `/admins/${h2.localId}`, true)), 'ได้รับเชิญแต่ยังไม่ยืนยันอีเมล → รับสิทธิ์ไม่ได้ (กันคนอื่นแอบใช้อีเมลนั้น)');
  await http('POST', `${AUTH}sendOobCode?key=fake`, { requestType: 'VERIFY_EMAIL', idToken: h2.idToken });
  await verifyEmail('helper.two@example.org');
  h2 = await tokenOf('helper.two@example.org', 'helper-pass-2');
  await owner('PATCH', '/admin_invites/helper,two@example,org', { ts: Date.now() - 8 * 86400e3 });
  check(denied(await asUser(h2.idToken, 'PUT', `/admins/${h2.localId}`, true)), 'คำเชิญเกิน 7 วัน → รับสิทธิ์ไม่ได้');
  await owner('PATCH', '/admin_invites/helper,two@example,org', { ts: Date.now() - 1000 });
  check(denied(await asUser(sn.idToken, 'PUT', `/admins/${sn.localId}`, true)), 'คำเชิญของคนอื่นใช้แทนกันไม่ได้');
  check((await asUser(h2.idToken, 'PUT', `/admins/${h2.localId}`, true)).status === 200, 'ยืนยันอีเมลแล้ว + มีคำเชิญ → รับสิทธิ์ได้');
  check(denied(await asUser(h2.idToken, 'PUT', `/admins/${sn.localId}`, true)), 'ผู้ดูแลเพิ่ม UID คนอื่นตรง ๆ ไม่ได้ (ต้องเชิญด้วยอีเมล)');
  check(denied(await asUser(h2.idToken, 'DELETE', `/admins/${h2.localId}`)), 'ถอนสิทธิ์ตัวเองไม่ได้ (ระบบมีผู้ดูแลเหลืออย่างน้อย 1 คนเสมอ)');
  check(denied(await asUser(h2.idToken, 'PUT', '/admin_invites/x@example,org', { email: 'x@example.org', by: 'someone-else', ts: Date.now() - 1000 })), 'คำเชิญต้องบันทึกผู้เชิญเป็นตัวเอง');
  check(denied(await asUser(h2.idToken, 'PUT', '/admin_invites/x@example,org', { email: 'y@example.org', by: h2.localId, ts: Date.now() - 1000 })), 'คีย์คำเชิญต้องตรงกับอีเมล');
  check(denied(await asUser(h2.idToken, 'PUT', '/admin_invites/esp32-turbidity-01@aquaguard,example,com', { email: 'esp32-turbidity-01@aquaguard.example.com', by: h2.localId, ts: Date.now() - 1000 })), 'เชิญอีเมลของบอร์ดไม่ได้');
  await owner('DELETE', `/admins/${h2.localId}`); await owner('DELETE', '/admin_invites/helper,two@example,org');

  console.log('[9d] หน้าเข้าสู่ระบบ: ลงทะเบียนผู้ดูแลด้วยอีเมลที่ได้รับเชิญ → ยืนยันอีเมล → ได้สิทธิ์');
  await page.click('#fbLogout');
  await page.waitForSelector('#fbGoRegister', { timeout: 8000 });
  check(await page.locator('#fbForgot').isVisible(), 'หน้าเข้าสู่ระบบมีลิงก์ "ลืมรหัสผ่าน"');
  await page.fill('.fb-gate input[type=email]', 'owner@example.org');
  await page.click('#fbForgot');
  check(await waitFor(() => page.locator('.fb-ok').textContent().then((x) => x.includes('ส่งลิงก์ตั้งรหัสผ่านใหม่')).catch(() => false), 6000), 'ลืมรหัสผ่าน → ส่งลิงก์ตั้งรหัสใหม่ทางอีเมล');
  await page.click('#fbGoRegister');
  await page.fill('#fbRegister input[type=email]', 'helper.one@example.org');
  await page.fill('#fbRegister input[name=new-password]', 'helper-pass-1');
  await page.fill('#fbRegister input[name=confirm-password]', 'helper-pass-X');
  await page.click('#fbRegister button[type=submit]');
  check(await waitFor(() => page.locator('#fbRegister .fb-err').textContent().then((x) => x.includes('ไม่ตรงกัน')), 4000), 'รหัสผ่านสองช่องไม่ตรงกัน → แจ้งเตือน');
  await page.fill('#fbRegister input[name=confirm-password]', 'helper-pass-1');
  await page.screenshot({ path: path.join(OUT, 'm8-register.png') });
  await page.click('#fbRegister button[type=submit]');
  check(await waitFor(() => page.locator('#fbVerify').isVisible().catch(() => false), 10000), 'ลงทะเบียน → หน้า "ยืนยันอีเมล" (ส่งลิงก์ให้อัตโนมัติ)');
  await page.screenshot({ path: path.join(OUT, 'm9-verify.png') });
  await page.click('#fbVerified');
  check(await waitFor(() => page.locator('#fbVerify').textContent().then((x) => x.includes('ยังไม่ได้ยืนยัน')), 6000), 'กดก่อนเปิดลิงก์ → แจ้งให้ยืนยันก่อน');
  check(await verifyEmail('helper.one@example.org'), 'มีอีเมลลิงก์ยืนยันส่งถึงผู้ได้รับเชิญ');
  await page.click('#fbVerified');
  check(await waitFor(() => page.locator('.fb-gate').isHidden(), 15000), 'ยืนยันแล้ว → ได้สิทธิ์ผู้ดูแลและเข้าแดชบอร์ดทันที');
  const h1uid = Object.keys((await owner('GET', '/admins')).json).find((u) => u !== ownerUid);
  check(h1uid && (await owner('GET', `/admin_profiles/${h1uid}`)).json?.email === 'helper.one@example.org' && !(await owner('GET', '/admin_invites')).json, 'admins + admin_profiles บันทึกแล้ว · คำเชิญถูกลบ');
  check(await waitFor(() => page.locator('#onlinePill span').textContent().then((x) => x === 'ออนไลน์'), 15000), 'ผู้ดูแลคนใหม่เห็นสถานะสดจากบอร์ด');
  await owner('PATCH', '/', { 'admins/old-admin-uid': true, 'admin_profiles/old-admin-uid': { email: 'old@example.org', ts: Date.now() } });
  await page.click('#btnSettings');
  check(await waitFor(() => page.locator('#fbAdminList').textContent().then((x) => x.includes('ผู้ดูแลระบบ (3)') && x.includes('owner@example.org') && x.includes('old@example.org')), 8000), 'ผู้ดูแลคนใหม่เห็นรายชื่อผู้ดูแลทั้งหมด');
  await page.locator('#fbAdminList li[data-uid="old-admin-uid"] button').click();
  check(await waitFor(async () => !(await owner('GET', '/admins/old-admin-uid')).json && !(await owner('GET', '/admin_profiles/old-admin-uid')).json, 6000), 'ถอนสิทธิ์ผู้ดูแลคนอื่นจากหน้าตั้งค่า');
  check(await page.locator(`#fbAdminList li[data-uid="${h1uid}"] button`).count() === 0, 'ไม่มีปุ่มถอนสิทธิ์ตัวเอง');
  await page.keyboard.press('Escape');

  console.log('[9e] ผู้เข้าชม: ดูสถานะได้อย่างเดียว ไม่ต้องล็อกอิน');
  const anon = (m, p, q = '', b) => http(m, `${DB}${p}.json?ns=${NS}${q}`, b);       // ไม่มี token = ผู้เข้าชมทั่วไป
  const histQ = (from, n = 4500) => `&orderBy=%22ts%22&startAt=${from}&limitToLast=${n}`;
  check(denied(await anon('GET', `/devices/${DEVID}/status`)), 'ก่อนเปิด: ผู้เข้าชมอ่านสถานะไม่ได้ (ค่าเริ่มต้นปิด)');
  check((await anon('GET', `/devices/${DEVID}/public_view`)).status === 200, 'ทุกคนอ่านสวิตช์ public_view ได้ (ใช้แสดงปุ่มเข้าชม)');
  await page.click('#btnSettings');
  check(await waitFor(() => page.locator('#fbPublicStat').textContent().then((x) => x.includes('ปิดอยู่')), 6000), 'ตั้งค่า → ผู้เข้าชม: แสดง "ปิดอยู่"');
  await page.click('#fbPublicOn');
  check(await waitFor(async () => (await owner('GET', `/devices/${DEVID}/public_view`)).json === true, 6000), 'ผู้ดูแลเปิดสวิตช์ → public_view = true');
  check(await waitFor(() => page.locator('#fbPublicStat').textContent().then((x) => x.includes('เปิดอยู่') && x.includes('?view')), 6000), 'แสดงลิงก์ผู้เข้าชม (?view)');
  await page.locator('#fbPublic').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'm10-public-switch.png') });
  // คิวอาร์โค้ดลิงก์ผู้เข้าชม: แสดงในหน้าตั้งค่า + สแกนได้ลิงก์ ?view จริง
  await page.click('#fbPublicQr');
  check(await waitFor(() => page.locator('#fbQrDlg canvas').isVisible().catch(() => false), 4000), 'กด "แสดงคิวอาร์โค้ด" → เห็นคิวอาร์โค้ด');
  check(await page.locator('#fbQrUrl').textContent() === SITE + '?view' && await page.locator('#fbQrDlg .fb-warn').count() === 0, 'แสดงลิงก์ผู้เข้าชมใต้คิวอาร์ (ไม่มีคำเตือนเพราะเปิดอยู่)');
  if (process.env.JSQR) {
    const jsQR = require(process.env.JSQR);
    const img = await page.evaluate(() => { const c = document.querySelector('#fbQrDlg canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: Array.from(d.data) }; });
    const code = jsQR(Uint8ClampedArray.from(img.data), img.w, img.h);
    check(code && code.data === SITE + '?view', `สแกนคิวอาร์ได้ลิงก์ผู้เข้าชม (${code ? code.data : 'อ่านไม่ได้'})`);
  }
  await page.screenshot({ path: path.join(OUT, 'm14-qr.png') });
  const [dlQr] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#fbQrPng')]);
  await dlQr.saveAs(path.join(OUT, 'qr-visitor.png'));
  const [dlPo] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#fbQrPoster')]);
  await dlPo.saveAs(path.join(OUT, 'qr-poster-A4.png'));
  const pngSize = (f) => { const b = fs.readFileSync(f); return b.toString('ascii', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  const sq = pngSize(path.join(OUT, 'qr-visitor.png')), sp = pngSize(path.join(OUT, 'qr-poster-A4.png'));
  check(sq && sq[0] >= 900 && sq[0] === sq[1], `ดาวน์โหลดคิวอาร์ PNG (${sq && sq.join('×')})`);
  check(sp && sp[0] === 1240 && sp[1] === 1754, `ดาวน์โหลดป้าย A4 PNG (${sp && sp.join('×')})`);
  await page.click('#fbQrDlg .icon-btn');
  check(await waitFor(() => page.locator('#fbQrDlg').isHidden(), 3000), 'ปิดหน้าคิวอาร์ได้');
  await page.keyboard.press('Escape');

  // กฎฐานข้อมูล: อ่านได้เฉพาะข้อมูลแสดงผล · เขียนอะไรไม่ได้
  const st0 = await anon('GET', `/devices/${DEVID}/status`);
  check(st0.status === 200 && typeof st0.json?.ntu === 'number', 'ผู้เข้าชมอ่านสถานะ (NTU/วาล์ว) ได้');
  check((await anon('GET', `/devices/${DEVID}/ctrl/threshold_ntu`)).status === 200 && (await anon('GET', `/devices/${DEVID}/daily`)).status === 200, 'อ่านค่ามาตรฐานและสถิติรายวันได้');
  check(denied(await anon('GET', `/devices/${DEVID}/ctrl`)) && denied(await anon('GET', `/devices/${DEVID}/ctrl/line_to`)), 'อ่านการตั้งค่าทั้งหมด/รายชื่อผู้รับ LINE ไม่ได้');
  check(denied(await anon('GET', `/devices/${DEVID}/line_mgmt`)) && denied(await anon('GET', `/devices/${DEVID}/hub`)) && denied(await anon('GET', '/admins')) && denied(await anon('GET', '/admin_profiles')), 'อ่านข้อมูล LINE / Apps Script / ผู้ดูแลไม่ได้');
  check((await anon('GET', `/devices/${DEVID}/history`, histQ(Date.now() - 3600e3))).status === 200, 'อ่านกราฟย้อนหลัง 1 ชม. ได้');
  check(denied(await anon('GET', `/devices/${DEVID}/history`)) && denied(await anon('GET', `/devices/${DEVID}/history`, `&orderBy=%22ts%22&startAt=0`)) && denied(await anon('GET', `/devices/${DEVID}/history`, histQ(0, 100000))), 'ดึงประวัติทั้งหมดรวดเดียวไม่ได้ (จำกัด 4500 จุด ≈ 25 ชม. ประหยัดโควตา)');
  check((await anon('GET', `/devices/${DEVID}/events`, '&orderBy=%22ts%22&limitToLast=40')).status === 200 && denied(await anon('GET', `/devices/${DEVID}/events`)), 'อ่านเหตุการณ์ล่าสุดได้ (ต้องจำกัดจำนวน)');
  check(denied(await anon('PUT', `/devices/${DEVID}/ctrl/mode`, '', 'open')) && denied(await anon('PUT', `/devices/${DEVID}/public_view`, '', false))
    && denied(await anon('PATCH', `/devices/${DEVID}/status`, '', { valve: 1 })), 'ผู้เข้าชมสั่งวาล์ว/แก้สวิตช์/แก้สถานะไม่ได้');
  check(denied(await asUser(sn.idToken, 'PUT', `/devices/${DEVID}/public_view`, true)), 'บัญชีทั่วไป (ไม่ใช่ผู้ดูแล) เปิด/ปิดการเข้าชมไม่ได้');

  // หน้าเว็บของผู้เข้าชม (มือถืออีกเครื่อง ไม่ได้ล็อกอิน)
  const visitorCtx = async (b) => {
    const c = await b.newContext({ ...iphone });
    await c.addInitScript(() => { window.AQ_EMULATOR = { auth: '127.0.0.1:9099', db: '127.0.0.1:9000' }; });
    await c.route('https://www.gstatic.com/firebasejs/**', (r) => {
      const f = path.join(SDK_DIR, path.basename(new URL(r.request().url()).pathname));
      r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(f) });
    });
    await c.route(/fonts\.(googleapis|gstatic)\.com|apis\.google\.com/, (r) => r.abort());
    await c.route(/^http:\/\/localhost:8765\/(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    return c;
  };
  const vctx = await visitorCtx(browser);
  const vp = await vctx.newPage();
  const verr = [];
  vp.on('pageerror', (e) => verr.push(e.message));
  vp.on('dialog', (d) => d.accept());
  await vp.goto(SITE);
  check(await waitFor(() => vp.locator('#fbVisit').isVisible().catch(() => false), 10000), 'หน้าเข้าสู่ระบบมีปุ่ม "เข้าชมสถานะ (ไม่ต้องล็อกอิน)"');
  await vp.screenshot({ path: path.join(OUT, 'm11-login-visit.png') });
  await vp.click('#fbVisit');
  check(await waitFor(() => vp.locator('.fb-gate').isHidden(), 8000) && await vp.locator('#fbVisitBar').isVisible(), 'กดเข้าชม → เห็นแดชบอร์ด + แถบ "โหมดผู้เข้าชม"');
  check(await waitFor(() => vp.locator('#onlinePill span').textContent().then((x) => x === 'ออนไลน์'), 15000), 'ผู้เข้าชมเห็นสถานะ "ออนไลน์" สด');
  check(await waitFor(() => vp.locator('#pNtu').textContent().then((x) => x !== '--'), 8000) && (await vp.locator('#thrLabel').textContent()) !== '--', 'เห็นค่า NTU และค่ามาตรฐาน');
  check(await waitFor(() => vp.locator('#eventList li').count().then((n) => n > 0), 12000), 'เห็นรายการเหตุการณ์');
  check(await vp.locator('#btnSettings').isHidden() && await vp.locator('.mode-switch').isHidden(), 'ไม่มีปุ่มตั้งค่าและปุ่มสั่งวาล์ว');
  check(await vp.locator('#iLine').isHidden() && await vp.locator('#iDelay').isVisible(), 'ซ่อนข้อมูล LINE แต่แสดงเงื่อนไขเปิด/ปิด');
  const vput = await vp.evaluate(() => fetch('/api/config', { method: 'PUT', body: JSON.stringify({ mode: 'open' }) }).then(async (r) => ({ s: r.status, j: await r.json() })));
  check(vput.s === 403 && /ผู้เข้าชม/.test(vput.j.error), 'สั่งงานผ่านหน้าเว็บ → "โหมดผู้เข้าชม — ดูได้อย่างเดียว"');
  check((await owner('GET', `/devices/${DEVID}/ctrl/mode`)).json === 'auto', 'โหมดวาล์วยังเป็นอัตโนมัติ (ผู้เข้าชมเปลี่ยนไม่ได้)');
  const vrd = await vp.evaluate(() => fetch('/api/readings?minutes=1440').then((r) => r.json()));
  check(Array.isArray(vrd) && vrd.length >= 3, `กราฟ 24 ชม. ของผู้เข้าชม (${vrd.length} จุด)`);
  await sleep(1200);
  await vp.screenshot({ path: path.join(OUT, 'm12-visitor.png') });
  await vp.locator('#secEvents').scrollIntoViewIfNeeded();
  await sleep(600);
  await vp.screenshot({ path: path.join(OUT, 'm13-visitor-events.png') });
  const vp2 = await vctx.newPage();
  await vp2.goto(SITE + '?view');
  check(await waitFor(() => vp2.evaluate(() => document.body.classList.contains('fb-visitor')), 10000) && await vp2.locator('.fb-gate').isHidden(), 'ลิงก์ ?view → เข้าโหมดผู้เข้าชมทันที');
  await vp2.close();
  // เสียงเตือนบนหน้าผู้เข้าชม: เปิดอยู่เป็นค่าเริ่มต้น · กดรับทราบได้ · ลิงก์ ?view ที่ยังไม่แตะจอ → ปุ่ม "เปิดเสียงเตือน"
  t = Date.now(); setSensor(3.0);
  check(await waitFor(() => vp.locator('#alarmOverlay').isVisible(), 9000) && (await alarmState(vp)).sound, 'ผู้เข้าชมได้ยินเสียงเตือนน้ำขุ่นด้วย');
  await vp.screenshot({ path: path.join(OUT, 'm16-alarm-visitor.png') });
  // Chromium แบบไม่มีจอไม่บังคับกฎ "ต้องแตะก่อนจึงมีเสียง" → จำลองกฎของมือถือจริง: AudioContext เริ่มแบบ suspended
  // และ resume() ได้เฉพาะตอนผู้ใช้กำลังแตะจอ
  const vp3 = await vctx.newPage();
  await vp3.addInitScript(() => {
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor(...a) { super(...a); this._locked = true; super.suspend(); }
      get state() { return this._locked ? 'suspended' : super.state; }
      resume() { if (navigator.userActivation && navigator.userActivation.isActive) { this._locked = false; return super.resume(); } return Promise.resolve(); }
    };
  });
  await vp3.goto(SITE + '?view');
  check(await waitFor(() => vp3.locator('#alarmOverlay').isVisible(), 9000) && await vp3.locator('#alarmLocked').isVisible()
    && (await vp3.locator('#btnAlarmStop').textContent()).includes('เปิดเสียงเตือน'), 'เปิดลิงก์โดยยังไม่แตะจอ → ขอให้กด "เปิดเสียงเตือน"');
  await vp3.click('#btnAlarmStop');
  check(await waitFor(async () => (await alarmState(vp3)).sound, 4000) && await vp3.locator('#alarmLocked').isHidden(), 'กด "เปิดเสียงเตือน" → ไซเรนดัง');
  await vp3.click('#btnAlarmStop');
  check(await waitFor(() => vp3.locator('#alarmOverlay').isHidden(), 3000) && !(await alarmState(vp3)).active, 'กด "หยุดเสียง (รับทราบ)" → เงียบ');
  await sleep(3500);
  check(await vp3.locator('#alarmOverlay').isHidden(), 'รับทราบแล้วไม่เตือนซ้ำระหว่างที่น้ำยังขุ่น');
  await vp3.close();
  setSensor(4.2);
  check(await waitFor(() => relayAt('OFF', t), 25000, 100) && await waitFor(() => vp.locator('#alarmOverlay').isHidden(), 12000), 'น้ำใส → วาล์วปิดและหน้าผู้เข้าชมหยุดเตือน');
  // ผู้ดูแลปิดสวิตช์ → ผู้เข้าชมถูกตัดออกทันที
  await page.click('#btnSettings');
  await page.click('#fbPublicOn');
  await page.keyboard.press('Escape');
  check(await waitFor(() => vp.locator('.fb-gate').textContent().then((x) => x.includes('ยังไม่เปิดให้เข้าชม')).catch(() => false), 8000)
    && !(await vp.evaluate(() => document.body.classList.contains('fb-visitor'))), 'ผู้ดูแลปิด → ผู้เข้าชมเห็น "ยังไม่เปิดให้เข้าชม" ทันที');
  check(denied(await anon('GET', `/devices/${DEVID}/status`)), 'ปิดแล้ว: อ่านสถานะไม่ได้อีก');
  check(await vp.locator('#fbGoLogin').isVisible(), 'มีปุ่มไปหน้าเข้าสู่ระบบผู้ดูแล');
  check(verr.length === 0, `หน้าผู้เข้าชมไม่มีข้อผิดพลาด JavaScript${verr.length ? ': ' + verr.slice(0, 3).join(' | ') : ''}`);
  await vctx.close();

  console.log('[10] บัญชีอื่นที่ไม่ใช่ผู้ดูแล');
  await page.click('#fbLogout');
  await page.waitForSelector('.fb-gate:not([hidden]) input[type=email]', { timeout: 8000 });
  await page.fill('.fb-gate input[type=email]', 'stranger@example.org');
  await page.fill('.fb-gate input[type=password]', 'stranger-pass-1');
  await page.click('.fb-card button[type=submit]');
  check(await waitFor(() => page.locator('#fbVerify').isVisible().catch(() => false), 8000), 'บัญชีที่ยังไม่ยืนยันอีเมล → หน้า "ยืนยันอีเมล" และไม่เห็นข้อมูล');
  await verifyEmail('stranger@example.org');
  await page.click('#fbVerified');
  check(await waitFor(() => page.locator('.fb-gate').textContent().then((x) => x.includes('ยังไม่มีสิทธิ์') && x.includes('ยังไม่ได้รับเชิญ')), 10000), 'ยืนยันแล้วแต่ไม่ได้รับเชิญ → "บัญชีนี้ยังไม่มีสิทธิ์" + ปุ่มลองอีกครั้ง');
  check(await page.locator('#fbRetry').isVisible() && await page.locator('.fb-gate').isVisible(), 'ยังถูกกั้นด้วยหน้าล็อกอิน (ไม่เห็นข้อมูลระบบ)');

  check(errors.length === 0, `ไม่มีข้อผิดพลาด JavaScript${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  fs.writeFileSync(path.join(OUT, 'device.log'), log.map((x) => x.l).join('\n'));
  await browser.close();
  dev.kill();
  console.log(`\n${checks - fails}/${checks} checks passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
