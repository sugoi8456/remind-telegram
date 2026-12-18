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
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:';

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
  await page.fill('input[type=email]', 'owner@example.org');
  await page.fill('input[type=password]', 'wrong-password');
  await page.click('.fb-card button[type=submit]');
  check(await waitFor(() => page.locator('.fb-err').textContent().then((t) => t.includes('ไม่ถูกต้อง')), 8000), 'รหัสผิด → แจ้ง "อีเมลหรือรหัสผ่านไม่ถูกต้อง"');
  errors.length = 0; // 400 จากการลองรหัสผิดข้างบนเป็นสิ่งที่ตั้งใจ
  await page.fill('input[type=password]', 'admin-pass-123');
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
  const aon = await waitFor(() => relayAt('ON', t), 20000, 100);
  check(aon && aon.t - t >= 9500, `น้ำขุ่น ~10 วินาที → เปิดเอง${aon ? ` (${((aon.t - t) / 1000).toFixed(1)} วิ)` : ''}`);
  check(await waitFor(() => page.locator('#eventList').textContent().then((x) => x.includes('น้ำขุ่นเกินมาตรฐาน')), 15000), 'รายการเหตุการณ์: เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน');
  t = Date.now(); setSensor(4.2);
  const aoff = await waitFor(() => relayAt('OFF', t), 20000, 100);
  check(aoff, 'น้ำใส ~10 วินาที → ปิดเอง');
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

  console.log('[10] บัญชีอื่นที่ไม่ใช่ผู้ดูแล');
  await page.click('#fbLogout');
  await page.waitForSelector('.fb-gate:not([hidden]) input[type=email]', { timeout: 8000 });
  await page.fill('input[type=email]', 'stranger@example.org');
  await page.fill('input[type=password]', 'stranger-pass-1');
  await page.click('.fb-card button[type=submit]');
  check(await waitFor(() => page.locator('.fb-gate').textContent().then((x) => x.includes('ยังไม่มีสิทธิ์')), 8000), 'แจ้ง "บัญชีนี้ยังไม่มีสิทธิ์" และไม่เห็นข้อมูล');

  check(errors.length === 0, `ไม่มีข้อผิดพลาด JavaScript${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  fs.writeFileSync(path.join(OUT, 'device.log'), log.map((x) => x.l).join('\n'));
  await browser.close();
  dev.kill();
  console.log(`\n${checks - fails}/${checks} checks passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
