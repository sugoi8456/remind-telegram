/* AquaGuard dashboard — glassmorphism UI สำหรับระบบตรวจวัดความขุ่นน้ำ */
const $ = (id) => document.getElementById(id);
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const C = {
  s1: '#40a9ff', s2: '#ff8a3d', text: '#ffffff', text2: 'rgba(255,255,255,0.68)',
  grid: 'rgba(255,255,255,0.09)', axis: 'rgba(255,255,255,0.22)', open: 'rgba(251,179,21,0.16)', warning: '#fbb315',
};

let status = null;
let liveMinutes = 60;
let selYear = new Date().getFullYear();
const charts = {};

// ---------------------------------------------------------------- helpers
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDateTime = (ts) => { const d = new Date(ts); return `${d.getDate()} ${TH_MONTH[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtNum = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString('th-TH', { maximumFractionDigits: d, minimumFractionDigits: d }));
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h} ชม. ${m} นาที`;
  if (m) return `${m} นาที ${s} วิ`;
  return `${s} วิ`;
}
function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s} วินาทีที่แล้ว`;
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  return fmtDateTime(ts);
}
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c instanceof Node ? c : document.createTextNode(c ?? ''));
  return e;
}
// ไอคอน SVG จาก sprite ใน index.html (Lucide)
function icon(name, cls = 'ic') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', cls); svg.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(NS, 'use'); u.setAttribute('href', `#i-${name}`);
  svg.append(u); return svg;
}
// ตัด emoji ตัวแรกที่เซิร์ฟเวอร์ใส่ไว้สำหรับ LINE ออก (หน้าเว็บใช้ไอคอน SVG แทน)
const stripEmoji = (t) => String(t ?? '').replace(/^[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '');
function setTag(node, iconName, text, cls) {
  node.className = cls; node.replaceChildren(...(iconName ? [icon(iconName), text] : [text]));
}

function toast(msg) {
  const t = $('tooltip');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2800);
}

// ---------------------------------------------------------------- API
async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const pw = sessionStorage.getItem('adminPw');
  if (pw) headers['X-Admin-Password'] = pw;
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401 && opts.admin) {
    sessionStorage.removeItem('adminPw');
    throw new Error('AUTH');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ขอรหัสผู้ดูแลเมื่อต้องแก้ไข แล้วจำไว้ใน session
async function adminCall(path, opts) {
  if (!sessionStorage.getItem('adminPw')) {
    const pw = prompt('กรุณาใส่รหัสผู้ดูแลระบบ');
    if (!pw) throw new Error('ยกเลิก');
    sessionStorage.setItem('adminPw', pw);
  }
  for (let i = 0; i < 2; i++) {
    try { return await api(path, { ...opts, admin: true }); }
    catch (err) {
      if (err.message !== 'AUTH') throw err;
      const pw = prompt('กรุณาใส่รหัสผู้ดูแลระบบ');
      if (!pw) throw new Error('ยกเลิก');
      sessionStorage.setItem('adminPw', pw);
    }
  }
  throw new Error('รหัสผู้ดูแลไม่ถูกต้อง');
}

// ---------------------------------------------------------------- Chart.js setup
const thresholdPlugin = {
  id: 'threshold',
  afterDatasetsDraw(chart, _a, opts) {
    if (opts.value == null) return;
    const { ctx, chartArea: a, scales: { y } } = chart;
    const py = y.getPixelForValue(opts.value);
    if (py < a.top || py > a.bottom) return;
    ctx.save();
    ctx.strokeStyle = C.text2; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = C.text2; ctx.font = '12px "Noto Sans Thai", system-ui';
    ctx.textAlign = 'right'; ctx.fillText(`มาตรฐาน ${opts.value} NTU`, a.right - 4, py - 6);
    ctx.restore();
  },
};
const valveBandPlugin = {
  id: 'valveBands',
  beforeDatasetsDraw(chart, _a, opts) {
    const bands = opts.bands || [];
    if (!bands.length) return;
    const { ctx, chartArea: a, scales: { x } } = chart;
    ctx.save(); ctx.fillStyle = C.open;
    for (const [s, e] of bands) {
      const x1 = Math.max(a.left, x.getPixelForValue(s)), x2 = Math.min(a.right, x.getPixelForValue(e));
      if (x2 > x1) ctx.fillRect(x1, a.top, x2 - x1, a.bottom - a.top);
    }
    ctx.restore();
  },
};
const crosshairPlugin = {
  id: 'crosshair',
  afterDraw(chart) {
    const act = chart.tooltip?.getActiveElements?.() || [];
    if (!act.length || chart.config.type !== 'line') return;
    const { ctx, chartArea: a } = chart;
    const x = act[0].element.x;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke(); ctx.restore();
  },
};

function baseOptions(extra = {}) {
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(42,51,70,0.96)', borderColor: 'rgba(255,255,255,0.18)', borderWidth: 1,
        titleColor: C.text, bodyColor: C.text, padding: 10, cornerRadius: 14, boxWidth: 14, boxHeight: 2, usePointStyle: false,
      },
      ...extra.plugins,
    },
    scales: {
      x: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.text2, maxRotation: 0, autoSkipPadding: 14 }, ...extra.x },
      y: { beginAtZero: true, grid: { color: C.grid }, border: { display: false }, ticks: { color: C.text2, precision: 0 }, ...extra.y },
    },
  };
}

function initCharts() {
  Chart.defaults.font.family = '"Noto Sans Thai", system-ui, sans-serif';
  Chart.defaults.color = C.text2;
  Chart.register(thresholdPlugin, valveBandPlugin, crosshairPlugin);

  charts.live = new Chart($('chartLive'), {
    type: 'line',
    data: { datasets: [{ label: 'ความขุ่น', data: [], borderColor: C.s1, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: 0.25,
      fill: true, backgroundColor: (ctx) => {
        const { chart } = ctx; const a = chart.chartArea; if (!a) return 'transparent';
        const g = chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
        g.addColorStop(0, 'rgba(64,169,255,0.32)'); g.addColorStop(1, 'rgba(64,169,255,0)'); return g;
      } }] },
    options: baseOptions({
      x: { type: 'linear', ticks: { color: C.text2, maxRotation: 0, callback: (v) => fmtTime(v), autoSkipPadding: 24 } },
      y: { ticks: { color: C.text2 }, title: { display: true, text: 'NTU', color: C.text2 } },
      plugins: {
        tooltip: {
          backgroundColor: 'rgba(42,51,70,0.96)', borderColor: 'rgba(255,255,255,0.18)', borderWidth: 1, padding: 10, cornerRadius: 14,
          callbacks: {
            title: (it) => fmtDateTime(it[0].parsed.x),
            label: (it) => ` ${fmtNum(it.parsed.y, 1)} NTU${it.raw.valve ? ' · วาล์วเปิด' : ''}`,
          },
        },
      },
    }),
  });

  const barDs = (label) => ({ label, data: [], backgroundColor: C.s1, hoverBackgroundColor: '#8cc9ff', borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 26, categoryPercentage: 0.8, barPercentage: 0.9 });

  charts.daily = new Chart($('chartDaily'), {
    type: 'bar', data: { labels: [], datasets: [barDs('เปิดวาล์ว')] },
    options: baseOptions({
      y: { title: { display: true, text: 'ครั้ง', color: C.text2 } },
      plugins: { tooltip: { callbacks: {
        title: (it) => it[0].label,
        label: (it) => { const r = it.raw; return ` ${it.parsed.y} ครั้ง`; },
        afterLabel: (it) => { const r = charts.daily.$rows?.[it.dataIndex]; return r ? `เปิดรวม ${fmtNum(r.open_min, 1)} นาที · เฉลี่ย ${fmtNum(r.avg_ntu, 1)} NTU` : ''; },
      } } },
    }),
  });

  charts.monthly = new Chart($('chartMonthly'), {
    type: 'bar', data: { labels: TH_MONTH, datasets: [barDs('เปิดวาล์ว')] },
    options: baseOptions({
      y: { title: { display: true, text: 'ครั้ง', color: C.text2 } },
      plugins: { tooltip: { callbacks: {
        label: (it) => ` ${fmtNum(it.parsed.y)} ครั้ง`,
        afterLabel: (it) => { const r = charts.monthly.$rows?.[it.dataIndex]; return r ? `เปิดรวม ${fmtNum(r.open_min, 1)} นาที` : ''; },
      } } },
    }),
  });

  charts.turb = new Chart($('chartTurb'), {
    type: 'line',
    data: { labels: TH_MONTH, datasets: [
      { label: 'เฉลี่ย', data: [], borderColor: C.s1, backgroundColor: C.s1, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#2a3346', pointBorderWidth: 2, tension: 0.3, spanGaps: true },
      { label: 'สูงสุด', data: [], borderColor: C.s2, backgroundColor: C.s2, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#2a3346', pointBorderWidth: 2, tension: 0.3, spanGaps: true },
    ] },
    options: baseOptions({
      y: { title: { display: true, text: 'NTU', color: C.text2 } },
      plugins: { tooltip: { callbacks: { label: (it) => ` ${it.dataset.label}: ${fmtNum(it.parsed.y, 1)} NTU` } } },
    }),
  });
}

// ---------------------------------------------------------------- แผนผังการไหลของน้ำ
const SVGNS = 'http://www.w3.org/2000/svg';
const PARTS_MAIN = 28, PARTS_BRANCH = 13;   // ต้องไม่หารด้วย 11 ลงตัว
const WATER_CLEAR = [63, 183, 232], WATER_MUDDY = [168, 122, 69];

// สร้างตะกอนที่ลอยไปตามท่อ (SMIL animateMotion — ทำงานบน Safari/iPad ได้)
function initPlant() {
  const make = (groupId, pathId, n, dur) => {
    const g = $(groupId);
    for (let i = 0; i < n; i++) {
      const wrap = document.createElementNS(SVGNS, 'g');
      wrap.setAttribute('transform', `translate(0 ${((i * 7) % 21) - 10})`);   // กระจายขึ้นลงในท่อ
      const c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('r', String(2.5 + ((i * 5) % 4)));
      c.setAttribute('class', 'particle');
      c.style.opacity = '0';
      const m = document.createElementNS(SVGNS, 'animateMotion');
      m.setAttribute('dur', `${dur + (i % 3) * 0.6}s`);
      m.setAttribute('repeatCount', 'indefinite');
      m.setAttribute('begin', `-${((i / n) * dur).toFixed(2)}s`);
      const mp = document.createElementNS(SVGNS, 'mpath');
      mp.setAttribute('href', `#${pathId}`);
      m.append(mp); c.append(m); wrap.append(c); g.append(wrap);
    }
  };
  make('partsMain', 'pMain', PARTS_MAIN, 6);
  make('partsBranch', 'pBranch', PARTS_BRANCH, 3.2);
}

function renderPlant(s) {
  const d = s.device, cfg = s.config;
  const card = document.querySelector('.plant-card');
  const thr = cfg.threshold_ntu || 5;
  const ntu = d.ntu ?? 0;
  const turbid = !d.sensor_fault && d.ntu != null && ntu > thr;
  const online = !!d.last_seen && s.online;

  card.dataset.valve = d.valve ? '1' : '0';
  card.dataset.turbid = turbid ? '1' : '0';
  card.dataset.fault = d.sensor_fault ? '1' : '0';
  card.dataset.online = online ? '1' : '0';

  // สีน้ำ: ใส (ฟ้า) → ขุ่น (น้ำตาล) เทียบกับ 2 เท่าของค่ามาตรฐาน
  // เซ็นเซอร์เสีย = ไม่รู้ค่าจริง → น้ำสีเทา ไม่แสดงตะกอน
  const t = d.sensor_fault ? 0 : Math.min(1, Math.max(0, ntu / (thr * 2)));
  const rgb = d.sensor_fault ? [107, 122, 143] : WATER_CLEAR.map((c, i) => Math.round(c + (WATER_MUDDY[i] - c) * t));
  document.documentElement.style.setProperty('--water', `rgb(${rgb.join(',')})`);   // ใช้ร่วมกับท่อในการ์ดวาล์ว

  // ปริมาณตะกอนตามความขุ่น
  const show = (groupId, n) => {
    const vis = d.sensor_fault ? 0 : Math.round(n * (0.12 + 0.88 * t));
    // เลือกตะกอนที่แสดงแบบกระจาย (ไม่จับกลุ่มกัน): ลำดับ = i·k mod n โดย k เป็นจำนวนเฉพาะสัมพัทธ์กับ n
    $(groupId).querySelectorAll('.particle').forEach((c, i) => {
      const rank = (i * 11) % n;
      c.style.opacity = rank < vis ? String(0.55 + 0.4 * t) : '0';
    });
  };
  show('partsMain', PARTS_MAIN); show('partsBranch', PARTS_BRANCH);

  $('pNtu').textContent = d.ntu == null || d.sensor_fault ? '--' : fmtNum(ntu, ntu >= 1000 ? 0 : 1);
  $('pSensorTxt').textContent = d.sensor_fault ? '✕ เซ็นเซอร์ผิดปกติ'
    : d.ntu == null ? 'รอข้อมูล…'
    : turbid ? `▲ ขุ่นเกินมาตรฐาน (${fmtNum(thr, thr < 10 ? 1 : 0)})` : `✓ อยู่ในมาตรฐาน (≤ ${fmtNum(thr, thr < 10 ? 1 : 0)})`;
  $('pValve').textContent = d.valve ? 'เปิด · น้ำไหลผ่าน' : 'ปิด';
  $('pBranchTxt').textContent = d.valve ? 'น้ำขุ่นระบายผ่านวาล์ว ↓' : 'น้ำนิ่ง (วาล์วปิด)';

  const flow = $('pcFlow');
  flow.className = `chip ${online ? 'on' : 'bad'}`;
  flow.querySelector('span').textContent = online ? 'น้ำกำลังไหล · ข้อมูลสด' : 'ออฟไลน์ · ภาพหยุดนิ่ง';
  const vc = $('pcValve');
  vc.className = `chip ${d.valve ? 'warn' : ''}`;
  vc.querySelector('span').textContent = d.valve ? 'วาล์วเปิด · น้ำไหลผ่าน' : 'วาล์วปิด';

  // สเกลความขุ่น
  const scaleMax = thr * 2;
  $('scaleThr').style.left = '50%';
  $('scaleNow').style.left = `${Math.min(100, (ntu / scaleMax) * 100)}%`;
  $('scaleNow').hidden = !!d.sensor_fault || d.ntu == null;
  $('scaleNow').title = `${fmtNum(ntu, 1)} NTU`;

  // หยุด SMIL ด้วยเมื่อออฟไลน์
  const svg = $('plant');
  if (online && svg.animationsPaused?.()) svg.unpauseAnimations();
  if (!online && !svg.animationsPaused?.()) svg.pauseAnimations();
}

// ---------------------------------------------------------------- เสียงเตือนน้ำขุ่น
// ไซเรนสร้างด้วย Web Audio (ไม่ต้องมีไฟล์เสียง) · เบราว์เซอร์ให้เล่นเสียงได้หลังผู้ใช้แตะหน้าจออย่างน้อย 1 ครั้ง
// เตือนเมื่อค่า NTU เกินมาตรฐาน (บอร์ดออนไลน์ + เซ็นเซอร์ปกติ) · เตือนซ้ำได้หลังน้ำใสต่อเนื่อง 15 วิ (กันค่าแกว่ง)
const ALARM_REARM_MS = 15000, ALARM_CLEAR_MS = 5000;
const alarm = { on: localStorage.getItem('aqAlarm') !== '0', ac: null, nodes: null, timers: [], active: false, armed: true, cleanSince: 0, at: 0, title: '' };
window.AQ_ALARM = alarm;

function audioCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!alarm.ac) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* Safari 16.4+: ดังแม้เปิดโหมดเงียบ */ }
    alarm.ac = new AC();
  }
  if (alarm.ac.state === 'suspended') alarm.ac.resume().catch(() => {});
  return alarm.ac;
}
const audioReady = () => !!alarm.ac && alarm.ac.state === 'running';
function unlockAudio() {
  const ac = audioCtx();
  if (!ac) return;
  const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource();   // iOS: ต้องเล่นเสียงสั้น ๆ ในจังหวะที่ผู้ใช้แตะ
  src.buffer = b; src.connect(ac.destination); src.start(0);
  ac.resume().then(() => { if (alarm.active && !alarm.nodes) sirenStart(); renderAlarmLock(); }).catch(() => {});
}

function sirenStart() {
  const ac = audioCtx();
  if (!ac || alarm.nodes) return;
  const out = ac.createGain(), comp = ac.createDynamicsCompressor(), g2 = ac.createGain();
  out.gain.value = 0.0001; g2.gain.value = 0.45;
  out.connect(comp); comp.connect(ac.destination);
  const o1 = ac.createOscillator(), o2 = ac.createOscillator();
  o1.type = 'square'; o2.type = 'sawtooth';
  o1.connect(out); o2.connect(g2); g2.connect(out);
  out.gain.setTargetAtTime(1, ac.currentTime, 0.02);
  const sweep = () => {                                   // เสียงไซเรนขึ้น–ลง รอบละ 1.1 วินาที
    const t = ac.currentTime;
    for (const [o, k] of [[o1, 1], [o2, 1.5]]) {
      o.frequency.cancelScheduledValues(t);
      o.frequency.setValueAtTime(650 * k, t);
      o.frequency.linearRampToValueAtTime(1350 * k, t + 0.55);
      o.frequency.linearRampToValueAtTime(650 * k, t + 1.1);
    }
  };
  sweep(); o1.start(); o2.start();
  alarm.nodes = { out, o1, o2 };
  alarm.timers.push(setInterval(sweep, 1100));
}
function sirenStop() {
  alarm.timers.forEach(clearInterval); alarm.timers = [];
  const n = alarm.nodes; alarm.nodes = null;
  if (n && alarm.ac) {
    const t = alarm.ac.currentTime;
    n.out.gain.cancelScheduledValues(t); n.out.gain.setTargetAtTime(0.0001, t, 0.02);
    n.o1.stop(t + 0.15); n.o2.stop(t + 0.15);
  }
}
// เสียงสั้น ๆ ตอนเปิดเสียงเตือน (ยืนยันว่าลำโพงดังและปลดล็อกเสียงของเบราว์เซอร์)
function beep() {
  const ac = audioCtx();
  if (!ac) return;
  const t = ac.currentTime, g = ac.createGain(), o = ac.createOscillator();
  o.type = 'square'; o.connect(g); g.connect(ac.destination);
  g.gain.setValueAtTime(0.0001, t);
  for (let i = 0; i < 2; i++) { g.gain.setTargetAtTime(0.6, t + i * 0.25, 0.01); g.gain.setTargetAtTime(0.0001, t + i * 0.25 + 0.15, 0.01); }
  o.frequency.setValueAtTime(1000, t); o.start(t); o.stop(t + 0.55);
}

function renderAlarmLock() {
  const locked = alarm.active && !audioReady();
  $('alarmLocked').hidden = !locked;
  $('btnAlarmStop').textContent = locked ? 'เปิดเสียงเตือน' : 'หยุดเสียง (รับทราบ)';
}
function startAlarm(d, thr) {
  alarm.active = true; alarm.at = Date.now();
  if (!alarm.title) alarm.title = document.title;
  updateAlarm(d, thr);
  $('alarmOverlay').hidden = false;
  sirenStart();
  renderAlarmLock();
  if (navigator.vibrate) { navigator.vibrate([500, 250, 500]); alarm.timers.push(setInterval(() => navigator.vibrate([500, 250, 500]), 2200)); }
  let flip = false;
  alarm.timers.push(setInterval(() => { flip = !flip; document.title = flip ? 'น้ำขุ่น! — AquaGuard' : alarm.title; }, 1000));
  $('btnAlarmStop').focus();
}
function updateAlarm(d, thr) {
  $('alarmNtu').textContent = fmtNum(d.ntu, 1);
  $('alarmText').textContent = `มาตรฐาน ≤ ${fmtNum(thr, 1)} NTU · ตรวจพบเมื่อ ${fmtTime(alarm.at)} น. · ระบบจะเปิดวาล์วระบายเองเมื่อขุ่นต่อเนื่อง`;
}
function stopAlarm() {
  if (!alarm.active) return;
  alarm.active = false;
  sirenStop();
  if (navigator.vibrate) navigator.vibrate(0);
  if (alarm.title) document.title = alarm.title;
  $('alarmOverlay').hidden = true;
}
function checkAlarm(s) {
  const d = s.device, thr = s.config.threshold_ntu, t = Date.now();
  const turbid = !!(s.online && d.ntu != null && !d.sensor_fault && d.ntu > thr);
  if (!turbid) {
    if (!alarm.cleanSince) alarm.cleanSince = t;
    if (t - alarm.cleanSince >= ALARM_REARM_MS) alarm.armed = true;
    if (alarm.active && t - alarm.cleanSince >= ALARM_CLEAR_MS) { stopAlarm(); toast('น้ำกลับมาอยู่ในเกณฑ์มาตรฐานแล้ว — หยุดเสียงเตือน'); }
    return;
  }
  alarm.cleanSince = 0;
  if (alarm.active) { updateAlarm(d, thr); return; }
  if (alarm.on && alarm.armed) { alarm.armed = false; startAlarm(d, thr); }
}
function renderAlarmToggle() {
  const b = $('btnAlarm');
  b.setAttribute('aria-pressed', String(alarm.on));
  b.querySelector('use').setAttribute('href', alarm.on ? '#i-bell-ring' : '#i-bell-off');
  b.querySelector('span').textContent = alarm.on ? 'เสียงเตือน' : 'ปิดเสียงเตือน';
  b.title = alarm.on ? 'เสียงเตือนน้ำขุ่น: เปิดอยู่ (แตะเพื่อปิด)' : 'เสียงเตือนน้ำขุ่น: ปิดอยู่ (แตะเพื่อเปิด)';
}
function initAlarm() {
  renderAlarmToggle();
  const first = () => { unlockAudio(); if (audioReady()) { document.removeEventListener('pointerdown', first, true); document.removeEventListener('keydown', first, true); } };
  document.addEventListener('pointerdown', first, true);
  document.addEventListener('keydown', first, true);
  $('btnAlarm').onclick = () => {
    alarm.on = !alarm.on;
    localStorage.setItem('aqAlarm', alarm.on ? '1' : '0');
    renderAlarmToggle();
    if (alarm.on) { unlockAudio(); beep(); alarm.armed = true; toast('เปิดเสียงเตือนน้ำขุ่นแล้ว — เปิดหน้านี้ค้างไว้และเปิดเสียงมือถือ'); if (status) checkAlarm(status); }
    else { stopAlarm(); toast('ปิดเสียงเตือนน้ำขุ่นแล้ว (เฉพาะเครื่องนี้)'); }
  };
  $('btnAlarmStop').onclick = () => {
    if (!audioReady()) { unlockAudio(); return; }          // แตะครั้งแรก = อนุญาตเสียง แล้วไซเรนดังทันที
    stopAlarm(); toast('รับทราบแล้ว — จะเตือนอีกครั้งเมื่อน้ำใสแล้วกลับมาขุ่นใหม่');
  };
}

// ---------------------------------------------------------------- render: status
function renderStatus(s) {
  status = s;
  checkAlarm(s);
  renderPlant(s);
  const d = s.device, cfg = s.config;
  const pill = $('onlinePill');
  pill.className = `pill ${d.last_seen ? (s.online ? 'pill-online' : 'pill-offline') : 'pill-muted'}`;
  pill.querySelector('span').textContent = !d.last_seen ? 'ยังไม่มีข้อมูลจากอุปกรณ์' : s.online ? 'ออนไลน์' : 'ออฟไลน์';
  $('lastSeen').textContent = d.last_seen ? `อัปเดต ${ago(d.last_seen)}` : '';

  // Gauge
  const thr = cfg.threshold_ntu;
  const max = Math.max(thr * 2, d.ntu || 0) || 200;
  const ntu = d.ntu ?? 0;
  $('ntuValue').textContent = d.ntu == null ? '--' : fmtNum(ntu, 1);
  $('thrLabel').textContent = fmtNum(thr, 1);
  $('gaugeMax').textContent = fmtNum(max);
  const pct = Math.min(100, (ntu / max) * 100);
  const fill = $('gaugeFill');
  fill.setAttribute('stroke-dasharray', `${pct} 100`);
  fill.classList.toggle('over', ntu > thr);
  // marker ที่ค่ามาตรฐาน
  const ang = Math.PI * (1 - thr / max);
  const cx = 100 + 80 * Math.cos(ang), cy = 105 - 80 * Math.sin(ang);
  const ix = 100 + 66 * Math.cos(ang), iy = 105 - 66 * Math.sin(ang);
  const ox = 100 + 94 * Math.cos(ang), oy = 105 - 94 * Math.sin(ang);
  Object.entries({ x1: ix, y1: iy, x2: ox, y2: oy }).forEach(([k, v]) => $('gaugeMark').setAttribute(k, v.toFixed(1)));
  void cx; void cy;

  const st = $('ntuState');
  if (d.sensor_fault) setTag(st, 'octagon-x', 'เซ็นเซอร์ผิดปกติ', 'tag critical');
  else if (d.ntu == null) setTag(st, null, '—', 'tag');
  else if (ntu > thr) setTag(st, 'triangle-alert', 'ขุ่นเกินมาตรฐาน', 'tag warning');
  else setTag(st, 'check', 'อยู่ในเกณฑ์มาตรฐาน', 'tag good');

  // timers
  // เปิดเมื่อน้ำขุ่น (> มาตรฐาน) ต่อเนื่อง open_delay_s · ปิดเมื่อน้ำใส (≤ มาตรฐาน) ต่อเนื่อง close_delay_s
  const turbidFor = Math.min(d.above_for_s || 0, cfg.open_delay_s), clean = Math.min(d.normal_for_s || 0, cfg.close_delay_s);
  $('aboveTxt').textContent = d.valve ? 'เปิดอยู่' : `${turbidFor}/${cfg.open_delay_s} วิ${d.max_open_lock ? ' (วัดใหม่)' : ''}`;
  $('aboveBar').style.width = `${d.valve ? 100 : (turbidFor / cfg.open_delay_s) * 100}%`;
  $('normalTxt').textContent = d.valve || d.max_open_lock ? `${clean}/${cfg.close_delay_s} วิ` : 'ปิดอยู่';
  $('normalBar').style.width = `${d.valve || d.max_open_lock ? (clean / cfg.close_delay_s) * 100 : 0}%`;

  // Valve
  $('valveBox').dataset.open = d.valve ? '1' : '0';
  $('valveState').textContent = d.valve ? 'เปิด · ระบายน้ำขุ่น' : 'ปิด';
  if (d.valve && s.open_blowdown) {
    $('valveSub').textContent = `เปิดมาแล้ว ${fmtDur((Date.now() - s.open_blowdown.start_ts) / 1000)} · สูงสุด ${fmtNum(s.open_blowdown.peak_ntu, 1)} NTU`;
  } else {
    $('valveSub').textContent = d.max_open_lock ? `เปิดครบเวลาสูงสุดแล้ว — กำลังวัดความขุ่นใหม่ (ขุ่นต่อเนื่อง ${cfg.open_delay_s} วิ → เปิดรอบใหม่)` : 'เปิดเมื่อน้ำขุ่น (> มาตรฐาน) ต่อเนื่อง';
  }
  const modeLabel = { auto: 'อัตโนมัติ', open: 'บังคับเปิด', close: 'บังคับปิด' }[cfg.mode];
  $('modeTag').textContent = modeLabel;
  $('modeTag').className = `tag ${cfg.mode === 'auto' ? 'good' : 'warning'}`;
  document.querySelectorAll('.mode-switch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === cfg.mode));

  // KPI
  const c = s.counts;
  $('kToday').textContent = fmtNum(c.today.count); $('kTodayT').textContent = `เปิดรวม ${fmtDur(c.today.open_s)}`;
  $('kMonth').textContent = fmtNum(c.month.count); $('kMonthT').textContent = `เปิดรวม ${fmtDur(c.month.open_s)}`;
  $('kYear').textContent = fmtNum(c.year.count); $('kYearT').textContent = `เปิดรวม ${fmtDur(c.year.open_s)}`;
  $('kTotal').textContent = fmtNum(c.total);

  // Info
  $('iDev').textContent = d.device_id || '-';
  $('iVolt').textContent = d.voltage ? `${fmtNum(d.voltage, 3)} V (น้ำสะอาด ${fmtNum(cfg.clean_voltage, 2)} V)` : '-';
  $('iRssi').textContent = d.rssi != null ? `${d.rssi} dBm ${d.rssi > -60 ? '(ดีมาก)' : d.rssi > -75 ? '(ปานกลาง)' : '(อ่อน)'}` : '-';
  $('iUp').textContent = d.uptime_s != null ? fmtDur(d.uptime_s) : '-';
  $('iDelay').textContent = `ขุ่น ${cfg.open_delay_s} วิ → เปิด / ใส ${cfg.close_delay_s} วิ → ปิด`;
  $('iMax').textContent = cfg.max_open_s ? fmtDur(cfg.max_open_s) : 'ปิดใช้งาน';
  $('iLine').textContent = s.line.label || (s.line.enabled ? `เชื่อมต่อแล้ว · ผู้รับ ${s.line.recipients} ราย` : 'ยังไม่ได้ตั้งค่า');
  $('iSum').textContent = cfg.daily_summary_hour >= 0 ? `ทุกวัน ${pad(cfg.daily_summary_hour)}:00 น.` : 'ปิด';
  $('cleanV').textContent = d.voltage ? fmtNum(d.voltage, 3) : '-';

  // Banner
  const b = $('alertBanner');
  let msg = null, cls = '', ico = 'triangle-alert';
  if (d.last_seen && !s.online) { msg = `อุปกรณ์ขาดการเชื่อมต่อตั้งแต่ ${fmtDateTime(d.last_seen)} — บอร์ดยังควบคุมวาล์วเองได้`; ico = 'wifi-off'; }
  else if (d.sensor_fault) msg = 'เซ็นเซอร์ความขุ่นผิดปกติ ระบบปิดวาล์วไว้ก่อน กรุณาตรวจสอบสายสัญญาณ';
  else if (d.max_open_lock) { msg = 'วาล์วเปิดครบเวลาสูงสุด ปิดแล้ว — กำลังวัดความขุ่นใหม่'; cls = 'warning'; ico = 'circle-alert'; }
  else if (cfg.mode !== 'auto') { msg = `ระบบอยู่ในโหมด "${modeLabel}" — การควบคุมอัตโนมัติถูกพักไว้`; cls = 'warning'; ico = 'wrench'; }
  b.hidden = !msg; b.className = `banner glass ${cls}`;
  if (msg && b.dataset.msg !== msg) { b.replaceChildren(icon(ico, 'ic ic-lg'), el('span', {}, msg)); b.dataset.msg = msg; }
  if (!msg) delete b.dataset.msg;

  if (charts.live) {
    charts.live.options.plugins.threshold = { value: thr };
    charts.turb.options.plugins.threshold = { value: thr };
  }
}

// ---------------------------------------------------------------- render: charts & tables
function renderLive(rows) {
  const data = rows.map((r) => ({ x: r.ts, y: r.ntu, valve: r.valve }));
  const bands = []; let start = null;
  rows.forEach((r, i) => {
    if (r.valve && start == null) start = r.ts;
    if ((!r.valve || i === rows.length - 1) && start != null) { bands.push([start, r.ts]); start = null; }
  });
  const ch = charts.live;
  ch.data.datasets[0].data = data;
  ch.options.scales.x.min = Date.now() - liveMinutes * 60000;
  ch.options.scales.x.max = Date.now();
  ch.options.plugins.valveBands = { bands };
  // ให้เส้นค่ามาตรฐานอยู่ในกราฟเสมอ แม้น้ำจะใสกว่ามาตรฐานมาก
  const thr = status?.config?.threshold_ntu;
  ch.options.scales.y.suggestedMax = thr ? thr * 1.3 : undefined;
  ch.update('none');
}

function renderDaily(rows) {
  charts.daily.$rows = rows;
  charts.daily.data.labels = rows.map((r) => { const [, m, d] = r.day.split('-'); return `${+d} ${TH_MONTH[+m - 1]}`; });
  charts.daily.data.datasets[0].data = rows.map((r) => r.blowdowns);
  charts.daily.update();
}

function renderMonthly(rows) {
  charts.monthly.$rows = rows;
  charts.monthly.data.datasets[0].data = rows.map((r) => r.blowdowns);
  charts.monthly.update();
  charts.turb.data.datasets[0].data = rows.map((r) => r.avg_ntu);
  charts.turb.data.datasets[1].data = rows.map((r) => r.max_ntu);
  const thr = status?.config?.threshold_ntu;
  charts.turb.options.scales.y.suggestedMax = thr ? thr * 1.3 : undefined;
  charts.turb.update();
  $('yearLbl').textContent = `ปี ${selYear + 543}`;

  const now = new Date(); const curKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const tb = $('tblMonthly'); tb.replaceChildren();
  rows.forEach((r, i) => {
    const tr = el('tr', r.month === curKey ? { class: 'current' } : {},
      el('td', {}, `${TH_MONTH[i]} ${(selYear + 543) % 100}`),
      el('td', { class: 'num' }, fmtNum(r.blowdowns)),
      el('td', { class: 'num' }, fmtNum(r.open_min, 1)),
      el('td', { class: 'num' }, fmtNum(r.turbid_hours, 1)),
      el('td', { class: 'num' }, r.avg_ntu == null ? '–' : `${fmtNum(r.avg_ntu, 1)} / ${fmtNum(r.max_ntu, 0)}`));
    tb.append(tr);
  });
  const sum = rows.reduce((a, r) => a + r.blowdowns, 0);
  tb.append(el('tr', {}, el('td', {}, 'รวมทั้งปี'), el('td', { class: 'num' }, fmtNum(sum)),
    el('td', { class: 'num' }, fmtNum(rows.reduce((a, r) => a + r.open_min, 0), 1)),
    el('td', { class: 'num' }, fmtNum(rows.reduce((a, r) => a + r.turbid_hours, 0), 1)), el('td', { class: 'num' }, '')));
}

function renderYearly(rows) {
  const tb = $('tblYearly'); tb.replaceChildren();
  const sel = $('yearSel'); const prev = sel.value;
  sel.replaceChildren(...rows.map((r) => el('option', { value: r.year }, `พ.ศ. ${+r.year + 543}`)));
  sel.value = prev || String(selYear);
  for (const r of rows) {
    tb.append(el('tr', {}, el('td', {}, `${+r.year + 543}`), el('td', { class: 'num' }, fmtNum(r.blowdowns)),
      el('td', { class: 'num' }, fmtNum(r.open_hours, 1)), el('td', { class: 'num' }, fmtNum(r.turbid_hours, 1)),
      el('td', { class: 'num' }, fmtNum(r.avg_ntu, 1))));
  }
}

const EV_ICON = { valve_open: 'droplets', valve_close: 'circle-check-big', offline: 'wifi-off', online: 'wifi', sensor_fault: 'triangle-alert', sensor_ok: 'circle-check-big', max_open: 'circle-alert', daily_summary: 'chart-column', mode: 'wrench', reboot: 'rotate-cw' };
function renderEvents(rows) {
  const ul = $('eventList'); ul.replaceChildren();
  if (!rows.length) { ul.append(el('li', {}, el('span', { class: 'ev-icon' }, icon('info')), el('span', { class: 'ev-msg muted' }, 'ยังไม่มีเหตุการณ์'), el('span'))); return; }
  for (const r of rows) {
    const time = el('span', { class: 'ev-time' }, fmtDateTime(r.ts));
    if (r.line_sent) time.append(el('span', { class: 'ev-line' }, `LINE ✓ ${r.line_sent}`));
    ul.append(el('li', { class: `ev-${r.level}` }, el('span', { class: 'ev-icon' }, icon(EV_ICON[r.type] || 'info')), el('span', { class: 'ev-msg' }, stripEmoji(r.message)), time));
  }
}

// ---------------------------------------------------------------- loops
async function loadStatus() { try { renderStatus(await api('/api/status')); } catch (e) { console.warn(e); } }
async function loadLive() { try { renderLive(await api(`/api/readings?minutes=${liveMinutes}`)); } catch (e) { console.warn(e); } }
async function loadEvents() { try { renderEvents(await api('/api/events?limit=40')); } catch (e) { console.warn(e); } }
async function loadStats() {
  try {
    const [daily, monthly, yearly] = await Promise.all([
      api('/api/stats/daily?days=30'), api(`/api/stats/monthly?year=${selYear}`), api('/api/stats/yearly'),
    ]);
    renderDaily(daily); renderMonthly(monthly); renderYearly(yearly);
  } catch (e) { console.warn(e); }
}

// ---------------------------------------------------------------- settings dialog
async function openSettings() {
  if (!status) return;
  const f = $('formSettings'); const cfg = status.config;
  for (const k of ['threshold_ntu', 'open_delay_s', 'close_delay_s', 'max_open_s', 'daily_summary_hour']) f.elements[k].value = cfg[k];
  for (const k of ['alert_on_open', 'alert_on_close', 'alert_offline']) f.elements[k].checked = !!cfg[k];
  $('formMsg').textContent = '';
  $('dlgSettings').showModal();
  loadRecipients();
}

async function loadRecipients() {
  const box = $('recipList'); box.replaceChildren();
  try {
    const rows = await adminCall('/api/line/recipients');
    if (!rows.length) box.append(el('p', { class: 'muted small' }, window.AQ_RECIP_EMPTY || `ยังไม่มีผู้รับ — เพิ่มเพื่อน LINE OA แล้วพิมพ์ "สมัคร <รหัส>"`));
    for (const r of rows) {
      const del = el('button', { type: 'button' }, 'ลบ');
      del.onclick = async () => { await adminCall(`/api/line/recipients/${encodeURIComponent(r.id)}`, { method: 'DELETE' }); loadRecipients(); };
      box.append(el('div', { class: 'recip' }, el('span', { class: 'recip-name' }, icon(r.type === 'group' ? 'users' : 'user'), `${r.name || r.id.slice(0, 10) + '…'}${r.active ? '' : ' (ยกเลิกแล้ว)'}`), del));
    }
  } catch (e) { box.append(el('p', { class: 'muted small' }, e.message)); }
}

async function saveSettings(ev) {
  ev.preventDefault();
  if (ev.submitter?.value === 'cancel') { $('dlgSettings').close(); return; }
  const f = $('formSettings');
  const body = {};
  for (const k of ['threshold_ntu', 'open_delay_s', 'close_delay_s', 'max_open_s', 'daily_summary_hour']) body[k] = Number(f.elements[k].value);
  for (const k of ['alert_on_open', 'alert_on_close', 'alert_offline']) body[k] = f.elements[k].checked;
  try {
    await adminCall('/api/config', { method: 'PUT', body: JSON.stringify(body) });
    $('dlgSettings').close(); toast('บันทึกแล้ว — บอร์ดจะรับค่าใหม่ในรอบถัดไป'); loadStatus();
  } catch (e) { const m = $('formMsg'); m.textContent = e.message; m.className = 'small err'; }
}

async function setMode(mode) {
  if (!status || status.config.mode === mode) return;
  const label = { auto: 'อัตโนมัติ', open: 'บังคับเปิดวาล์ว', close: 'บังคับปิดวาล์ว' }[mode];
  if (mode !== 'auto' && !confirm(`ยืนยันเปลี่ยนเป็นโหมด "${label}"?`)) return;
  try { await adminCall('/api/config', { method: 'PUT', body: JSON.stringify({ mode }) }); toast(`เปลี่ยนเป็น ${label}`); loadStatus(); }
  catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- boot
function boot() {
  initAlarm();
  initCharts();
  initPlant();
  $('btnSettings').onclick = openSettings;
  $('formSettings').addEventListener('submit', saveSettings);
  document.querySelectorAll('.mode-switch button').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $('rangeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    liveMinutes = +b.dataset.min;
    document.querySelectorAll('#rangeSeg button').forEach((x) => x.classList.toggle('active', x === b));
    loadLive();
  });
  $('yearSel').onchange = (e) => { selYear = +e.target.value; loadStats(); };
  $('btnTestLine').onclick = async () => {
    try { const r = await adminCall('/api/line/test', { method: 'POST' }); toast(r.message || `ส่งแล้ว ${r.sent} ราย`); } catch (e) { toast(e.message); }
  };
  $('btnCalib').onclick = async () => {
    if (!confirm('เซ็นเซอร์อยู่ในน้ำสะอาดและค่านิ่งแล้วใช่ไหม?')) return;
    try { const r = await adminCall('/api/calibrate', { method: 'POST' }); toast(`ตั้งค่าน้ำสะอาด = ${r.clean_voltage} V`); loadStatus(); } catch (e) { toast(e.message); }
  };

  loadStatus().then(loadLive); loadStats(); loadEvents();
  setInterval(loadStatus, 3000);
  setInterval(loadLive, 10000);
  setInterval(loadEvents, 10000);
  setInterval(loadStats, 60000);
}
// ---------------------------------------------------------------- 3D: การ์ดเอียงตามเมาส์/นิ้ว + parallax + แสงขอบ + โลโก้หันตามเมาส์ + ไฮไลต์เมนูลอย
function initSpatial() {
  const cards = [...document.querySelectorAll('.card.glass')];
  cards.forEach((c, i) => c.style.setProperty('--i', Math.min(i, 10)));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    const MAX_DEG = 5;                                     // การ์ดกว้าง ~500px เอียงได้ ±5° · ใบใหญ่เอียงน้อยลงตามสัดส่วน
    const tilt = (card, e, k) => {
      const r = card.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      const deg = MAX_DEG * k * Math.min(1, 500 / r.width);
      const st = card.style;
      st.setProperty('--mx', `${(x * 100).toFixed(1)}%`); st.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      st.setProperty('--ry', `${((x - 0.5) * 2 * deg).toFixed(2)}deg`); st.setProperty('--rx', `${((0.5 - y) * 2 * deg).toFixed(2)}deg`);
      st.setProperty('--px', ((x - 0.5) * 2).toFixed(3)); st.setProperty('--py', ((y - 0.5) * 2).toFixed(3));
      st.setProperty('--glow', '1'); st.setProperty('--lift', '-4px');
      card.classList.add('tilting', 'lifted');
    };
    const reset = (card) => {
      ['--rx', '--ry'].forEach((v) => card.style.setProperty(v, '0deg'));
      ['--px', '--py', '--glow'].forEach((v) => card.style.setProperty(v, '0'));
      card.style.setProperty('--lift', '0px');
      card.classList.remove('tilting', 'lifted');
    };
    cards.forEach((card) => {
      let raf = 0, last = null;
      const queue = (e, k) => { last = [e.clientX, e.clientY, k]; if (!raf) raf = requestAnimationFrame(() => { raf = 0; tilt(card, { clientX: last[0], clientY: last[1] }, last[2]); }); };
      card.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') queue(e, 1); });
      card.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') queue(e, 0.6); });   // มือถือ: แตะค้างแล้วการ์ดเอียงหานิ้ว
      ['pointerleave', 'pointerup', 'pointercancel'].forEach((t) => card.addEventListener(t, () => { cancelAnimationFrame(raf); raf = 0; reset(card); }));
    });
    const logo = document.querySelector('.logo');
    if (logo && window.matchMedia('(hover: hover)').matches) {
      window.addEventListener('pointermove', (e) => {
        const r = logo.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 600)), dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 400));
        logo.style.setProperty('--ly', `${(dx * 22).toFixed(1)}deg`); logo.style.setProperty('--lx', `${(-dy * 22).toFixed(1)}deg`);
      }, { passive: true });
    }
  }
  const links = [...document.querySelectorAll('.ornament a')];
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${en.target.id}`));
    });
  }, { rootMargin: '-40% 0px -55% 0px' });
  links.forEach((a) => { const t = document.querySelector(a.getAttribute('href')); if (t) io.observe(t); });
}

// ---------------------------------------------------------------- Parallax: ฉากหลังหลายชั้นเลื่อนต่างความเร็ว
//   data-y = ระยะเลื่อนขึ้น (หน่วย vh) เมื่อเลื่อนหน้าจนสุด · data-x = ระยะเลื่อนซ้าย-ขวา (px) ตามเมาส์
function initParallax() {
  const env = document.querySelector('.env.px');
  if (!env || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layers = [...env.querySelectorAll('.px-layer')].map((el) => ({ el, x: +el.dataset.x || 0, y: +el.dataset.y || 0 }));
  const root = document.documentElement;
  let mx = 0, tx = 0, raf = 0, lastP = -1;
  const frame = () => {
    raf = 0;
    const max = Math.max(1, root.scrollHeight - window.innerHeight);
    const p = Math.min(1, Math.max(0, window.scrollY / max));
    mx += (tx - mx) * 0.08;                                   // เมาส์: ค่อย ๆ ตามให้นุ่ม
    if (Math.abs(p - lastP) > 0.0005) { root.style.setProperty('--p', p.toFixed(4)); lastP = p; }
    const vh = window.innerHeight / 100;
    for (const l of layers) l.el.style.transform = `translate3d(${(mx * l.x).toFixed(1)}px, ${(-p * l.y * vh).toFixed(1)}px, 0)`;
    if (Math.abs(tx - mx) > 0.002) raf = requestAnimationFrame(frame);
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  window.addEventListener('scroll', kick, { passive: true });
  window.addEventListener('resize', kick);
  if (window.matchMedia('(hover: hover)').matches) {
    window.addEventListener('pointermove', (e) => { tx = (e.clientX / window.innerWidth - 0.5) * 2; kick(); }, { passive: true });
  }
  kick();
}

document.addEventListener('DOMContentLoaded', boot);
document.addEventListener('DOMContentLoaded', initParallax);
document.addEventListener('DOMContentLoaded', initSpatial);
