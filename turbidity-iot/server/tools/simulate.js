// จำลองบอร์ด ESP32 (ใช้ทดสอบเซิร์ฟเวอร์/เว็บ/LINE โดยไม่ต้องมีฮาร์ดแวร์)
// ใช้ตรรกะเดียวกับเฟิร์มแวร์: ขุ่นเกินต่อเนื่อง open_delay_s → เปิด, ปกติต่อเนื่อง close_delay_s → ปิด
//   SERVER_URL=http://localhost:3000 DEVICE_KEY=xxx node tools/simulate.js
require('dotenv').config();

const URL = process.env.SERVER_URL || `http://localhost:${process.env.PORT || 3000}`;
const KEY = process.env.DEVICE_KEY || 'change-me-device-key';

let cfg = { threshold_ntu: 100, open_delay_s: 10, close_delay_s: 30, max_open_s: 900, mode: 'auto' };
const bootId = Math.floor(Math.random() * 2 ** 31);
const start = Date.now();
let valve = false, aboveSince = 0, normalSince = 0, seq = 0;
let events = [];

// สัญญาณความขุ่นจำลอง: ปกติ ~20–60 NTU มีช่วงขุ่นจัดเป็นระยะ
let ntu = 40, spikeUntil = 0;
function nextNtu(now) {
  if (now > spikeUntil && Math.random() < 0.003) spikeUntil = now + 20000 + Math.random() * 40000;
  const target = now < spikeUntil ? 180 + Math.random() * 120 : 35 + Math.random() * 25;
  ntu += (target - ntu) * 0.25 + (Math.random() - 0.5) * 6;
  return Math.max(0, +ntu.toFixed(1));
}

function push(type, reason, v) {
  events.push({ seq: ++seq, type, reason, ntu: v, at: Date.now() });
  console.log(`[event] ${type} (${reason}) ntu=${v}`);
}

function step() {
  const now = Date.now();
  const v = nextNtu(now);
  if (cfg.mode === 'open' && !valve) { valve = true; push('valve_open', 'manual', v); }
  else if (cfg.mode === 'close' && valve) { valve = false; push('valve_close', 'manual', v); }
  else if (cfg.mode === 'auto') {
    const above = v > cfg.threshold_ntu;
    if (above) { normalSince = 0; aboveSince ||= now; } else { aboveSince = 0; normalSince ||= now; }
    if (!valve && above && now - aboveSince >= cfg.open_delay_s * 1000) { valve = true; push('valve_open', 'auto', v); }
    if (valve && !above && now - normalSince >= cfg.close_delay_s * 1000) { valve = false; push('valve_close', 'auto', v); }
  }
  return v;
}

let current = 0;
setInterval(() => { current = step(); }, 500);

async function send() {
  const now = Date.now();
  const body = {
    device_id: 'simulator', boot_id: bootId, uptime_s: Math.round((now - start) / 1000),
    ntu: current, voltage: 3.9, valve: valve ? 1 : 0, sensor_fault: false, max_open_lock: false,
    above_for_s: aboveSince ? Math.round((now - aboveSince) / 1000) : 0,
    normal_for_s: normalSince ? Math.round((now - normalSince) / 1000) : 0,
    mode: cfg.mode, threshold_ntu: cfg.threshold_ntu, rssi: -55, fw: 'sim',
    events: events.map((e) => ({ seq: e.seq, type: e.type, reason: e.reason, ntu: e.ntu, ms_ago: now - e.at })),
  };
  try {
    const res = await fetch(`${URL}/api/device/telemetry`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Key': KEY }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    cfg = { ...cfg, ...j.config };
    events = events.filter((e) => e.seq > j.ack_seq);
    process.stdout.write(`\rNTU ${String(current).padStart(6)}  valve ${valve ? 'OPEN  ' : 'CLOSED'}  mode ${cfg.mode}   `);
  } catch (err) {
    console.error('\n[send]', err.message);
  }
}
setInterval(send, 2000);
console.log(`Simulating device → ${URL}`);
