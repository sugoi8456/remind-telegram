/**
 * =====================================================================
 *  AquaGuard Hub — Google Apps Script ทำงานคู่กับ Firebase (ไม่บังคับ)
 *  ติดตั้ง: Google Sheets ใหม่ → ส่วนขยาย → Apps Script → วางไฟล์นี้ → แก้ CONFIG → เรียก setup() 1 ครั้ง
 *  คู่มือ: FIREBASE-GUIDE.md ขั้นที่ 10
 * =====================================================================
 *  ทำอะไร (ตัวตั้งเวลาเรียก tick() ทุก 1 นาที)
 *   1) ทุก 1 นาที: เฝ้าบอร์ด — ไม่ส่งสถานะเกิน OFFLINE_ALERT_MIN นาที → แจ้ง LINE "ขาดการเชื่อมต่อ"
 *      (บอร์ดแจ้งเองไม่ได้ เพราะตอนหลุดบอร์ดก็ออกเน็ตไม่ได้) · ใช้คำขอเดียว ประหยัดโควตา Apps Script
 *   2) ทุก 5 นาที: บันทึกลง Google Sheets (เหตุการณ์ · สรุปรายวัน · ค่าความขุ่นเฉลี่ยรายชั่วโมง)
 *      และรายงานสถานะของตัวเองขึ้น Firebase (devices/<id>/hub) ให้หน้าเว็บแสดง
 *  และเป็น Webhook ของ LINE OA (Deploy เป็น Web app)
 *   - ผู้ใช้พิมพ์ "สมัคร <รหัส>" → เพิ่มเป็นผู้รับแจ้งเตือน (บันทึกใน ctrl/line_to ของ Firebase)
 *   - "ยกเลิก" → เลิกรับ · "สถานะ" → ตอบค่าปัจจุบัน
 *  การควบคุมวาล์วไม่ผ่านสคริปต์นี้ — Apps Script หยุดทำงาน วาล์ว/เว็บ/แจ้งเตือนจากบอร์ดยังทำงานปกติ
 * =====================================================================
 */
const CONFIG = {
  // Firebase: ค่าเดียวกับใน secrets.h ของบอร์ด
  FIREBASE_API_KEY: 'YOUR_FIREBASE_WEB_API_KEY',
  FIREBASE_DB_URL: 'https://YOUR-PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app',
  DEVICE_ID: 'esp32-turbidity-01',
  // บัญชีของสคริปต์ใน Firebase Authentication (สร้างเอง แล้วเพิ่ม UID ใน admins — ดูคู่มือ)
  HUB_EMAIL: 'apps-script@aquaguard-hub.example.com',
  HUB_PASSWORD: 'YOUR_HUB_PASSWORD',
  // LINE OA: Channel access token ตัวเดียวกับที่ใส่ในบอร์ด (ว่าง = ไม่ส่ง LINE จากสคริปต์)
  LINE_CHANNEL_ACCESS_TOKEN: '',
  // รหัสสมัครรับแจ้งเตือนผ่านแชต LINE เช่น '4821' (ว่าง = ปิดการสมัครผ่าน LINE)
  REGISTER_CODE: '',
  // ไม่ส่งสถานะเกินกี่นาทีจึงแจ้ง "ขาดการเชื่อมต่อ"
  OFFLINE_ALERT_MIN: 3,
  // ---- ปกติไม่ต้องแก้ (ใช้ตอนทดสอบ) ----
  AUTH_URL: 'https://identitytoolkit.googleapis.com',
  LINE_API_URL: 'https://api.line.me',
  DB_QUERY_EXTRA: '',
};

// ค่าใน Script Properties (Project Settings → Script properties) ใช้แทน CONFIG ได้ — ไม่ต้องเก็บรหัสไว้ในโค้ด
function cfg_(k) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  return v != null && v !== '' ? v : CONFIG[k];
}

const SHEET_EVENTS = 'เหตุการณ์';
const SHEET_DAILY = 'สรุปรายวัน';
const SHEET_HOURLY = 'ความขุ่นรายชั่วโมง';
const HOUR = 3600000;
const SYNC_EVERY_MS = 5 * 60000;   // บัญชี Google ทั่วไปให้ตัวตั้งเวลารันรวม ~90 นาที/วัน → ซิงก์ชีตทุก 5 นาทีพอ
const REASON_TH = { auto: 'อัตโนมัติ (ค่าความขุ่น)', manual: 'สั่งจากเว็บ/มือถือ', fault: 'เซ็นเซอร์ผิดปกติ', max_open: 'เปิดนานเกินกำหนด', boot: 'อุปกรณ์เริ่มทำงาน' };
const TYPE_TH = { valve_open: 'เปิดวาล์ว', valve_close: 'ปิดวาล์ว', max_open: 'เปิดครบเวลาสูงสุด', sensor_fault: 'เซ็นเซอร์ผิดปกติ', sensor_ok: 'เซ็นเซอร์กลับมาปกติ', reboot: 'บอร์ดเริ่มทำงาน', offline: 'ขาดการเชื่อมต่อ', online: 'กลับมาออนไลน์' };

// ------------------------------------------------------------------ ติดตั้ง
/** เรียกครั้งเดียวหลังแก้ CONFIG: สร้างชีต + ตั้งเวลาให้ทำงานทุก 1 นาที + ทดสอบเชื่อม Firebase */
function setup() {
  sheets_();
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'tick').forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(1).create();
  const st = fb_('GET', dev_('status')).json;
  tick();
  const msg = `ติดตั้งเสร็จ — เชื่อม Firebase ได้ (สถานะบอร์ดล่าสุด: ${st && st.ts ? fmtThai_(st.ts) : 'ยังไม่มี'})`;
  console.log(msg);
  return msg;
}

/** ส่งข้อความทดสอบ LINE จากสคริปต์ (กด Run ในหน้า Apps Script) */
function testLine() {
  const ctrl = fb_('GET', dev_('ctrl')).json || {};
  const n = lineSend_('✅ ทดสอบจาก AquaGuard Hub (Google Apps Script)\nเวลา: ' + fmtThai_(Date.now()), ctrl);
  console.log(`ส่งแล้ว ${n} ราย`);
  return n;
}

// ------------------------------------------------------------------ งานทุก 1 นาที
function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  const props = PropertiesService.getScriptProperties();
  const hub = { ok: true, sheet_url: SpreadsheetApp.getActiveSpreadsheet().getUrl(), line: lineOn_(), register: !!cfg_('REGISTER_CODE') };
  let write = false;
  try {
    const st = fb_('GET', dev_('status')).json;
    let ctrl = null;
    const getCtrl = () => ctrl || (ctrl = fb_('GET', dev_('ctrl')).json || {});   // อ่านเมื่อจำเป็นเท่านั้น
    const before = props.getProperty('offline_alerted') === '1';
    hub.offline = checkOffline_(st, getCtrl, props);
    write = hub.offline !== before;
    if (Date.now() - Number(props.getProperty('last_sync') || 0) >= SYNC_EVERY_MS - 10000) {
      write = true;
      hub.events = syncEvents_(props);
      syncDaily_(props);
      hub.hours = syncHourly_(props);
      props.setProperty('last_sync', String(Date.now()));
    }
  } catch (e) {
    write = true;
    hub.ok = false;
    hub.err = String(e.message || e).slice(0, 200);
    console.error(e);
  } finally {
    try {
      if (write) { hub.ts = { '.sv': 'timestamp' }; fb_('PUT', dev_('hub'), hub); }
    } catch (e) { console.error('hub status', e); }
    lock.releaseLock();
  }
}

// บอร์ดเงียบเกินกำหนด → แจ้งครั้งเดียว · กลับมาแล้วล้างสถานะ
function checkOffline_(st, getCtrl, props) {
  if (!st || !st.ts) return false;
  const age = Date.now() - st.ts;
  const alerted = props.getProperty('offline_alerted') === '1';
  const notify = () => getCtrl().alert_offline !== false;
  if (age > Number(cfg_('OFFLINE_ALERT_MIN')) * 60000) {
    if (!alerted) {
      props.setProperty('offline_alerted', '1');
      appendEvent_([fmtThai_(Date.now()), TYPE_TH.offline, `ไม่มีข้อมูลจากบอร์ด ${Math.round(age / 60000)} นาที`, st.ntu, '', '', '', '']);
      if (notify()) lineSend_(`📴 อุปกรณ์ขาดการเชื่อมต่อ\nได้รับข้อมูลล่าสุดเมื่อ ${fmtThai_(st.ts)} (${Math.round(age / 60000)} นาทีที่แล้ว)\n` +
        `สถานะวาล์วล่าสุด: ${st.valve ? 'เปิด' : 'ปิด'} · ความขุ่น ${st.ntu} NTU\n` +
        '(บอร์ดยังควบคุมวาล์วเองได้แม้ไม่มีอินเทอร์เน็ต — ตรวจไฟ/เราเตอร์ที่หน้างาน)', getCtrl());
    }
    return true;
  }
  if (alerted) {
    props.setProperty('offline_alerted', '0');
    appendEvent_([fmtThai_(Date.now()), TYPE_TH.online, '', st.ntu, '', '', '', '']);
    // บอร์ดที่ใส่ LINE token แจ้ง "กลับมาออนไลน์" เองอยู่แล้ว → สคริปต์แจ้งเฉพาะกรณีบอร์ดไม่ได้ใส่ token
    if (!(st.line && st.line.on) && notify()) lineSend_(`📶 อุปกรณ์กลับมาออนไลน์\nความขุ่นปัจจุบัน ${st.ntu} NTU · วาล์ว${st.valve ? 'เปิด' : 'ปิด'}\nเวลา: ${fmtThai_(Date.now())}`, getCtrl());
  }
  return false;
}

// เหตุการณ์ใหม่ (เรียงตามลำดับที่บอร์ดส่งขึ้น) → แถวใหม่ในชีต
function syncEvents_(props) {
  const last = props.getProperty('ev_key') || '';
  const q = last ? { orderBy: '"$key"', startAt: JSON.stringify(last), limitToFirst: 300 } : { orderBy: '"$key"', limitToFirst: 300 };
  const evs = fb_('GET', dev_('events'), null, q).json || {};
  const keys = Object.keys(evs).filter((k) => k !== last).sort();
  const rows = keys.map((k) => {
    const e = evs[k] || {};
    const head = e.type === 'valve_close' && e.reason === 'max_open' ? 'ปิดวาล์ว (เปิดครบเวลาสูงสุด)' : TYPE_TH[e.type] || e.type;
    return [fmtThai_(e.ts), head, REASON_TH[e.reason] || e.reason || '', num_(e.ntu), num_(e.thr),
      e.type === 'valve_close' ? num_(e.dur_s) : '', e.type === 'valve_close' ? num_(e.peak_ntu) : '', k];
  });
  if (rows.length) {
    const sh = sheets_()[SHEET_EVENTS];
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    props.setProperty('ev_key', keys[keys.length - 1]);
  }
  return rows.length;
}

// สรุปรายวัน: ครั้งแรกนำเข้าทุกวัน หลังจากนั้นอัปเดตเมื่อวาน + วันนี้
function syncDaily_(props) {
  const first = props.getProperty('daily_init') !== '1';
  const days = fb_('GET', dev_('daily'), null, first ? { orderBy: '"$key"' } : { orderBy: '"$key"', limitToLast: 2 }).json || {};
  const sh = sheets_()[SHEET_DAILY];
  const n = sh.getLastRow();
  const existing = n > 1 ? sh.getRange(2, 1, n - 1, 1).getValues().map((r) => String(r[0])) : [];
  Object.keys(days).sort().forEach((k) => {
    const d = days[k] || {};
    const row = [k, d.blowdowns || 0, num_((d.open_s || 0) / 60), d.ntu_n ? num_(d.ntu_sum / d.ntu_n) : '', d.ntu_n ? d.ntu_min : '',
      d.ntu_n ? d.ntu_max : '', num_((d.turbid_s || 0) / 60), d.updated ? fmtThai_(d.updated) : ''];
    const i = existing.lastIndexOf(k);
    if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
    else { sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]); existing.push(k); }
  });
  props.setProperty('daily_init', '1');
}

// ค่าความขุ่นรายชั่วโมง (สรุปจาก history ทุก 20 วินาที) — ทำเฉพาะชั่วโมงที่จบแล้ว ย้อนหลังได้ครั้งละ 48 ชั่วโมง
function syncHourly_(props) {
  let cur = Number(props.getProperty('hr_cursor')) || Math.floor(Date.now() / HOUR) * HOUR - 24 * HOUR;
  const sh = sheets_()[SHEET_HOURLY];
  let done = 0;
  while (cur + HOUR <= Date.now() - 60000 && done < 48) {
    const pts = fb_('GET', dev_('history'), null, { orderBy: '"ts"', startAt: cur, endAt: cur + HOUR - 1 }).json || {};
    const v = Object.keys(pts).map((k) => pts[k]).filter((p) => p && !p.fault && typeof p.ntu === 'number');
    if (v.length) {
      const ntu = v.map((p) => p.ntu);
      const t = thai_(cur);
      sh.getRange(sh.getLastRow() + 1, 1, 1, 7).setValues([[fmtThai_(cur).slice(0, 10), `${pad_(t.hh)}:00–${pad_((t.hh + 1) % 24)}:00`,
        num_(ntu.reduce((a, b) => a + b, 0) / ntu.length), Math.min.apply(null, ntu), Math.max.apply(null, ntu),
        Math.round(100 * v.filter((p) => p.valve).length / v.length), v.length]]);
    }
    cur += HOUR; done++;
  }
  props.setProperty('hr_cursor', String(cur));
  return done;
}

// ------------------------------------------------------------------ LINE Webhook (Deploy → Web app)
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    (body.events || []).forEach(handleLineEvent_);
  } catch (x) { console.error('webhook', x); }
  return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput('AquaGuard Hub ทำงานอยู่ — URL นี้ใช้เป็น Webhook ของ LINE OA');
}

function handleLineEvent_(ev) {
  const src = ev.source || {};
  const id = src.groupId || src.roomId || src.userId;
  const isGroup = !!(src.groupId || src.roomId);
  if (!id || !ev.replyToken) return;
  if (ev.type === 'follow' || ev.type === 'join') {
    reply_(ev.replyToken, 'สวัสดีครับ นี่คือระบบแจ้งเตือน AquaGuard\nพิมพ์  สมัคร <รหัส>  เพื่อรับแจ้งเตือน (ขอรหัสจากผู้ดูแล)\nพิมพ์  สถานะ  เพื่อดูค่าปัจจุบัน');
    return;
  }
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;
  const text = String(ev.message.text || '').trim();
  const ctrl = fb_('GET', dev_('ctrl')).json || {};
  const registered = !!(ctrl.line_to && ctrl.line_to[id]);
  let m;

  if ((m = /^(?:สมัคร|register)\s*(\S*)$/i.exec(text))) {
    const code = String(cfg_('REGISTER_CODE') || '');
    if (!code) return reply_(ev.replyToken, 'ผู้ดูแลยังไม่เปิดการสมัครผ่าน LINE — ติดต่อผู้ดูแลระบบ');
    const cache = CacheService.getScriptCache(), badKey = 'bad_' + id, bad = Number(cache.get(badKey) || 0);
    if (bad >= 5) return reply_(ev.replyToken, 'ใส่รหัสผิดหลายครั้ง กรุณาลองใหม่ในอีก 1 ชั่วโมง');
    if (m[1] !== code) { cache.put(badKey, String(bad + 1), 3600); return reply_(ev.replyToken, 'รหัสไม่ถูกต้อง — พิมพ์  สมัคร <รหัส>  (ขอรหัสจากผู้ดูแล)'); }
    if (!registered && Object.keys(ctrl.line_to || {}).length >= 20) return reply_(ev.replyToken, 'ผู้รับแจ้งเตือนครบ 20 รายแล้ว — ติดต่อผู้ดูแลระบบ');
    const name = (displayName_(src) || (isGroup ? 'กลุ่ม LINE' : 'ผู้ใช้ LINE')).slice(0, 40);
    fb_('PUT', dev_('ctrl/line_to/' + id), name);
    return reply_(ev.replyToken, `✅ ลงทะเบียนรับแจ้งเตือน AquaGuard แล้ว (${name})\nพิมพ์  ยกเลิก  เพื่อหยุดรับ · พิมพ์  สถานะ  เพื่อดูค่าปัจจุบัน`);
  }
  if (/^(ยกเลิก|unsubscribe)$/i.test(text)) {
    if (!registered) return reply_(ev.replyToken, 'ยังไม่ได้สมัครรับแจ้งเตือน');
    fb_('DELETE', dev_('ctrl/line_to/' + id));
    return reply_(ev.replyToken, 'ยกเลิกการรับแจ้งเตือนแล้ว');
  }
  if (/^(สถานะ|status)$/i.test(text)) {
    if (!registered) return reply_(ev.replyToken, 'ดูสถานะได้หลังสมัครรับแจ้งเตือน — พิมพ์  สมัคร <รหัส>');
    const st = fb_('GET', dev_('status')).json || {};
    const online = st.ts && Date.now() - st.ts < 60000;
    return reply_(ev.replyToken, `📟 AquaGuard (${cfg_('DEVICE_ID')})\n` +
      `${online ? '🟢 ออนไลน์' : '🔴 ออฟไลน์'} · ข้อมูลล่าสุด ${st.ts ? fmtThai_(st.ts) : '-'}\n` +
      `ความขุ่น: ${st.sensor_fault ? 'เซ็นเซอร์ผิดปกติ' : st.ntu + ' NTU'} (มาตรฐาน ${st.threshold_ntu ?? ctrl.threshold_ntu} NTU)\n` +
      `วาล์ว: ${st.valve ? 'เปิด' : 'ปิด'} · โหมด: ${{ auto: 'อัตโนมัติ', open: 'บังคับเปิด', close: 'บังคับปิด' }[st.mode] || st.mode || '-'}`);
  }
  if (!isGroup) reply_(ev.replyToken, 'คำสั่งที่ใช้ได้:\n• สมัคร <รหัส> — รับแจ้งเตือน\n• สถานะ — ดูค่าปัจจุบัน\n• ยกเลิก — หยุดรับแจ้งเตือน');
}

// ------------------------------------------------------------------ Firebase REST
function dev_(p) { return `devices/${cfg_('DEVICE_ID')}/${p}`; }

function fbToken_(force) {
  const cache = CacheService.getScriptCache();
  if (!force) { const t = cache.get('fb_id_token'); if (t) return t; }
  const r = UrlFetchApp.fetch(`${cfg_('AUTH_URL')}/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg_('FIREBASE_API_KEY'))}`, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: cfg_('HUB_EMAIL'), password: cfg_('HUB_PASSWORD'), returnSecureToken: true }),
  });
  const j = safeJson_(r.getContentText());
  if (r.getResponseCode() !== 200 || !j || !j.idToken) {
    const why = (j && j.error && j.error.message) || r.getResponseCode();
    throw new Error(`ล็อกอิน Firebase ไม่สำเร็จ (${why}) — ตรวจ FIREBASE_API_KEY / HUB_EMAIL / HUB_PASSWORD`);
  }
  cache.put('fb_id_token', j.idToken, 3000);                 // token อายุ 1 ชม. → เก็บ 50 นาที
  return j.idToken;
}

function fb_(method, path, body, query) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const qs = Object.keys(query || {}).map((k) => `${k}=${encodeURIComponent(query[k])}`).join('&');
    const url = `${String(cfg_('FIREBASE_DB_URL')).replace(/\/+$/, '')}/${path}.json?auth=${fbToken_(attempt > 0)}${qs ? '&' + qs : ''}${cfg_('DB_QUERY_EXTRA')}`;
    const opt = { method: method.toLowerCase(), muteHttpExceptions: true };
    if (body !== undefined && body !== null) { opt.payload = JSON.stringify(body); opt.contentType = 'application/json'; }
    const r = UrlFetchApp.fetch(url, opt);
    const code = r.getResponseCode();
    if (code === 401 && attempt === 0) continue;               // token หมดอายุ → ล็อกอินใหม่
    if (code === 401 || code === 403) throw new Error('Firebase ปฏิเสธสิทธิ์ — เพิ่ม UID ของบัญชีสคริปต์ใน admins แล้วหรือยัง?');
    if (code !== 200) throw new Error(`Firebase ${method} ${path} → HTTP ${code}`);
    return { code, json: safeJson_(r.getContentText()) };
  }
}

// ------------------------------------------------------------------ LINE
function lineOn_() { const t = String(cfg_('LINE_CHANNEL_ACCESS_TOKEN') || ''); return t.length >= 10 && !/^YOUR_/.test(t); }

function line_(method, path, body) {
  const opt = { method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + cfg_('LINE_CHANNEL_ACCESS_TOKEN') } };
  if (body) { opt.payload = JSON.stringify(body); opt.contentType = 'application/json'; }
  const r = UrlFetchApp.fetch(cfg_('LINE_API_URL') + path, opt);
  if (r.getResponseCode() !== 200) console.warn(`LINE ${path} → ${r.getResponseCode()} ${r.getContentText().slice(0, 200)}`);
  return { code: r.getResponseCode(), json: safeJson_(r.getContentText()) };
}

// ส่งตามรายชื่อผู้รับในหน้าเว็บ (ctrl/line_to) — ไม่มีรายชื่อ = ส่งถึงเพื่อนทุกคน (เหมือนบอร์ด)
function lineSend_(text, ctrl) {
  if (!lineOn_()) return 0;
  const messages = [{ type: 'text', text: text.slice(0, 4900) }];
  const to = Object.keys((ctrl && ctrl.line_to) || {});
  if (!to.length) return line_('post', '/v2/bot/message/broadcast', { messages }).code === 200 ? 1 : 0;
  return to.filter((id) => line_('post', '/v2/bot/message/push', { to: id, messages }).code === 200).length;
}

function reply_(token, text) {
  if (lineOn_()) line_('post', '/v2/bot/message/reply', { replyToken: token, messages: [{ type: 'text', text }] });
}

function displayName_(src) {
  if (!lineOn_()) return '';
  const r = src.groupId ? line_('get', `/v2/bot/group/${src.groupId}/summary`) : src.userId ? line_('get', `/v2/bot/profile/${src.userId}`) : null;
  return (r && r.code === 200 && r.json && (r.json.displayName || r.json.groupName)) || '';
}

// ------------------------------------------------------------------ Google Sheets
function sheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const defs = {
    [SHEET_EVENTS]: ['เวลา', 'เหตุการณ์', 'สาเหตุ', 'ความขุ่น (NTU)', 'มาตรฐาน (NTU)', 'เปิดนาน (วินาที)', 'สูงสุดระหว่างเปิด (NTU)', 'รหัสอ้างอิง'],
    [SHEET_DAILY]: ['วันที่', 'เปิดวาล์ว (ครั้ง)', 'เปิดรวม (นาที)', 'ความขุ่นเฉลี่ย (NTU)', 'ต่ำสุด (NTU)', 'สูงสุด (NTU)', 'น้ำขุ่นเกินมาตรฐาน (นาที)', 'อัปเดตล่าสุด'],
    [SHEET_HOURLY]: ['วันที่', 'ช่วงเวลา', 'เฉลี่ย (NTU)', 'ต่ำสุด (NTU)', 'สูงสุด (NTU)', 'วาล์วเปิด (% ของเวลา)', 'จำนวนค่าที่วัด'],
  };
  const out = {};
  Object.keys(defs).forEach((name) => {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, defs[name].length).setValues([defs[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.getRange('A:B').setNumberFormat('@');                // วันที่/เวลา พ.ศ. เก็บเป็นข้อความ
    }
    out[name] = sh;
  });
  return out;
}

function appendEvent_(row) {
  const sh = sheets_()[SHEET_EVENTS];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
}

// ------------------------------------------------------------------ เครื่องมือ
function thai_(ms) {
  const d = new Date(Number(ms) + 7 * HOUR);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}
function pad_(n) { return (n < 10 ? '0' : '') + n; }
function fmtThai_(ms) {
  if (!ms) return '';
  const t = thai_(ms);
  return `${pad_(t.d)}/${pad_(t.m)}/${t.y + 543} ${pad_(t.hh)}:${pad_(t.mm)} น.`;
}
function num_(v) { return typeof v === 'number' && isFinite(v) ? Math.round(v * 10) / 10 : ''; }
function safeJson_(s) { try { return JSON.parse(s); } catch (e) { return null; } }
