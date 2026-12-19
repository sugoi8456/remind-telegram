// ===== AquaGuard รุ่น Firebase: ต่อหน้าเว็บเดิมเข้ากับ Firebase Realtime Database =====
// หน้าเว็บ (app.js) เรียก /api/... เหมือนรุ่นเซิร์ฟเวอร์ → ไฟล์นี้ตอบแทนโดยอ่าน/เขียน Firebase
// ทำให้เปิดจากมือถือผ่าน 4G/5G ได้ทุกที่ (ไม่ต้องอยู่ Wi-Fi เดียวกับ ESP32) และ deploy เป็นไฟล์ .html ไฟล์เดียวบน Netlify ได้
(function () {
  const CFG = window.AQUAGUARD_FIREBASE || {};
  const DEV = window.AQUAGUARD_DEVICE_ID || 'esp32-turbidity-01';
  const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
  const DEVICE_DOMAIN = '@aquaguard.example.com';
  const ONLINE_MS = 20000;                       // ไม่มีสถานะใหม่เกิน 20 วินาที = ออฟไลน์
  const configured = !!(CFG.apiKey && CFG.databaseURL && !/YOUR|PASTE/i.test(CFG.apiKey + CFG.databaseURL));

  sessionStorage.setItem('adminPw', 'firebase'); // สิทธิ์ผู้ดูแลมาจากการล็อกอิน Firebase แทนรหัสผ่าน

  const S = { user: null, isAdmin: false, status: null, ctrl: null, hub: null, events: [], daily: {}, offset: 0, live: [] };
  let fb = null;                                 // { db, auth, m: ฟังก์ชันจาก SDK }
  let unsub = [];
  let readyResolve; let ready = new Promise((r) => (readyResolve = r));

  const now = () => Date.now() + S.offset;      // เวลาตามเซิร์ฟเวอร์ Firebase
  const dayKey = (ms) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);   // วันที่ตามเวลาไทย
  const path = (p) => `devices/${DEV}/${p}`;
  const r1 = (v) => (v == null ? null : +(+v).toFixed(1));

  // ---------------------------------------------------------------- หน้าล็อกอิน / ส่วนเสริม UI
  const css = `
  .fb-gate{position:fixed;inset:0;z-index:50;display:grid;place-items:center;padding:20px;background:rgba(5,12,28,.55);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
  .fb-gate[hidden]{display:none}
  .fb-card{width:min(420px,100%);padding:28px 24px;border-radius:24px;display:flex;flex-direction:column;gap:14px}
  .fb-card h2{margin:0;font-size:22px;text-align:center}
  .fb-logo{width:112px;height:112px;border-radius:50%;object-fit:cover;align-self:center;box-shadow:0 0 0 3px rgba(255,255,255,.55),0 18px 40px rgba(20,90,200,.5),0 4px 10px rgba(0,0,0,.3);animation:fbFloat 5s ease-in-out infinite}
  @keyframes fbFloat{50%{translate:0 -6px;box-shadow:0 0 0 3px rgba(255,255,255,.55),0 26px 46px rgba(20,90,200,.4),0 4px 10px rgba(0,0,0,.25)}}
  .fb-card{border-radius:28px;animation:rise .6s cubic-bezier(.2,.8,.2,1) both}
  @media (prefers-reduced-motion:reduce){.fb-logo,.fb-card{animation:none}}.fb-card p{margin:0}
  .fb-card label{display:flex;flex-direction:column;gap:6px;font-size:14px}
  .fb-card input{font:inherit;font-size:16px;padding:12px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff}
  .fb-card .btn{justify-content:center;min-height:48px;font-size:16px}
  .fb-err{color:#ff9a9e;font-size:14px;min-height:1em}
  .fb-user{display:flex;align-items:center;gap:8px;font-size:13px}
  .fb-user button{font:inherit;font-size:13px;padding:6px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:inherit;cursor:pointer}
  .fb-hide{display:none!important}
  .fb-cloud{font-size:12px}
  .fb-addrecip{display:grid;grid-template-columns:1fr;gap:8px;margin:8px 0}
  .fb-addrecip input{font:inherit;font-size:15px;padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:inherit;min-width:0}
  .fb-addrecip button{justify-self:start}
  .fb-linestat{margin:4px 0 8px}
  .fb-mgmt h4{margin:14px 0 6px;font-size:14px;font-weight:600}
  .fb-mgmt ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
  .fb-mgmt li{display:flex;align-items:center;gap:6px;padding:8px 10px;border-radius:12px;background:rgba(255,255,255,.06)}
  .fb-mgmt li span{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
  .fb-mgmt li button{flex:none;font:inherit;font-size:13px;padding:6px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:inherit;cursor:pointer}
  .fb-mgmt li button.ok{background:rgba(52,199,89,.25);border-color:rgba(52,199,89,.5)}`;

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else e.setAttribute(k, v); }
    for (const k of kids) e.append(k instanceof Node ? k : document.createTextNode(k ?? ''));
    return e;
  }

  let gate, gateBody;
  function showGate(content) { gateBody.replaceChildren(...content); gate.hidden = false; }
  function hideGate() { gate.hidden = true; }

  // โลโก้: build.js ใส่รูปเป็น data URI ไว้ใน window.AQ_LOGO (ไฟล์เดียวบน Netlify)
  function logoImg() {
    return el('img', { class: 'fb-logo', src: window.AQ_LOGO || 'logo.jpg', alt: 'โลโก้ AquaGuard', width: '112', height: '112' });
  }

  function loginForm(msg = '') {
    const email = el('input', { type: 'email', name: 'email', autocomplete: 'username', required: '', inputmode: 'email' });
    const pw = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: '' });
    const err = el('p', { class: 'fb-err', role: 'alert' }, msg);
    const btn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'เข้าสู่ระบบ');
    const form = el('form', { class: 'fb-card glass' },
      logoImg(),
      el('h2', {}, 'AquaGuard'),
      el('p', { class: 'muted small' }, 'เข้าสู่ระบบเพื่อดูสถานะและสั่งเปิด–ปิดวาล์ว ใช้ได้ทั้ง Wi‑Fi และ 4G/5G'),
      el('label', {}, 'อีเมล', email), el('label', {}, 'รหัสผ่าน', pw), err, btn);
    form.onsubmit = async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ…';
      try { await fb.m.signInWithEmailAndPassword(fb.auth, email.value.trim(), pw.value); }
      catch (x) { err.textContent = authMsg(x); btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ'; }
    };
    return [form];
  }

  function authMsg(x) {
    const c = x?.code || '';
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
    if (/too-many-requests/.test(c)) return 'ลองผิดหลายครั้งเกินไป กรุณารอสักครู่';
    if (/network-request-failed/.test(c)) return 'เชื่อมต่ออินเทอร์เน็ตไม่ได้';
    if (/api-key|configuration/.test(c)) return 'ค่า Firebase ในไฟล์ index.html ไม่ถูกต้อง';
    return `เข้าสู่ระบบไม่สำเร็จ (${c || x?.message || x})`;
  }

  function messageCard(title, text, withLogout) {
    const kids = [logoImg(), el('h2', {}, title), el('p', { class: 'muted small' }, text)];
    if (withLogout) kids.push(el('button', { class: 'btn btn-glass', type: 'button', onclick: () => fb.m.signOut(fb.auth) }, 'ออกจากระบบ'));
    return [el('div', { class: 'fb-card glass' }, ...kids)];
  }

  function decorate() {
    document.head.append(el('style', {}, css));
    gateBody = el('div'); gate = el('div', { class: 'fb-gate', hidden: '' }, gateBody);
    document.body.append(gate);
    // LINE OA: บอร์ดส่งข้อความเอง — หน้าเว็บตั้งผู้รับ/ตัวเลือก (เก็บใน ctrl)
    window.AQ_RECIP_EMPTY = 'ยังไม่ได้ระบุผู้รับ → ส่งถึงทุกคนที่เพิ่มเพื่อน LINE OA (broadcast)';
    const off = document.querySelector('input[name="alert_offline"]');
    if (off?.parentElement) off.parentElement.lastChild.textContent = ' แจ้งเมื่อบอร์ดเปิดเครื่องใหม่ (ไฟดับ/รีสตาร์ท) หรือกลับมาออนไลน์หลังเน็ตหลุด';
    // แถวสถานะ Google Apps Script (ไม่บังคับ) ในแผง "อุปกรณ์ & การแจ้งเตือน"
    const sum = document.getElementById('iSum')?.parentElement;
    if (sum) sum.after(el('div', {}, el('dt', {}, 'Apps Script / Sheets'), el('dd', { id: 'fbHub' }, '-')));
    const list = document.getElementById('recipList');
    if (list) {
      const idIn = el('input', { id: 'fbRecipId', placeholder: 'User ID หรือ Group ID (U… / C…)', autocomplete: 'off', spellcheck: 'false' });
      const nameIn = el('input', { id: 'fbRecipName', placeholder: 'ชื่อผู้รับ (ไม่บังคับ)', autocomplete: 'off' });
      const add = el('button', { type: 'button', class: 'btn btn-glass', id: 'fbRecipAdd' }, 'เพิ่มผู้รับ');
      add.onclick = async () => {
        try { await addRecipient(idIn.value, nameIn.value); idIn.value = ''; nameIn.value = ''; window.loadRecipients?.(); window.toast?.('เพิ่มผู้รับแล้ว'); }
        catch (x) { window.toast?.(x.message); }
      };
      list.before(el('p', { class: 'muted small fb-linestat', id: 'fbLineStat' }, ''));
      list.after(el('div', { class: 'fb-addrecip' }, idIn, nameIn, add),
        el('div', { class: 'fb-mgmt', id: 'fbMgmt' }),
        el('p', { class: 'muted small' }, 'User ID ของตัวเอง: LINE Developers → channel ของ OA → Basic settings → Your user ID · ' +
          'ข้อความส่งจากบอร์ดโดยตรง (Channel access token อยู่ใน secrets.h ของบอร์ด ไม่อยู่บนเว็บ)'));
    }
    // ผู้ใช้ที่ล็อกอิน + ออกจากระบบ
    const top = document.querySelector('.top-right');
    if (top) {
      const who = el('span', { class: 'fb-user muted', id: 'fbUser', hidden: '' },
        el('span', { id: 'fbEmail' }), el('button', { type: 'button', id: 'fbLogout', onclick: () => fb && fb.m.signOut(fb.auth) }, 'ออกจากระบบ'));
      top.prepend(who);
    }
    // ปุ่มดาวน์โหลด CSV: สร้างจากเหตุการณ์ใน Firebase
    const csv = document.querySelector('a[href="/api/export/blowdowns.csv"]');
    if (csv) csv.addEventListener('click', (e) => { e.preventDefault(); downloadCsv(); });
  }

  // ---------------------------------------------------------------- เริ่มต่อ Firebase
  async function init() {
    if (!configured) {
      showGate(messageCard('ยังไม่ได้ตั้งค่า Firebase',
        'เปิดไฟล์ index.html แล้วใส่ค่า firebaseConfig ของโปรเจกต์ในส่วน AQUAGUARD_FIREBASE ด้านบนของไฟล์ (ดู FIREBASE-GUIDE.md) แล้ว deploy ใหม่'));
      return;
    }
    let app, auth, db;
    try {
      const [A, U, D] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-database.js')]);
      fb = { m: { ...A, ...U, ...D } };
      app = A.initializeApp(CFG);
      auth = U.getAuth(app); db = D.getDatabase(app);
      if (window.AQ_EMULATOR) {                                     // ใช้ตอนทดสอบบนคอมพิวเตอร์เท่านั้น
        U.connectAuthEmulator(auth, `http://${window.AQ_EMULATOR.auth}`, { disableWarnings: true });
        const [h, p] = window.AQ_EMULATOR.db.split(':'); D.connectDatabaseEmulator(db, h, +p);
      }
      await U.setPersistence(auth, U.browserLocalPersistence);    // จำการล็อกอินไว้ในมือถือ
    } catch (x) {
      showGate(messageCard('โหลด Firebase ไม่สำเร็จ', `ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่ (${x.message || x})`));
      return;
    }
    fb.auth = auth; fb.db = db;
    const { ref, onValue } = fb.m;
    onValue(ref(db, '.info/serverTimeOffset'), (s) => { S.offset = s.val() || 0; });
    fb.m.onAuthStateChanged(auth, onUser);
  }

  async function onUser(user) {
    unsub.forEach((u) => u()); unsub = [];
    S.user = user; S.isAdmin = false; S.status = null; S.ctrl = null; S.hub = null; S.mgmt = {}; S.events = []; S.daily = {}; S.live = [];
    const who = document.getElementById('fbUser');
    if (!user) {
      if (who) who.hidden = true;
      ready = new Promise((r) => (readyResolve = r));
      showGate(loginForm());
      return;
    }
    if (who) { who.hidden = false; document.getElementById('fbEmail').textContent = user.email; }
    const { ref, get, set } = fb.m;
    const isDevice = (user.email || '').endsWith(DEVICE_DOMAIN);
    try {
      S.isAdmin = (await get(ref(fb.db, `admins/${user.uid}`))).val() === true;
      if (!S.isAdmin && !isDevice) {
        // บัญชีแรกที่ล็อกอิน = ผู้ดูแลระบบ (กฎฐานข้อมูลยอมให้ทำได้ครั้งเดียวตอนยังไม่มีผู้ดูแล)
        try { await set(ref(fb.db, `admins/${user.uid}`), true); S.isAdmin = true; setTimeout(() => window.toast?.('ตั้งบัญชีนี้เป็นผู้ดูแลระบบแล้ว (บัญชีแรก)'), 800); }
        catch { /* มีผู้ดูแลแล้ว */ }
      }
    } catch (x) {
      showGate(messageCard('เชื่อมต่อฐานข้อมูลไม่ได้', `${x.message || x} — ตรวจ databaseURL และกฎฐานข้อมูล`, true));
      return;
    }
    if (!S.isAdmin && !isDevice) {
      showGate(messageCard('บัญชีนี้ยังไม่มีสิทธิ์', `${user.email} ยังไม่ได้เป็นผู้ดูแลระบบ — ให้ผู้ดูแลเพิ่ม UID ${user.uid} ใน admins ของ Realtime Database`, true));
      return;
    }
    hideGate();
    subscribe();
  }

  function subscribe() {
    const { ref, onValue, query, orderByChild, limitToLast } = fb.m;
    const got = new Set();
    const mark = (k) => { got.add(k); if (got.size >= 3) readyResolve(); };
    setTimeout(readyResolve, 6000);
    const sub = (q, k, fn) => unsub.push(onValue(q, (s) => { fn(s); mark(k); }, (e) => { console.warn(k, e); mark(k); }));
    sub(ref(fb.db, path('status')), 'status', (s) => {
      S.status = s.val();
      const st = S.status;
      if (st && typeof st.ts === 'number' && (!S.live.length || S.live[S.live.length - 1].ts < st.ts)) {
        S.live.push({ ts: st.ts, ntu: st.sensor_fault ? 0 : st.ntu, valve: st.valve ? 1 : 0 });
        while (S.live.length && S.live[0].ts < now() - 3 * 3600e3) S.live.shift();
      }
    });
    sub(ref(fb.db, path('ctrl')), 'ctrl', (s) => { S.ctrl = s.val(); });
    sub(ref(fb.db, path('daily')), 'daily', (s) => { S.daily = s.val() || {}; });
    unsub.push(onValue(ref(fb.db, path('hub')), (s) => { S.hub = s.val(); }, () => {}));
    unsub.push(onValue(ref(fb.db, path('line_mgmt')), (s) => { S.mgmt = s.val() || {}; renderMgmt(); }, () => {}));
    sub(query(ref(fb.db, path('events')), orderByChild('ts'), limitToLast(60)), 'events', (s) => {
      const rows = []; s.forEach((c) => { rows.push({ id: c.key, ...c.val() }); });
      S.events = rows.sort((a, b) => b.ts - a.ts);
    });
  }

  // ---------------------------------------------------------------- แปลงข้อมูลให้หน้าเว็บ
  const DEFAULTS = { threshold_ntu: 5, open_delay_s: 10, close_delay_s: 10, max_open_s: 30, clean_voltage: 4.2, mode: 'auto',
    alert_on_open: true, alert_on_close: true, alert_offline: true, daily_summary_hour: 18 };
  function config() {
    const c = { ...DEFAULTS, ...(S.ctrl || {}) };
    return { threshold_ntu: c.threshold_ntu, open_delay_s: c.open_delay_s, close_delay_s: c.close_delay_s, max_open_s: c.max_open_s,
      clean_voltage: c.clean_voltage, mode: c.mode, alert_on_open: c.alert_on_open, alert_on_close: c.alert_on_close,
      alert_offline: c.alert_offline, daily_summary_hour: c.daily_summary_hour };
  }

  // สถานะ LINE ที่บอร์ดรายงาน (status.line) → ข้อความสั้นสำหรับหน้าเว็บ
  function lineInfo() {
    const st = S.status || {}, l = st.line || {}, to = Object.keys((S.ctrl || {}).line_to || {}).length;
    let label;
    if (!st.ts) label = 'รอข้อมูลจากบอร์ด';
    else if (!l.on) label = 'ยังไม่ได้ตั้งค่า — ใส่ LINE_CHANNEL_ACCESS_TOKEN ใน secrets.h ของบอร์ด';
    else {
      label = `เชื่อมต่อแล้ว · ${to ? `ผู้รับ ${to} ราย` : 'ส่งถึงเพื่อน OA ทุกคน'}`;
      if (l.quota > 0) label += ` · ใช้ไป ${l.used}/${l.quota} ข้อความเดือนนี้`;
      else if (l.quota === -1) label += ` · ใช้ไป ${l.used} ข้อความเดือนนี้`;
      if (l.err) label += ` · ⚠ ${l.err}`;
    }
    const stat = document.getElementById('fbLineStat');
    if (stat) stat.textContent = `สถานะ: ${label}`;
    hubInfo();
    return { enabled: !!l.on, recipients: to, label };
  }

  function dayRow(k) {
    const d = S.daily[k] || {};
    return { blowdowns: d.blowdowns || 0, open_s: d.open_s || 0, turbid_s: d.turbid_s || 0, sum: d.ntu_sum || 0, n: d.ntu_n || 0,
      min: d.ntu_n ? d.ntu_min : null, max: d.ntu_n ? d.ntu_max : null };
  }
  function agg(prefix) {
    const a = { blowdowns: 0, open_s: 0, turbid_s: 0, sum: 0, n: 0, min: null, max: null };
    for (const k of Object.keys(S.daily)) {
      if (!k.startsWith(prefix)) continue;
      const d = dayRow(k);
      a.blowdowns += d.blowdowns; a.open_s += d.open_s; a.turbid_s += d.turbid_s; a.sum += d.sum; a.n += d.n;
      if (d.min != null) a.min = a.min == null ? d.min : Math.min(a.min, d.min);
      if (d.max != null) a.max = a.max == null ? d.max : Math.max(a.max, d.max);
    }
    a.avg = a.n ? a.sum / a.n : null;
    return a;
  }

  function status() {
    const t = now(), st = S.status || {}, cfg = config();
    const today = dayKey(t);
    const d = agg(today), m = agg(today.slice(0, 7)), y = agg(today.slice(0, 4)), all = agg('');
    return {
      now: t,
      online: !!st.ts && t - st.ts < ONLINE_MS,
      device: { device_id: DEV, last_seen: st.ts || null, ntu: st.ntu ?? null, voltage: st.voltage ?? null, valve: st.valve ? 1 : 0,
        sensor_fault: st.sensor_fault ? 1 : 0, max_open_lock: st.max_open_lock ? 1 : 0,
        above_for_s: st.above_for_s ?? 0, normal_for_s: st.normal_for_s ?? 0, rssi: st.rssi ?? null, uptime_s: st.uptime_s ?? null,
        fw: st.fw || '', mode: st.mode || cfg.mode },
      config: cfg,
      open_blowdown: st.valve ? { start_ts: st.ts - (st.open_for_s || 0) * 1000, peak_ntu: st.peak_ntu ?? st.ntu } : null,
      counts: { today: { count: d.blowdowns, open_s: d.open_s }, month: { count: m.blowdowns, open_s: m.open_s },
        year: { count: y.blowdowns, open_s: y.open_s }, total: all.blowdowns },
      line: lineInfo(),
    };
  }

  const REASON_TH = { auto: 'อัตโนมัติ (ค่าความขุ่น)', manual: 'สั่งงานด้วยมือจากเว็บ/มือถือ', fault: 'เซ็นเซอร์ผิดปกติ', max_open: 'เปิดนานเกินกำหนด', boot: 'อุปกรณ์เริ่มทำงาน' };
  const fmtDur = (s) => { s = Math.round(s || 0); const m = Math.floor(s / 60); return m ? `${m} นาที ${s % 60} วินาที` : `${s} วินาที`; };
  function eventView(e) {
    const ntu = e.ntu ?? '-';
    switch (e.type) {
      case 'valve_open':
        return ['warning', `🚰 เปิดวาล์ว${e.reason === 'auto' ? ' — น้ำขุ่นเกินมาตรฐาน' : e.reason === 'manual' ? ' (สั่งจากเว็บ)' : ''}\n` +
          `ความขุ่น: ${ntu} NTU (มาตรฐาน ${e.thr ?? '-'} NTU) · สาเหตุ: ${REASON_TH[e.reason] || e.reason}`];
      case 'valve_close': {
        const head = { auto: '✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน', max_open: '⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด', manual: '✅ ปิดวาล์ว (สั่งจากเว็บ)', fault: '⚠️ ปิดวาล์ว — เซ็นเซอร์ผิดปกติ' }[e.reason] || '✅ ปิดวาล์ว';
        return [e.reason === 'max_open' ? 'warning' : e.reason === 'fault' ? 'critical' : 'good',
          `${head}\nความขุ่น: ${ntu} NTU · เปิดนาน ${fmtDur(e.dur_s)} (สูงสุด ${e.peak_ntu ?? '-'} NTU)`];
      }
      case 'max_open':
        return ['warning', `⏱ วาล์วเปิดครบ ${fmtDur(e.mo)} ระบบปิดวาล์วแล้ว — เริ่มวัดความขุ่นใหม่: ถ้ายังขุ่นต่อเนื่อง ${fmtDur(e.od)} จะเปิดรอบใหม่`];
      case 'sensor_fault': return ['critical', '⚠️ เซ็นเซอร์ความขุ่นผิดปกติ (สัญญาณหาย/สายหลุด) ระบบปิดวาล์วไว้ก่อน'];
      case 'sensor_ok': return ['good', '✅ เซ็นเซอร์ความขุ่นกลับมาทำงานปกติ'];
      case 'reboot': return ['info', '🔄 อุปกรณ์เริ่มทำงาน (วาล์วปิด · โหมดอัตโนมัติ) และเชื่อมต่อ Firebase แล้ว'];
      default: return ['info', `${e.type} ${e.reason || ''}`];
    }
  }
  function events(limit) {
    return S.events.slice(0, limit).map((e) => {
      const [level, message] = eventView(e);
      return { id: e.id, ts: e.ts, type: e.type, level, message, line_sent: e.line_sent === 'all' ? 'ทุกคน' : e.line_sent || 0 };
    });
  }

  // ประวัติค่าความขุ่น: โหลดช่วงที่ขอครั้งแรก แล้วโหลดเฉพาะส่วนที่เพิ่มขึ้น (ประหยัดเน็ตมือถือ)
  const hist = { from: Infinity, rows: [], lastTs: 0, at: 0 };
  async function readings(minutes) {
    const { ref, get, query, orderByChild, startAt } = fb.m;
    const from = now() - minutes * 60000;
    const load = async (start, end) => {
      const snap = await get(query(ref(fb.db, path('history')), orderByChild('ts'), startAt(start)));
      const out = []; snap.forEach((c) => { const v = c.val(); if (v && v.ts < end) out.push({ ts: v.ts, ntu: v.ntu, valve: v.valve ? 1 : 0 }); });
      return out;
    };
    if (from < hist.from) {                                   // ช่วงกว้างกว่าที่มี → โหลดใหม่ทั้งช่วง
      hist.rows = await load(from, Infinity); hist.from = from; hist.at = Date.now();
    } else if (Date.now() - hist.at > 8000) {                 // โหลดเฉพาะของใหม่
      const more = await load(hist.lastTs + 1, Infinity); hist.rows.push(...more); hist.at = Date.now();
    }
    hist.rows.sort((a, b) => a.ts - b.ts);
    hist.lastTs = hist.rows.length ? hist.rows[hist.rows.length - 1].ts : from;
    const live = S.live.filter((p) => p.ts > hist.lastTs);
    let rows = [...hist.rows, ...live].filter((r) => r.ts >= from);
    const max = 720;
    if (rows.length > max) {
      const step = Math.ceil(rows.length / max), out = [];
      for (let i = 0; i < rows.length; i += step) {
        const ch = rows.slice(i, i + step);
        out.push({ ts: ch[Math.floor(ch.length / 2)].ts, ntu: r1(ch.reduce((a, r) => a + r.ntu, 0) / ch.length), valve: ch.some((r) => r.valve) ? 1 : 0 });
      }
      rows = out;
    }
    return rows;
  }

  function statsDaily(days) {
    const out = [], t = now();
    for (let i = days - 1; i >= 0; i--) {
      const k = dayKey(t - i * 86400e3), d = dayRow(k);
      out.push({ day: k, blowdowns: d.blowdowns, open_min: r1(d.open_s / 60), avg_ntu: d.n ? r1(d.sum / d.n) : null, max_ntu: r1(d.max), turbid_min: r1(d.turbid_s / 60) });
    }
    return out;
  }
  function statsMonthly(year) {
    const out = [];
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${String(m).padStart(2, '0')}`, a = agg(key);
      out.push({ month: key, blowdowns: a.blowdowns, open_min: r1(a.open_s / 60), avg_ntu: r1(a.avg), min_ntu: r1(a.min), max_ntu: r1(a.max), turbid_hours: +(a.turbid_s / 3600).toFixed(2) });
    }
    return out;
  }
  function statsYearly() {
    const years = new Set([dayKey(now()).slice(0, 4), ...Object.keys(S.daily).map((k) => k.slice(0, 4))]);
    return [...years].sort().reverse().map((y) => {
      const a = agg(y);
      return { year: y, blowdowns: a.blowdowns, open_hours: +(a.open_s / 3600).toFixed(2), avg_ntu: r1(a.avg), max_ntu: r1(a.max), turbid_hours: +(a.turbid_s / 3600).toFixed(2) };
    });
  }

  // ---------------------------------------------------------------- เขียนคำสั่ง
  function needAdmin() { if (!S.isAdmin) { const e = new Error('บัญชีนี้ไม่มีสิทธิ์สั่งงาน'); e.status = 403; throw e; } }

  async function putConfig(body) {
    needAdmin();
    const { ref, update, serverTimestamp } = fb.m;
    const patch = {};
    const num = (k, lo, hi) => { if (body[k] != null && body[k] !== '' && Number.isFinite(+body[k])) patch[k] = Math.min(hi, Math.max(lo, +body[k])); };
    num('threshold_ntu', 0, 3000); num('open_delay_s', 1, 3600); num('close_delay_s', 1, 3600); num('max_open_s', 0, 86400);
    for (const k of ['open_delay_s', 'close_delay_s', 'max_open_s']) if (k in patch) patch[k] = Math.round(patch[k]);
    if (['auto', 'open', 'close'].includes(body.mode)) patch.mode = body.mode;
    for (const k of ['alert_on_open', 'alert_on_close', 'alert_offline']) if (typeof body[k] === 'boolean') patch[k] = body[k];
    if (body.daily_summary_hour != null && Number.isFinite(+body.daily_summary_hour)) patch.daily_summary_hour = Math.min(23, Math.max(-1, Math.round(+body.daily_summary_hour)));
    if (!Object.keys(patch).length) return { ok: true, config: config() };
    patch.updated_by = S.user.email || S.user.uid; patch.updated_at = serverTimestamp();
    await withTimeout(update(ref(fb.db, path('ctrl')), patch), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    return { ok: true, config: config() };
  }

  async function calibrate() {
    needAdmin();
    if (!status().online) { const e = new Error('บอร์ดออฟไลน์ — คาลิเบรตได้เมื่อบอร์ดออนไลน์'); e.status = 409; throw e; }
    const { ref, update, serverTimestamp } = fb.m;
    await update(ref(fb.db, path('ctrl')), { cal_req: serverTimestamp(), cal_result: 'wait' });
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, 400));
      const c = S.ctrl || {};
      if (c.cal_req == null && c.cal_result && c.cal_result !== 'wait') {
        if (c.cal_result === 'ok') return { ok: true, clean_voltage: c.clean_voltage };
        const e = new Error('คาลิเบรตไม่สำเร็จ: แรงดันเซ็นเซอร์ต้องอยู่ 2.5–5.0 V และเซ็นเซอร์ต้องปกติ'); e.status = 422; throw e;
      }
    }
    const e = new Error('บอร์ดไม่ตอบภายใน 15 วินาที'); e.status = 504; throw e;
  }

  // สถานะ Apps Script Hub (เฝ้าบอร์ด + Google Sheets + สมัครผ่าน LINE)
  function hubInfo() {
    const box = document.getElementById('fbHub'), h = S.hub;
    if (!box) return;
    const ago = h && h.ts ? Math.round((now() - h.ts) / 60000) : null;
    let text;
    if (!h) text = 'ไม่ได้ติดตั้ง (ไม่บังคับ — ดูคู่มือขั้นที่ 10)';
    else if (ago > 12) text = `⚠ หยุดทำงาน — ล่าสุด ${ago} นาทีที่แล้ว`;
    else if (!h.ok) text = `⚠ ${h.err || 'ทำงานผิดพลาด'}`;
    else text = `ทำงานอยู่ · เฝ้าบอร์ดทุก 1 นาที · บันทึกชีตทุก 5 นาที${h.line ? ' · แจ้ง LINE เมื่อบอร์ดหลุด' : ''}`;
    const key = text + (h && h.sheet_url);
    if (box.dataset.k === key) return;
    box.dataset.k = key;
    box.replaceChildren(text);
    if (h && h.sheet_url && /^https:\/\/docs\.google\.com\//.test(h.sheet_url)) {
      box.append(' · ', el('a', { href: h.sheet_url, target: '_blank', rel: 'noopener' }, 'เปิด Google Sheets'));
    }
    window.AQ_RECIP_EMPTY = 'ยังไม่ได้ระบุผู้รับ → ส่งถึงทุกคนที่เพิ่มเพื่อน LINE OA (broadcast)' +
      (h && h.register ? ' · หรือให้ผู้รับพิมพ์ "สมัคร <รหัส>" ในแชต LINE OA' : '');
  }

  // ---------------------------------------------------------------- LINE OA
  const LINE_ID = /^[UCR][0-9a-f]{32}$/;
  function recipients() {
    const to = (S.ctrl || {}).line_to || {};
    return Object.entries(to).map(([id, name]) => ({ id, name: name || '', type: id[0] === 'U' ? 'user' : 'group', active: 1 }));
  }
  async function addRecipient(id, name) {
    needAdmin();
    id = String(id || '').trim(); name = String(name || '').trim().slice(0, 40);
    if (!LINE_ID.test(id)) throw new Error('รูปแบบ ID ไม่ถูกต้อง — ต้องขึ้นต้นด้วย U (ผู้ใช้) หรือ C (กลุ่ม) ตามด้วยตัวอักษร 32 ตัว');
    if (recipients().length >= 20) throw new Error('เพิ่มผู้รับได้สูงสุด 20 ราย');
    const { ref, set } = fb.m;
    await withTimeout(set(ref(fb.db, path(`ctrl/line_to/${id}`)), name || (id[0] === 'U' ? 'ผู้ใช้' : 'กลุ่ม')), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    return { ok: true };
  }
  async function removeRecipient(id) {
    needAdmin();
    if (!LINE_ID.test(id)) throw new Error('ไม่พบผู้รับ');
    const { ref, remove } = fb.m;
    await withTimeout(remove(ref(fb.db, path(`ctrl/line_to/${id}`))), 10000, 'ลบไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    return { ok: true };
  }
  // คำขอรออนุมัติ + ผู้ดูแลใน LINE (Apps Script บันทึกไว้ใน line_mgmt เมื่อมีคนพิมพ์ "ขอรับแจ้งเตือน" / "ผู้ดูแล <รหัส>")
  function renderMgmt() {
    const box = document.getElementById('fbMgmt');
    if (!box) return;
    const m = S.mgmt || {}, pend = m.pending || {}, adm = m.admins || {};
    const kind = (id) => (id[0] === 'U' ? 'ผู้ใช้' : 'กลุ่ม');
    const act = (label, cls, fn) => el('button', { type: 'button', class: cls || '', onclick: async () => {
      try { await fn(); window.loadRecipients?.(); } catch (x) { window.toast?.(x.message); } } }, label);
    const kids = [];
    const pIds = Object.keys(pend).sort((a, b) => (pend[a].ts || 0) - (pend[b].ts || 0));
    if (pIds.length) {
      kids.push(el('h4', {}, `คำขอรับแจ้งเตือนที่รออนุมัติ (${pIds.length})`), el('ul', {}, ...pIds.map((id) => el('li', { 'data-id': id },
        el('span', {}, `${pend[id].name || '-'} · ${kind(id)}`),
        act('อนุมัติ', 'ok', () => approveRequest(id)),
        act('ปฏิเสธ', '', () => mgmtRemove(`line_mgmt/pending/${id}`, 'ปฏิเสธคำขอแล้ว'))))));
    }
    const aIds = Object.keys(adm);
    if (aIds.length) {
      kids.push(el('h4', {}, `ผู้ดูแลในแชต LINE (${aIds.length})`), el('ul', {}, ...aIds.map((id) => el('li', { 'data-id': id },
        el('span', {}, adm[id] || '-'),
        act('ถอนสิทธิ์', '', () => mgmtRemove(`line_mgmt/admins/${id}`, 'ถอนสิทธิ์ผู้ดูแลแล้ว'))))));
    }
    box.replaceChildren(...kids);
  }
  async function approveRequest(id) {
    needAdmin();
    const p = ((S.mgmt || {}).pending || {})[id];
    if (!p || !LINE_ID.test(id)) throw new Error('ไม่พบคำขอ');
    if (recipients().length >= 20) throw new Error('ผู้รับครบ 20 รายแล้ว — ลบผู้รับบางรายก่อน');
    const { ref, update } = fb.m;
    await withTimeout(update(ref(fb.db, `devices/${DEV}`), { [`ctrl/line_to/${id}`]: String(p.name || 'ผู้ใช้').slice(0, 40), [`line_mgmt/pending/${id}`]: null }),
      10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    window.toast?.(`อนุมัติ ${p.name || ''} แล้ว`);
  }
  async function mgmtRemove(p, msg) {
    needAdmin();
    const { ref, remove } = fb.m;
    await withTimeout(remove(ref(fb.db, path(p))), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    window.toast?.(msg);
  }

  async function lineTest() {
    needAdmin();
    if (!status().online) { const e = new Error('บอร์ดออฟไลน์ — ทดสอบได้เมื่อบอร์ดออนไลน์ (บอร์ดเป็นผู้ส่ง LINE)'); e.status = 409; throw e; }
    const { ref, update, serverTimestamp } = fb.m;
    await update(ref(fb.db, path('ctrl')), { line_test_req: serverTimestamp(), line_test_result: 'wait' });
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) {
      await new Promise((r) => setTimeout(r, 400));
      const c = S.ctrl || {}, res = c.line_test_result || '';
      if (c.line_test_req == null && res && res !== 'wait') {
        if (res === 'ok:all') return { ok: true, sent: 'all', message: 'ส่งข้อความทดสอบถึงเพื่อน LINE OA ทุกคนแล้ว' };
        if (res.startsWith('ok:')) return { ok: true, sent: res.slice(3), message: `ส่งข้อความทดสอบแล้ว ${res.slice(3)} ราย` };
        const e = new Error(`ส่ง LINE ไม่สำเร็จ: ${res.replace(/^fail:/, '')}`); e.status = 502; throw e;
      }
    }
    const e = new Error('บอร์ดไม่ตอบภายใน 25 วินาที'); e.status = 504; throw e;
  }

  function withTimeout(p, ms, msg) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  }

  async function downloadCsv() {
    await ready;
    const { ref, get, query, orderByChild, limitToLast } = fb.m;
    const snap = await get(query(ref(fb.db, path('events')), orderByChild('ts'), limitToLast(5000)));
    const lines = ['เวลาปิดวาล์ว,เปิดนาน (วินาที),ความขุ่นตอนปิด (NTU),สูงสุด (NTU),เหตุผล'];
    snap.forEach((c) => {
      const e = c.val();
      if (e.type !== 'valve_close') return;
      lines.push([new Date(e.ts).toLocaleString('th-TH'), e.dur_s ?? '', e.ntu ?? '', e.peak_ntu ?? '', REASON_TH[e.reason] || e.reason].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    });
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv' }));
    const a = el('a', { href: url, download: `aquaguard-blowdowns-${dayKey(now())}.csv` }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------------------------------------------------------------- ตอบ /api/... แทนเซิร์ฟเวอร์
  async function route(method, url, body) {
    await ready;
    const u = new URL(url, location.href), p = u.pathname, q = u.searchParams;
    if (p === '/api/status') return status();
    if (p === '/api/readings') return readings(+q.get('minutes') || 60);
    if (p === '/api/events') return events(+q.get('limit') || 40);
    if (p === '/api/stats/daily') return statsDaily(+q.get('days') || 30);
    if (p === '/api/stats/monthly') return statsMonthly(q.get('year') || dayKey(now()).slice(0, 4));
    if (p === '/api/stats/yearly') return statsYearly();
    if (p === '/api/config' && method === 'PUT') return putConfig(body || {});
    if (p === '/api/calibrate' && method === 'POST') return calibrate();
    if (p === '/api/line/recipients' && method === 'GET') { needAdmin(); return recipients(); }
    if (p === '/api/line/recipients' && method === 'POST') return addRecipient(body?.id, body?.name);
    if (p.startsWith('/api/line/recipients/') && method === 'DELETE') return removeRecipient(decodeURIComponent(p.slice(21)));
    if (p === '/api/line/test' && method === 'POST') return lineTest();
    const e = new Error('not found'); e.status = 404; throw e;
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, opts);
    const json = (data, st = 200) => new Response(JSON.stringify(data), { status: st, headers: { 'Content-Type': 'application/json' } });
    try {
      return json(await route((opts.method || 'GET').toUpperCase(), url, opts.body ? JSON.parse(opts.body) : null));
    } catch (e) {
      const st = e.status || (/permission/i.test(e.message) ? 403 : 500);
      return json({ error: /permission/i.test(e.message) ? 'ไม่มีสิทธิ์ (ตรวจกฎฐานข้อมูล)' : e.message }, st === 401 ? 403 : st);
    }
  };

  window.AquaGuardFirebase = { state: S, signOut: () => fb && fb.m.signOut(fb.auth) };
  document.addEventListener('DOMContentLoaded', () => { decorate(); init(); });
})();
