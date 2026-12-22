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

  const S = { user: null, isAdmin: false, visitor: false, publicView: null, status: null, ctrl: null, hub: null, events: [], daily: {}, offset: 0, live: [] };
  let fb = null;                                 // { db, auth, m: ฟังก์ชันจาก SDK }
  let unsub = [];
  let readyResolve; let ready = new Promise((r) => (readyResolve = r));

  const now = () => Date.now() + S.offset;      // เวลาตามเซิร์ฟเวอร์ Firebase
  const dayKey = (ms) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);   // วันที่ตามเวลาไทย
  const path = (p) => `devices/${DEV}/${p}`;
  const r1 = (v) => (v == null ? null : +(+v).toFixed(1));
  // ผู้ดูแลระบบเพิ่มด้วยอีเมล: คีย์ใน admin_invites = อีเมลตัวเล็ก แทน "." ด้วย "," (Firebase ห้ามใช้ "." ในคีย์)
  const emailKey = (e) => String(e || '').trim().toLowerCase().replace(/\./g, ',');
  const EMAIL_RE = /^[^@\s#$\[\]\/]+@[^@\s#$\[\]\/]+\.[^@\s#$\[\]\/]+$/;
  const INVITE_DAYS = 7;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // ผู้เข้าชม (ไม่ต้องล็อกอิน): อ่านได้เฉพาะค่าที่กฎฐานข้อมูลเปิดไว้เมื่อผู้ดูแลเปิด devices/<id>/public_view
  const PUBLIC_CTRL = ['threshold_ntu', 'open_delay_s', 'close_delay_s', 'max_open_s', 'clean_voltage', 'mode'];
  const VISIT_MIN = 1440;                        // ผู้เข้าชมดูกราฟย้อนหลังได้ 24 ชม.
  const VISIT_ROWS = 4500;                       // กฎ: ผู้เข้าชมดึงประวัติได้ครั้งละไม่เกิน 4500 จุด (บันทึกทุก 20 วิ ≈ 25 ชม.)
  let pvKnown; const pvReady = new Promise((r) => (pvKnown = r));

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
  .fb-mgmt li button.ok{background:rgba(52,199,89,.25);border-color:rgba(52,199,89,.5)}
  .fb-links{display:flex;justify-content:space-between;gap:4px 12px;flex-wrap:wrap}
  .fb-link{background:none;border:0;padding:6px 0;font:inherit;font-size:14px;color:#a9d4ff;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
  .fb-ok{color:#8ff0b0;font-size:14px}
  .fb-card .fb-mail{font-weight:600;overflow-wrap:anywhere}
  .fb-tag{flex:none;font-size:12px;padding:2px 8px;border-radius:999px;background:rgba(52,199,89,.25)}
  .fb-mgmt li small{display:block;opacity:.75;font-size:12px}
  .fb-mgmt li .fb-tag{flex:none}
  .fb-mgmt li.fb-inv{flex-wrap:wrap}.fb-mgmt li.fb-inv>span{flex:1 1 100%}
  .fb-card .fb-visit-btn{display:flex;align-items:center;gap:8px}
  .fb-visit{border-radius:20px!important;padding:10px 12px 10px 16px;gap:10px;font-size:15px;line-height:1.35;box-shadow:var(--elev),inset 4px 0 0 var(--accent,#5ac8fa)!important}
  .fb-visit .ic{color:var(--accent,#5ac8fa)!important;flex:none}
  .fb-visit>span{flex:1 1 0;min-width:0}
  .fb-visit>span small{display:block;opacity:.7;font-size:13px}
  .fb-visit button{flex:none;font:inherit;font-size:14px;padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.1);color:inherit;cursor:pointer;white-space:nowrap}
  body:not(.fb-visitor) #fbVisitBar{display:none}
  body.fb-visitor #btnSettings,body.fb-visitor .mode-switch,body.fb-visitor .mode-switch+p,
  body.fb-visitor #iLine,body.fb-visitor #iSum,body.fb-visitor #fbHub,body.fb-visitor #fbUser{display:none!important}
  body.fb-visitor .fb-pubrow{display:none!important}
  .fb-switch{display:flex!important;flex-direction:row!important;align-items:center;gap:10px;font-size:15px!important}
  .fb-switch input{width:22px;height:22px;accent-color:#34c759}
  .fb-btnrow{display:flex;flex-wrap:wrap;gap:8px}
  .fb-qr{width:min(420px,94vw)}
  .fb-qr .fb-qrbox{display:grid;place-items:center;padding:14px;border-radius:20px;background:#fff;margin:12px auto 10px;width:min(300px,100%)}
  .fb-qr canvas{width:100%;height:auto;image-rendering:pixelated;display:block}
  .fb-qr .fb-url{font-size:14px;text-align:center;overflow-wrap:anywhere;margin:0 0 6px}
  .fb-qr .fb-warn{color:#ffcf6e;font-size:14px;margin:8px 0 0}
  .fb-qr .fb-btnrow{flex-direction:column;margin-top:12px}.fb-qr .fb-btnrow .btn{justify-content:center}`;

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
      el('label', {}, 'อีเมล', email), el('label', {}, 'รหัสผ่าน', pw), err, btn,
      visitButton(),
      el('div', { class: 'fb-links' },
        el('button', { type: 'button', class: 'fb-link', id: 'fbGoRegister', onclick: () => showGate(registerForm(email.value.trim())) }, 'ลงทะเบียนผู้ดูแล (ได้รับเชิญทางอีเมล)'),
        el('button', { type: 'button', class: 'fb-link', id: 'fbForgot', onclick: async () => {
          err.className = 'fb-err';
          if (!EMAIL_RE.test(email.value.trim())) { err.textContent = 'ใส่อีเมลของบัญชีก่อน แล้วกด "ลืมรหัสผ่าน"'; return; }
          try {
            await fb.m.sendPasswordResetEmail(fb.auth, email.value.trim());
            err.className = 'fb-ok'; err.textContent = `ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email.value.trim()} แล้ว (ถ้ามีบัญชีนี้) — ดูในโฟลเดอร์สแปมด้วย`;
          } catch (x) { err.textContent = authMsg(x); }
        } }, 'ลืมรหัสผ่าน')));
    form.onsubmit = async (e) => {
      e.preventDefault(); err.className = 'fb-err'; err.textContent = ''; btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ…';
      try { await fb.m.signInWithEmailAndPassword(fb.auth, email.value.trim(), pw.value); }
      catch (x) { err.textContent = authMsg(x); btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ'; }
    };
    return [form];
  }

  // ปุ่ม "เข้าชมสถานะ" ในหน้าเข้าสู่ระบบ — แสดงเฉพาะเมื่อผู้ดูแลเปิดการเข้าชมสาธารณะ
  function visitButton() {
    const b = el('button', { type: 'button', class: 'btn btn-glass fb-visit-btn', id: 'fbVisit', onclick: () => enterVisitor() }, 'เข้าชมสถานะ (ไม่ต้องล็อกอิน)');
    b.hidden = S.publicView !== true;
    return b;
  }
  function visitClosedCard() {
    const card = messageCard('ยังไม่เปิดให้เข้าชม', 'ผู้ดูแลระบบยังไม่ได้เปิดการเข้าชมสาธารณะ (หรือปิดไปแล้ว) — ติดต่อผู้ดูแล หรือเข้าสู่ระบบด้วยบัญชีผู้ดูแล');
    card[0].append(el('button', { class: 'btn btn-primary', type: 'button', id: 'fbGoLogin', onclick: () => showGate(loginForm()) }, 'เข้าสู่ระบบผู้ดูแล'));
    return card;
  }

  // ลงทะเบียนผู้ดูแลด้วยอีเมลที่ได้รับเชิญ → สร้างบัญชี → ยืนยันอีเมล → ได้สิทธิ์อัตโนมัติ (onUser)
  function registerForm(prefill = '') {
    const email = el('input', { type: 'email', name: 'email', autocomplete: 'username', required: '', inputmode: 'email' });
    email.value = prefill;
    const pw = el('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', required: '', minlength: '8' });
    const pw2 = el('input', { type: 'password', name: 'confirm-password', autocomplete: 'new-password', required: '', minlength: '8' });
    const err = el('p', { class: 'fb-err', role: 'alert' });
    const btn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'ลงทะเบียน');
    const form = el('form', { class: 'fb-card glass', id: 'fbRegister' },
      logoImg(),
      el('h2', {}, 'ลงทะเบียนผู้ดูแลระบบ'),
      el('p', { class: 'muted small' }, `ใช้อีเมลที่ผู้ดูแลเพิ่มไว้ใน ตั้งค่า → ผู้ดูแลระบบ (คำเชิญมีอายุ ${INVITE_DAYS} วัน) · ระบบจะส่งลิงก์ยืนยันไปที่อีเมลนี้`),
      el('label', {}, 'อีเมลที่ได้รับเชิญ', email), el('label', {}, 'ตั้งรหัสผ่าน (อย่างน้อย 8 ตัว)', pw), el('label', {}, 'ยืนยันรหัสผ่าน', pw2), err, btn,
      el('div', { class: 'fb-links' }, el('button', { type: 'button', class: 'fb-link', onclick: () => showGate(loginForm()) }, '← กลับไปหน้าเข้าสู่ระบบ')));
    form.onsubmit = async (e) => {
      e.preventDefault(); err.textContent = '';
      const em = email.value.trim();
      if (!EMAIL_RE.test(em)) { err.textContent = 'รูปแบบอีเมลไม่ถูกต้อง'; return; }
      if (em.toLowerCase().endsWith(DEVICE_DOMAIN)) { err.textContent = 'อีเมลนี้สงวนไว้สำหรับบอร์ด'; return; }
      if (pw.value.length < 8) { err.textContent = 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร'; return; }
      if (pw.value !== pw2.value) { err.textContent = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'; return; }
      btn.disabled = true; btn.textContent = 'กำลังลงทะเบียน…';
      try { S.justRegistered = true; await fb.m.createUserWithEmailAndPassword(fb.auth, em, pw.value); }
      catch (x) {
        S.justRegistered = false;
        const c = x?.code || '';
        err.textContent = /email-already-in-use/.test(c) ? 'อีเมลนี้มีบัญชีอยู่แล้ว — กลับไปหน้าเข้าสู่ระบบแล้วล็อกอินด้วยรหัสเดิม (ได้รับเชิญแล้วจะได้สิทธิ์อัตโนมัติ · ลืมรหัสกด "ลืมรหัสผ่าน")'
          : /weak-password/.test(c) ? 'รหัสผ่านง่ายเกินไป'
          : /admin-restricted/.test(c) ? 'ระบบปิดการสมัครเองไว้ — ให้ผู้ดูแลเปิด Firebase → Authentication → Settings → Enable create (sign-up) หรือสร้างบัญชีให้ที่แท็บ Users แล้วล็อกอินตามปกติ'
          : /operation-not-allowed/.test(c) ? 'โปรเจกต์ Firebase ยังไม่เปิดการล็อกอินด้วยอีเมล (Authentication → Sign-in method → Email/Password)'
          : authMsg(x);
        btn.disabled = false; btn.textContent = 'ลงทะเบียน';
      }
    };
    return [form];
  }

  // ยืนยันอีเมล (กันคนอื่นใช้อีเมลที่ได้รับเชิญแทนเจ้าของจริง)
  function verifyCard(user, autoSent) {
    const msg = el('p', { class: autoSent ? 'fb-ok' : 'fb-err', role: 'status' }, autoSent ? 'ส่งลิงก์ยืนยันแล้ว' : '');
    const done = el('button', { class: 'btn btn-primary', type: 'button', id: 'fbVerified' }, 'ยืนยันแล้ว — เข้าสู่ระบบ');
    done.onclick = async () => {
      msg.className = 'fb-err'; msg.textContent = ''; done.disabled = true;
      try {
        await fb.m.reload(user);
        if (!user.emailVerified) { msg.textContent = 'ยังไม่ได้ยืนยัน — เปิดลิงก์ในอีเมลก่อน แล้วกดอีกครั้ง'; done.disabled = false; return; }
        await onUser(user);
      } catch (x) { msg.textContent = authMsg(x); done.disabled = false; }
    };
    const resend = el('button', { class: 'btn btn-glass', type: 'button', id: 'fbResend', onclick: async () => {
      try { await sendVerify(user); msg.className = 'fb-ok'; msg.textContent = 'ส่งลิงก์ยืนยันอีกครั้งแล้ว'; }
      catch (x) { msg.className = 'fb-err'; msg.textContent = /too-many/.test(x?.code || '') ? 'ส่งถี่เกินไป — รอสักครู่แล้วลองใหม่' : authMsg(x); }
    } }, 'ส่งลิงก์อีกครั้ง');
    return [el('div', { class: 'fb-card glass', id: 'fbVerify' }, logoImg(), el('h2', {}, 'ยืนยันอีเมล'),
      el('p', { class: 'muted small' }, 'ระบบส่งลิงก์ยืนยันไปที่'), el('p', { class: 'fb-mail' }, user.email),
      el('p', { class: 'muted small' }, 'เปิดอีเมล (ดูในโฟลเดอร์สแปมด้วย) กดลิงก์ยืนยัน แล้วกลับมากดปุ่มด้านล่าง — ถ้าอีเมลนี้ได้รับเชิญเป็นผู้ดูแล ระบบจะให้สิทธิ์ทันที'),
      msg, done, resend,
      el('button', { class: 'btn btn-glass', type: 'button', onclick: () => fb.m.signOut(fb.auth) }, 'ออกจากระบบ'))];
  }
  async function sendVerify(user) {
    await fb.m.sendEmailVerification(user);
    sessionStorage.setItem('aqVerify:' + user.uid, String(Date.now()));
  }

  // รับคำเชิญ: เพิ่มตัวเองใน admins + ลบคำเชิญ + บันทึกอีเมล (กฎฐานข้อมูลตรวจว่ามีคำเชิญของอีเมลที่ยืนยันแล้ว)
  async function claimInvite(user) {
    const { ref, get, update, serverTimestamp } = fb.m;
    const key = emailKey(user.email);
    try { await user.getIdToken(true); } catch { /* ใช้ token เดิม */ }
    for (let i = 0; i < 4; i++) {                 // รอให้ฐานข้อมูลได้ token ใหม่ (email_verified)
      try {
        const inv = (await get(ref(fb.db, `admin_invites/${key}`))).val();
        if (!inv) return 'none';
        if (!(inv.ts > Date.now() - INVITE_DAYS * 86400e3)) return 'expired';
        await update(ref(fb.db), { [`admins/${user.uid}`]: true, [`admin_invites/${key}`]: null,
          [`admin_profiles/${user.uid}`]: { email: user.email, ts: serverTimestamp(), invited_by: String(inv.by || '') } });
        return 'ok';
      } catch { await sleep(700 * (i + 1)); }
    }
    return 'none';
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
    // แถบโหมดผู้เข้าชม (แสดงเฉพาะเมื่อ body มีคลาส fb-visitor)
    const banner = document.getElementById('alertBanner');
    if (banner) {
      banner.before(el('div', { class: 'banner glass fb-visit', id: 'fbVisitBar', role: 'status' },
        window.icon ? window.icon('info', 'ic ic-lg') : '',
        el('span', {}, 'โหมดผู้เข้าชม', el('small', {}, 'ดูได้อย่างเดียว · สั่งงานระบบไม่ได้')),
        el('button', { type: 'button', id: 'fbVisitLogin', onclick: () => { leaveVisitor(); showGate(loginForm()); } }, 'เข้าสู่ระบบ')));
    }
    // แถวข้อมูล LINE / Apps Script ไม่แสดงต่อผู้เข้าชม
    for (const id of ['iLine', 'iSum', 'fbHub']) document.getElementById(id)?.parentElement?.classList.add('fb-pubrow');
    // ผู้ดูแลระบบ: เชิญด้วยอีเมล (ในหน้าตั้งค่า ก่อนส่วนคาลิเบรต)
    const calib = document.getElementById('btnCalib')?.closest('fieldset');
    if (calib) {
      const on = el('input', { type: 'checkbox', id: 'fbPublicOn' });
      on.onchange = async () => {
        try { await setPublicView(on.checked); window.toast?.(on.checked ? 'เปิดการเข้าชมสาธารณะแล้ว — กด "คัดลอกลิงก์ผู้เข้าชม" ส่งให้ผู้ที่ต้องการดู' : 'ปิดการเข้าชมสาธารณะแล้ว'); }
        catch (x) { on.checked = S.publicView === true; window.toast?.(x.message); }
      };
      calib.before(el('fieldset', { id: 'fbPublic' }, el('legend', {}, 'ผู้เข้าชม (ดูได้อย่างเดียว)'),
        el('p', { class: 'muted small' }, 'เปิดแล้วทุกคนที่มีลิงก์ดูสถานะ แผนผัง กราฟ สถิติ และเหตุการณ์ได้โดยไม่ต้องล็อกอิน · สั่งวาล์ว เปลี่ยนโหมด และเปิดหน้าตั้งค่าไม่ได้ · ไม่เห็นข้อมูล LINE และรายชื่อผู้ดูแล · ปิดเมื่อไรผู้เข้าชมถูกตัดออกทันที'),
        el('label', { class: 'fb-switch' }, on, 'เปิดให้เข้าชมสาธารณะ'),
        el('p', { class: 'muted small', id: 'fbPublicStat' }, ''),
        el('div', { class: 'fb-btnrow' },
          el('button', { type: 'button', class: 'btn btn-glass', id: 'fbPublicCopy', onclick: copyVisitLink }, 'คัดลอกลิงก์ผู้เข้าชม'),
          el('button', { type: 'button', class: 'btn btn-glass', id: 'fbPublicQr', onclick: showQr }, 'แสดงคิวอาร์โค้ด'))));
      const mail = el('input', { type: 'email', id: 'fbAdminEmail', placeholder: 'อีเมลผู้ดูแลคนใหม่', autocomplete: 'off', inputmode: 'email', spellcheck: 'false' });
      const add = el('button', { type: 'button', class: 'btn btn-glass', id: 'fbAdminAdd' }, 'เพิ่มผู้ดูแล');
      const go = async () => {
        try { const em = await inviteAdmin(mail.value); mail.value = ''; window.toast?.(`เชิญ ${em} แล้ว — กด "คัดลอกคำเชิญ" ส่งให้เขา`); }
        catch (x) { window.toast?.(x.message); }
      };
      add.onclick = go;
      mail.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      calib.before(el('fieldset', { id: 'fbAdmins' }, el('legend', {}, 'ผู้ดูแลระบบ (เข้าเว็บนี้)'),
        el('p', { class: 'muted small' }, `เพิ่มด้วยอีเมล → ผู้ได้รับเชิญเปิดเว็บนี้ กด "ลงทะเบียนผู้ดูแล" ใช้อีเมลนั้น แล้วกดลิงก์ยืนยันในอีเมล → ได้สิทธิ์ทันที (คำเชิญมีอายุ ${INVITE_DAYS} วัน · ถ้ามีบัญชีอยู่แล้วแค่ล็อกอินตามปกติ)`),
        el('div', { class: 'fb-addrecip' }, mail, add), el('div', { class: 'fb-mgmt', id: 'fbAdminList' })));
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
      auth.languageCode = 'th';                                    // อีเมลยืนยัน/ตั้งรหัสผ่านใหม่เป็นภาษาไทย
    } catch (x) {
      showGate(messageCard('โหลด Firebase ไม่สำเร็จ', `ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่ (${x.message || x})`));
      return;
    }
    fb.auth = auth; fb.db = db;
    const { ref, onValue } = fb.m;
    onValue(ref(db, '.info/serverTimeOffset'), (s) => { S.offset = s.val() || 0; });
    // สวิตช์การเข้าชมสาธารณะ: ใครก็อ่านได้ (เพื่อแสดงปุ่ม "เข้าชมสถานะ") แต่ผู้ดูแลเท่านั้นที่แก้ได้
    onValue(ref(db, path('public_view')), (s) => { S.publicView = s.val() === true; pvKnown(); publicViewChanged(); },
      () => { S.publicView = false; pvKnown(); publicViewChanged(); });
    fb.m.onAuthStateChanged(auth, onUser);
  }

  function resetData() {
    unsub.forEach((u) => u()); unsub = [];
    S.admins = {}; S.admin_profiles = null; S.admin_invites = {};
    S.isAdmin = false; S.visitor = false; S.status = null; S.ctrl = null; S.hub = null; S.mgmt = {}; S.events = []; S.daily = {}; S.live = [];
    hist.from = Infinity; hist.rows = []; hist.lastTs = 0; hist.at = 0;
    document.body.classList.remove('fb-visitor');
  }

  async function onUser(user) {
    resetData();
    S.user = user;
    const who = document.getElementById('fbUser');
    if (!user) {
      if (who) who.hidden = true;
      ready = new Promise((r) => (readyResolve = r));
      // ลิงก์ผู้เข้าชม (?view) → เข้าโหมดดูอย่างเดียวทันที
      if (new URLSearchParams(location.search).has('view')) enterVisitor();
      else showGate(loginForm());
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
      if (!user.emailVerified) {
        // ยังไม่ยืนยันอีเมล → ส่งลิงก์ให้อัตโนมัติ (ครั้งเดียวต่อการเปิดหน้า) แล้วรอผู้ใช้กดยืนยัน
        let sent = false;
        if (S.justRegistered || !sessionStorage.getItem('aqVerify:' + user.uid)) { try { await sendVerify(user); sent = true; } catch { /* ให้กดส่งเอง */ } }
        S.justRegistered = false;
        if (fb.auth.currentUser !== user) return;
        showGate(verifyCard(user, sent));
        return;
      }
      const r = await claimInvite(user);
      if (fb.auth.currentUser !== user) return;
      if (r !== 'ok') {
        const why = r === 'expired' ? `คำเชิญของ ${user.email} หมดอายุแล้ว (เกิน ${INVITE_DAYS} วัน)` : `${user.email} ยังไม่ได้รับเชิญเป็นผู้ดูแลระบบ`;
        const card = messageCard('บัญชีนี้ยังไม่มีสิทธิ์', `${why} — ให้ผู้ดูแลเปิด ตั้งค่า → ผู้ดูแลระบบ → เพิ่มอีเมลนี้ แล้วกด "ลองอีกครั้ง"`, true);
        card[0].lastChild.before(el('button', { class: 'btn btn-primary', type: 'button', id: 'fbRetry', onclick: () => onUser(user) }, 'ลองอีกครั้ง'));
        showGate(card);
        return;
      }
      S.isAdmin = true;
      setTimeout(() => window.toast?.('ได้รับสิทธิ์ผู้ดูแลระบบแล้ว'), 800);
    }
    hideGate();
    subscribe();
  }

  // ---------------------------------------------------------------- ผู้เข้าชม (ดูได้อย่างเดียว ไม่ต้องล็อกอิน)
  async function enterVisitor() {
    await pvReady;
    if (S.user) return;                                       // ล็อกอินอยู่แล้ว → ใช้สิทธิ์ของบัญชีนั้น
    if (S.publicView !== true) { showGate(visitClosedCard()); return; }
    resetData();
    S.visitor = true;
    document.body.classList.add('fb-visitor');
    hideGate();
    subscribe();
  }
  function leaveVisitor() {
    if (!S.visitor) return;
    resetData();
    ready = new Promise((r) => (readyResolve = r));
  }
  function publicViewChanged() {
    const b = document.getElementById('fbVisit');
    if (b) b.hidden = S.publicView !== true;
    if (S.visitor && S.publicView !== true) { leaveVisitor(); showGate(visitClosedCard()); }
    const on = document.getElementById('fbPublicOn'), stat = document.getElementById('fbPublicStat');
    if (on) on.checked = S.publicView === true;
    if (stat) stat.textContent = S.publicView ? `สถานะ: เปิดอยู่ · ลิงก์ ${visitUrl()}` : 'สถานะ: ปิดอยู่ (เฉพาะผู้ดูแลที่ล็อกอินเท่านั้นที่เห็นข้อมูล)';
  }
  async function setPublicView(v) {
    needAdmin();
    const { ref, set } = fb.m;
    await withTimeout(set(ref(fb.db, path('public_view')), !!v), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต หรือวางกฎฐานข้อมูลรุ่นใหม่');
  }
  const visitUrl = () => `${location.origin}${location.pathname}?view`;
  async function copyVisitLink() {
    const url = visitUrl();
    if (S.publicView !== true) window.toast?.('ยังปิดการเข้าชมอยู่ — เปิดสวิตช์ก่อน ไม่งั้นลิงก์จะใช้ไม่ได้');
    try { await navigator.clipboard.writeText(url); if (S.publicView === true) window.toast?.('คัดลอกลิงก์ผู้เข้าชมแล้ว'); }
    catch { if (navigator.share) navigator.share({ url }).catch(() => {}); else window.prompt('คัดลอกลิงก์นี้ส่งให้ผู้เข้าชม', url); }
  }

  // ---------------------------------------------------------------- คิวอาร์โค้ดลิงก์ผู้เข้าชม
  // วาดคิวอาร์ลง canvas (ขอบขาว 4 ช่องตามมาตรฐาน) — ใช้ qrcode-generator ที่ฝังไว้ใน index.html
  function qrCanvas(text, px) {
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), quiet = 4, cell = Math.max(1, Math.floor(px / (n + quiet * 2)));
    const c = document.createElement('canvas'); c.width = c.height = cell * (n + quiet * 2);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#0b1b33';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + quiet) * cell, (r + quiet) * cell, cell, cell);
    return c;
  }
  function saveCanvas(c, name) {
    c.toBlob((b) => {
      const url = URL.createObjectURL(b), a = el('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    }, 'image/png');
  }
  const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  // ป้าย A4 (1240×1754 px = 150 dpi) สำหรับพิมพ์ติดหน้างาน
  async function posterCanvas(url) {
    const W = 1240, H = 1754, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), F = '"Noto Sans Thai", "Sarabun", "Leelawadee UI", Tahoma, sans-serif';
    await document.fonts?.ready;
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b2a55'); bg.addColorStop(1, '#0d4c8c');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const logo = await loadImg(window.AQ_LOGO || 'logo.jpg');
    if (logo) {
      g.save(); g.beginPath(); g.arc(W / 2, 210, 120, 0, Math.PI * 2); g.closePath(); g.fillStyle = '#fff'; g.fill(); g.clip();
      g.drawImage(logo, W / 2 - 120, 90, 240, 240); g.restore();
      g.lineWidth = 8; g.strokeStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(W / 2, 210, 120, 0, Math.PI * 2); g.stroke();
    }
    g.fillStyle = '#fff'; g.font = `700 96px ${F}`; g.fillText('AquaGuard', W / 2, 440);
    g.font = `400 46px ${F}`; g.fillStyle = 'rgba(255,255,255,.88)'; g.fillText('ระบบตรวจวัดความขุ่นน้ำ & ควบคุมวาล์วอัตโนมัติ', W / 2, 515);
    // กรอบขาวใส่คิวอาร์
    const box = 820, bx = (W - box) / 2, by = 580;
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect ? g.roundRect(bx, by, box, box, 48) : g.rect(bx, by, box, box); g.fill();
    const qc = qrCanvas(url, box - 40);
    g.imageSmoothingEnabled = false; g.drawImage(qc, bx + (box - qc.width) / 2, by + (box - qc.height) / 2);
    g.fillStyle = '#fff'; g.font = `700 64px ${F}`; g.fillText('สแกนเพื่อดูคุณภาพน้ำ', W / 2, 1530);
    g.font = `400 40px ${F}`; g.fillStyle = 'rgba(255,255,255,.88)';
    g.fillText('ค่าความขุ่น (NTU) · สถานะวาล์ว · กราฟย้อนหลังแบบเรียลไทม์', W / 2, 1600);
    g.font = `400 32px ${F}`; g.fillStyle = 'rgba(255,255,255,.7)';
    g.fillText(`ดูได้อย่างเดียว ไม่ต้องล็อกอิน · ${url.replace(/^https?:\/\//, '')}`, W / 2, 1670, W - 120);
    return c;
  }
  let qrDlg;
  function showQr() {
    if (!window.qrcode) { window.toast?.('โหลดตัวสร้างคิวอาร์โค้ดไม่สำเร็จ'); return; }
    const url = visitUrl();
    if (!qrDlg) { qrDlg = el('dialog', { class: 'dialog glass fb-qr', id: 'fbQrDlg', 'aria-labelledby': 'fbQrTitle' }); document.body.append(qrDlg); }
    const warn = S.publicView === true ? '' : el('p', { class: 'fb-warn', role: 'alert' }, 'ยังปิดการเข้าชมอยู่ — ติ๊ก "เปิดให้เข้าชมสาธารณะ" ก่อน ไม่งั้นสแกนแล้วจะดูไม่ได้');
    const close = () => qrDlg.close();
    qrDlg.replaceChildren(
      el('div', { class: 'card-head' }, el('h2', { id: 'fbQrTitle' }, 'คิวอาร์โค้ดผู้เข้าชม'),
        el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'ปิด', onclick: close }, '✕')),
      el('p', { class: 'muted small' }, 'ให้ผู้เข้าชมสแกนด้วยกล้องมือถือ → เปิดหน้าดูสถานะได้ทันที (ดูได้อย่างเดียว)'),
      warn,
      el('div', { class: 'fb-qrbox' }, qrCanvas(url, 600)),
      el('p', { class: 'fb-url muted', id: 'fbQrUrl' }, url),
      el('div', { class: 'fb-btnrow' },
        el('button', { type: 'button', class: 'btn btn-primary', id: 'fbQrPng', onclick: () => saveCanvas(qrCanvas(url, 1024), 'aquaguard-qr-visitor.png') }, 'ดาวน์โหลดคิวอาร์ (PNG)'),
        el('button', { type: 'button', class: 'btn btn-glass', id: 'fbQrPoster', onclick: async () => saveCanvas(await posterCanvas(url), 'aquaguard-qr-poster-A4.png') }, 'ดาวน์โหลดป้าย A4 สำหรับพิมพ์'),
        el('button', { type: 'button', class: 'btn btn-glass', onclick: close }, 'ปิด')));
    qrDlg.showModal();
  }

  function subscribe() {
    const { ref, onValue, query, orderByChild, limitToLast } = fb.m;
    const got = new Set();
    const mark = (k) => { got.add(k); if (got.size >= 3) readyResolve(); };
    setTimeout(readyResolve, 6000);
    const sub = (q, k, fn) => unsub.push(onValue(q, (s) => { fn(s); mark(k); }, (e) => { if (S.visitor) visitDenied(); else console.warn(k, e); mark(k); }));
    // ผู้เข้าชมถูกปฏิเสธ (ผู้ดูแลปิดการเข้าชม / ยังไม่ได้วางกฎรุ่นใหม่) → กลับหน้าแจ้ง
    const visitDenied = () => { if (S.visitor) setTimeout(() => { if (S.visitor) { leaveVisitor(); showGate(visitClosedCard()); } }, 0); };
    sub(ref(fb.db, path('status')), 'status', (s) => {
      S.status = s.val();
      const st = S.status;
      if (st && typeof st.ts === 'number' && (!S.live.length || S.live[S.live.length - 1].ts < st.ts)) {
        S.live.push({ ts: st.ts, ntu: st.sensor_fault ? 0 : st.ntu, valve: st.valve ? 1 : 0 });
        while (S.live.length && S.live[0].ts < now() - 3 * 3600e3) S.live.shift();
      }
    });
    if (S.visitor) {
      // ผู้เข้าชมอ่าน ctrl ทั้งก้อนไม่ได้ (มีรายชื่อผู้รับ LINE) → อ่านเฉพาะค่าที่ใช้แสดงผล
      S.ctrl = {};
      for (const k of PUBLIC_CTRL) {
        unsub.push(onValue(ref(fb.db, path(`ctrl/${k}`)), (s) => {
          const c = { ...S.ctrl }; if (s.val() == null) delete c[k]; else c[k] = s.val(); S.ctrl = c; mark('ctrl');
        }, () => { mark('ctrl'); visitDenied(); }));
      }
    } else {
      sub(ref(fb.db, path('ctrl')), 'ctrl', (s) => { S.ctrl = s.val(); });
    }
    sub(ref(fb.db, path('daily')), 'daily', (s) => { S.daily = s.val() || {}; });
    if (!S.visitor) {
      unsub.push(onValue(ref(fb.db, path('hub')), (s) => { S.hub = s.val(); }, () => {}));
      unsub.push(onValue(ref(fb.db, path('line_mgmt')), (s) => { S.mgmt = s.val() || {}; renderMgmt(); }, () => {}));
    }
    if (S.isAdmin) {
      publicViewChanged();
      for (const k of ['admins', 'admin_profiles', 'admin_invites'])
        unsub.push(onValue(ref(fb.db, k), (s) => { S[k] = s.val() || {}; renderAdmins(); if (k === 'admin_profiles') saveProfile(); }, () => {}));
    }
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
    const { ref, get, query, orderByChild, startAt, limitToLast } = fb.m;
    if (S.visitor) minutes = Math.min(minutes, VISIT_MIN);
    const from = now() - minutes * 60000;
    const load = async (start, end) => {
      const q = [ref(fb.db, path('history')), orderByChild('ts'), startAt(start)];
      if (S.visitor) q.push(limitToLast(VISIT_ROWS));         // ตรงกับกฎของผู้เข้าชม (ประหยัดโควตาดาวน์โหลด)
      const snap = await get(query(...q));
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
  function needAdmin() {
    if (!S.isAdmin) { const e = new Error(S.visitor ? 'โหมดผู้เข้าชม — ดูได้อย่างเดียว (เข้าสู่ระบบผู้ดูแลเพื่อสั่งงาน)' : 'บัญชีนี้ไม่มีสิทธิ์สั่งงาน'); e.status = 403; throw e; }
  }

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

  // ---------------------------------------------------------------- ผู้ดูแลระบบ (เพิ่มด้วยอีเมล)
  function saveProfile() {
    const u = S.user, p = S.admin_profiles;
    if (!u || !S.isAdmin || !p || (p[u.uid] && p[u.uid].email === u.email)) return;
    const { ref, set, serverTimestamp } = fb.m;
    set(ref(fb.db, `admin_profiles/${u.uid}`), { email: u.email, ts: serverTimestamp() }).catch(() => {});
  }
  async function inviteAdmin(raw) {
    needAdmin();
    const email = String(raw || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 100) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
    if (email.endsWith(DEVICE_DOMAIN)) throw new Error('อีเมลนี้สงวนไว้สำหรับบอร์ด');
    if (Object.values(S.admin_profiles || {}).some((p) => String(p.email).toLowerCase() === email)) throw new Error('อีเมลนี้เป็นผู้ดูแลอยู่แล้ว');
    if (Object.keys(S.admin_invites || {}).length >= 20 && !(S.admin_invites || {})[emailKey(email)]) throw new Error('คำเชิญค้างครบ 20 รายการ — ยกเลิกบางรายการก่อน');
    const { ref, set, serverTimestamp } = fb.m;
    await withTimeout(set(ref(fb.db, `admin_invites/${emailKey(email)}`), { email, by: S.user.uid, ts: serverTimestamp() }), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
    return email;
  }
  async function removeAdmin(uid) {
    needAdmin();
    if (uid === S.user.uid) throw new Error('ถอนสิทธิ์ตัวเองไม่ได้ — ให้ผู้ดูแลคนอื่นทำ');
    const { ref, update } = fb.m;
    await withTimeout(update(ref(fb.db), { [`admins/${uid}`]: null, [`admin_profiles/${uid}`]: null }), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
  }
  async function revokeInvite(key) {
    needAdmin();
    const { ref, remove } = fb.m;
    await withTimeout(remove(ref(fb.db, `admin_invites/${key}`)), 10000, 'บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ต');
  }
  const siteUrl = () => location.origin + location.pathname;
  function inviteText(email) {
    return `คุณได้รับเชิญเป็นผู้ดูแลระบบ AquaGuard\n1) เปิด ${siteUrl()}\n2) กด "ลงทะเบียนผู้ดูแล" แล้วใช้อีเมล ${email}\n3) กดลิงก์ยืนยันในอีเมลภายใน ${INVITE_DAYS} วัน`;
  }
  async function copyInvite(email) {
    const text = inviteText(email);
    try { await navigator.clipboard.writeText(text); window.toast?.('คัดลอกข้อความเชิญแล้ว — ส่งทาง LINE/อีเมลให้ผู้ได้รับเชิญ'); }
    catch { if (navigator.share) navigator.share({ text }).catch(() => {}); else window.prompt('คัดลอกข้อความนี้ส่งให้ผู้ได้รับเชิญ', text); }
  }
  function renderAdmins() {
    const box = document.getElementById('fbAdminList');
    if (!box || !S.isAdmin) return;
    const adm = S.admins || {}, prof = S.admin_profiles || {}, inv = S.admin_invites || {};
    const act = (label, cls, fn) => el('button', { type: 'button', class: cls || '', onclick: async () => { try { await fn(); } catch (x) { window.toast?.(x.message); } } }, label);
    const fmtD = (ms) => new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
    const uids = Object.keys(adm).filter((u) => adm[u] === true)
      .sort((a, b) => (a === S.user.uid ? -1 : b === S.user.uid ? 1 : String(prof[a]?.email || '~').localeCompare(String(prof[b]?.email || '~'))));
    const kids = [el('h4', {}, `ผู้ดูแลระบบ (${uids.length})`), el('ul', {}, ...uids.map((u) => {
      const p = prof[u];
      const name = el('span', {}, p ? p.email : `บัญชีไม่มีอีเมลในรายชื่อ · UID ${u.slice(0, 8)}…`,
        p ? '' : el('small', {}, 'เช่น บัญชีของ Apps Script หรือผู้ดูแลที่ยังไม่ได้เข้าเว็บ'));
      return el('li', { 'data-uid': u }, name, u === S.user.uid ? el('span', { class: 'fb-tag' }, 'คุณ')
        : act('ถอนสิทธิ์', '', async () => {
          if (!window.confirm(`ถอนสิทธิ์ผู้ดูแล ${p ? p.email : 'UID ' + u}?${p ? '' : '\n(ถ้าเป็นบัญชีของ Apps Script สคริปต์จะใช้งานไม่ได้)'}`)) return;
          await removeAdmin(u); window.toast?.('ถอนสิทธิ์ผู้ดูแลแล้ว');
        }));
    }))];
    const keys = Object.keys(inv).sort((a, b) => (inv[b].ts || 0) - (inv[a].ts || 0));
    if (keys.length) {
      kids.push(el('h4', {}, `คำเชิญที่รอลงทะเบียน (${keys.length})`), el('ul', {}, ...keys.map((k) => {
        const i = inv[k], left = Math.ceil(((i.ts || 0) + INVITE_DAYS * 86400e3 - now()) / 86400e3);
        return el('li', { 'data-invite': k, class: 'fb-inv' }, el('span', {}, i.email, el('small', {}, `เชิญเมื่อ ${fmtD(i.ts)} · ${left > 0 ? `เหลือ ${left} วัน` : 'หมดอายุแล้ว — เชิญใหม่ได้'}`)),
          act('คัดลอกคำเชิญ', 'ok', () => copyInvite(i.email)),
          act('ยกเลิก', '', async () => { await revokeInvite(k); window.toast?.('ยกเลิกคำเชิญแล้ว'); }));
      })));
    }
    box.replaceChildren(...kids);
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
