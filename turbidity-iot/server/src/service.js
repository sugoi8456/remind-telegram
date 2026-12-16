// แกนหลักของระบบ: รับข้อมูลจาก ESP32, บันทึกสถิติ, สร้างการแจ้งเตือน
const db = require('./db');
const line = require('./line');
const { keys, fmtThai, fmtDuration } = require('./time');

const getConfig = () => db.prepare('SELECT * FROM config WHERE id = 1').get();
const getState = () => db.prepare('SELECT * FROM device_state WHERE id = 1').get();

// ---------------------------------------------------------------
//  แจ้งเตือน: บันทึกลงตาราง events + ส่ง LINE OA
// ---------------------------------------------------------------
function notify(type, level, message, { push = true } = {}) {
  const info = db.prepare('INSERT INTO events (ts, type, level, message) VALUES (?, ?, ?, ?)')
    .run(Date.now(), type, level, message);
  if (push && line.enabled()) {
    line.broadcast(message)
      .then((n) => n && db.prepare('UPDATE events SET line_sent = ? WHERE id = ?').run(n, info.lastInsertRowid))
      .catch((err) => console.error('[notify]', err.message));
  }
}

// ---------------------------------------------------------------
//  สรุปรายชั่วโมง
// ---------------------------------------------------------------
const upsertHourly = db.prepare(`
  INSERT INTO hourly (hour_key, day_key, month_key, year_key, n, sum_ntu, min_ntu, max_ntu, above_s, open_s)
  VALUES (@hour, @day, @month, @year, 1, @ntu, @ntu, @ntu, @above_s, @open_s)
  ON CONFLICT(hour_key) DO UPDATE SET
    n = n + 1,
    sum_ntu = sum_ntu + @ntu,
    min_ntu = MIN(min_ntu, @ntu),
    max_ntu = MAX(max_ntu, @ntu),
    above_s = above_s + @above_s,
    open_s  = open_s + @open_s
`);

// ---------------------------------------------------------------
//  เหตุการณ์จากอุปกรณ์ → ตาราง blowdowns
// ---------------------------------------------------------------
function openBlowdown(ts, ntu, reason) {
  // กันข้อมูลค้าง: ถ้ามีรายการที่ยังไม่ปิด (เช่น เหตุการณ์ปิดหายระหว่างทาง) ให้ปิดก่อน
  const dangling = db.prepare('SELECT id, start_ts FROM blowdowns WHERE end_ts IS NULL').all();
  for (const d of dangling) {
    const end = Math.max(d.start_ts, ts);
    db.prepare("UPDATE blowdowns SET end_ts = ?, duration_s = ?, close_reason = 'unknown' WHERE id = ?")
      .run(end, (end - d.start_ts) / 1000, d.id);
  }
  const k = keys(ts);
  db.prepare(`INSERT INTO blowdowns (start_ts, start_ntu, peak_ntu, reason, day_key, month_key, year_key)
              VALUES (?, ?, ?, ?, ?, ?, ?)`).run(ts, ntu, ntu, reason, k.day, k.month, k.year);
}

function closeBlowdown(ts, ntu, reason) {
  const open = db.prepare('SELECT * FROM blowdowns WHERE end_ts IS NULL ORDER BY start_ts DESC LIMIT 1').get();
  if (!open) return null;
  const dur = Math.max(0, (ts - open.start_ts) / 1000);
  db.prepare('UPDATE blowdowns SET end_ts = ?, duration_s = ?, end_ntu = ?, close_reason = ? WHERE id = ?')
    .run(ts, dur, ntu, reason, open.id);
  return { ...open, duration_s: dur };
}

const REASON_TH = {
  auto: 'อัตโนมัติ (ค่าความขุ่น)',
  manual: 'สั่งงานด้วยมือจากเว็บ',
  fault: 'เซ็นเซอร์ผิดปกติ',
  max_open: 'เปิดนานเกินกำหนด',
  reboot: 'อุปกรณ์รีสตาร์ท',
};

function handleDeviceEvent(ev, ts, cfg) {
  const ntu = typeof ev.ntu === 'number' ? ev.ntu : null;
  switch (ev.type) {
    case 'valve_open': {
      openBlowdown(ts, ntu, ev.reason);
      const k = keys(ts);
      const today = db.prepare('SELECT COUNT(*) c FROM blowdowns WHERE day_key = ?').get(k.day).c;
      notify('valve_open', 'warning',
        `🚰 เปิดวาล์ว${ev.reason === 'auto' ? ' — น้ำขุ่นเกินมาตรฐาน' : ''}\n` +
        `ความขุ่น: ${ntu ?? '-'} NTU (มาตรฐาน ${cfg.threshold_ntu} NTU)\n` +
        `สาเหตุ: ${REASON_TH[ev.reason] || ev.reason}\n` +
        `เวลา: ${fmtThai(ts)}\n` +
        `วันนี้เปิดวาล์วแล้ว ${today} ครั้ง`,
        { push: !!cfg.alert_on_open });
      break;
    }
    case 'valve_close': {
      const b = closeBlowdown(ts, ntu, ev.reason);
      const closeHead = { auto: '✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน', max_open: '⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด' }[ev.reason] || '✅ ปิดวาล์ว';
      notify('valve_close', ev.reason === 'max_open' ? 'warning' : 'good',
        `${closeHead}\n` +
        `ความขุ่น: ${ntu ?? '-'} NTU\n` +
        (b ? `เปิดนาน: ${fmtDuration(b.duration_s)} (สูงสุด ${b.peak_ntu ?? '-'} NTU)\n` : '') +
        `สาเหตุ: ${REASON_TH[ev.reason] || ev.reason}\n` +
        `เวลา: ${fmtThai(ts)}`,
        { push: !!cfg.alert_on_close });
      break;
    }
    case 'max_open':
      notify('max_open', 'warning',
        `⏱ วาล์วเปิดครบ ${fmtDuration(cfg.max_open_s)} (เวลาสูงสุด) ระบบปิดวาล์วแล้ว\n` +
        `ความขุ่นตอนนี้ ${ntu ?? '-'} NTU — เริ่มวัดความขุ่นใหม่: ถ้ายังขุ่นต่อเนื่อง ${fmtDuration(cfg.open_delay_s)} จะเปิดรอบใหม่\nเวลา: ${fmtThai(ts)}`);
      break;
    case 'sensor_fault':
      notify('sensor_fault', 'critical',
        `⚠️ เซ็นเซอร์ความขุ่นผิดปกติ (สัญญาณหาย/สายหลุด)\nระบบปิดวาล์วไว้ก่อน\nเวลา: ${fmtThai(ts)}`);
      break;
    case 'sensor_ok':
      notify('sensor_ok', 'good', `✅ เซ็นเซอร์ความขุ่นกลับมาทำงานปกติ\nเวลา: ${fmtThai(ts)}`);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------
//  รับ telemetry
// ---------------------------------------------------------------
const ingest = db.transaction((body) => {
  const now = Date.now();
  const cfg = getConfig();
  const st = getState();

  // อุปกรณ์บูตใหม่ → เริ่มนับลำดับเหตุการณ์ใหม่ และปิดรายการโบลว์ที่ค้าง
  let lastAck = st.last_ack_seq || 0;
  if (st.boot_id !== body.boot_id) {
    lastAck = 0;
    if (st.boot_id != null) {
      const b = closeBlowdown(now, body.ntu, 'reboot');
      // บอร์ดบูตใหม่จะกลับเป็นโหมดอัตโนมัติเสมอ → ให้ค่าบนเซิร์ฟเวอร์ตรงกัน (ไม่สั่งเปิดวาล์วค้างไว้หลังไฟดับ)
      let modeNote = '';
      if (cfg.mode !== 'auto') {
        db.prepare("UPDATE config SET mode = 'auto' WHERE id = 1").run();
        cfg.mode = 'auto';
        modeNote = '\nโหมดถูกตั้งกลับเป็น "อัตโนมัติ"';
      }
      notify('reboot', 'info', `🔄 อุปกรณ์รีสตาร์ท${b ? ' (ปิดรายการเปิดวาล์วที่ค้างอยู่)' : ''}${modeNote}\nเวลา: ${fmtThai(now)}`, { push: false });
    }
  }

  // เหตุการณ์ (เรียงตาม seq, ข้ามที่เคยรับแล้ว)
  const events = Array.isArray(body.events) ? [...body.events].sort((a, b) => a.seq - b.seq) : [];
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || !Number.isInteger(ev.seq) || ev.seq <= lastAck) continue;
    const ts = now - Math.max(0, Number(ev.ms_ago) || 0);
    handleDeviceEvent(ev, ts, cfg);
    lastAck = ev.seq;
  }

  // สถิติรายชั่วโมง (ไม่นับช่วงที่เซ็นเซอร์เสีย)
  const ntu = Number(body.ntu);
  const valve = body.valve ? 1 : 0;
  if (!body.sensor_fault && Number.isFinite(ntu)) {
    const dt = st.last_seen ? Math.min(30, Math.max(0, (now - st.last_seen) / 1000)) : 0;
    const k = keys(now);
    upsertHourly.run({
      hour: k.hour, day: k.day, month: k.month, year: k.year, ntu,
      above_s: st.ntu != null && st.ntu > cfg.threshold_ntu ? dt : 0,
      open_s: st.valve ? dt : 0,
    });
    db.prepare('INSERT INTO readings (ts, ntu, valve) VALUES (?, ?, ?)').run(now, ntu, valve);
    if (valve) {
      db.prepare('UPDATE blowdowns SET peak_ntu = MAX(COALESCE(peak_ntu, 0), ?) WHERE end_ts IS NULL').run(ntu);
    }
  }

  const wasOffline = st.offline_alerted === 1;
  db.prepare(`UPDATE device_state SET
      device_id = ?, boot_id = ?, last_ack_seq = ?, last_seen = ?, ntu = ?, voltage = ?, valve = ?,
      sensor_fault = ?, max_open_lock = ?, above_for_s = ?, normal_for_s = ?, rssi = ?, uptime_s = ?,
      fw = ?, mode = ?, offline_alerted = 0
    WHERE id = 1`).run(
    String(body.device_id || ''), body.boot_id ?? null, lastAck, now,
    Number.isFinite(ntu) ? ntu : null, Number(body.voltage) || null, valve,
    body.sensor_fault ? 1 : 0, body.max_open_lock ? 1 : 0,
    body.above_for_s ?? null, body.normal_for_s ?? null,
    body.rssi ?? null, body.uptime_s ?? null, String(body.fw || ''), String(body.mode || ''),
  );
  if (wasOffline && cfg.alert_offline) {
    notify('online', 'good', `📶 อุปกรณ์กลับมาออนไลน์\nความขุ่นปัจจุบัน ${ntu} NTU\nเวลา: ${fmtThai(now)}`);
  }

  return {
    ack_seq: lastAck,
    config: {
      threshold_ntu: cfg.threshold_ntu,
      open_delay_s: cfg.open_delay_s,
      close_delay_s: cfg.close_delay_s,
      max_open_s: cfg.max_open_s,
      clean_voltage: cfg.clean_voltage,
      mode: cfg.mode,
    },
  };
});

// ---------------------------------------------------------------
//  สถิติ
// ---------------------------------------------------------------
function summaryCounts(now = Date.now()) {
  const k = keys(now);
  const q = (col, v) => db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(duration_s),0) s FROM blowdowns WHERE ${col} = ?`).get(v);
  const d = q('day_key', k.day), m = q('month_key', k.month), y = q('year_key', k.year);
  return {
    today: { count: d.c, open_s: d.s },
    month: { count: m.c, open_s: m.s },
    year: { count: y.c, open_s: y.s },
    total: db.prepare('SELECT COUNT(*) c FROM blowdowns').get().c,
  };
}

function dailyStats(days) {
  const { lastNDays } = require('./time');
  const list = lastNDays(days);
  const from = list[0];
  const blow = Object.fromEntries(db.prepare(
    `SELECT day_key, COUNT(*) c, COALESCE(SUM(duration_s),0) s FROM blowdowns WHERE day_key >= ? GROUP BY day_key`,
  ).all(from).map((r) => [r.day_key, r]));
  const hr = Object.fromEntries(db.prepare(
    `SELECT day_key, SUM(sum_ntu)/SUM(n) avg, MAX(max_ntu) mx, SUM(above_s) above FROM hourly WHERE day_key >= ? GROUP BY day_key`,
  ).all(from).map((r) => [r.day_key, r]));
  return list.map((d) => ({
    day: d,
    blowdowns: blow[d]?.c || 0,
    open_min: +((blow[d]?.s || 0) / 60).toFixed(1),
    avg_ntu: hr[d] ? +hr[d].avg.toFixed(1) : null,
    max_ntu: hr[d] ? +hr[d].mx.toFixed(1) : null,
    turbid_min: hr[d] ? +(hr[d].above / 60).toFixed(1) : 0,
  }));
}

function monthlyStats(year) {
  const blow = Object.fromEntries(db.prepare(
    `SELECT month_key, COUNT(*) c, COALESCE(SUM(duration_s),0) s, MAX(peak_ntu) pk FROM blowdowns WHERE year_key = ? GROUP BY month_key`,
  ).all(String(year)).map((r) => [r.month_key, r]));
  const hr = Object.fromEntries(db.prepare(
    `SELECT month_key, SUM(sum_ntu)/SUM(n) avg, MIN(min_ntu) mn, MAX(max_ntu) mx, SUM(above_s) above, SUM(n) n
     FROM hourly WHERE year_key = ? GROUP BY month_key`,
  ).all(String(year)).map((r) => [r.month_key, r]));
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    const h = hr[key], b = blow[key];
    out.push({
      month: key,
      blowdowns: b?.c || 0,
      open_min: +((b?.s || 0) / 60).toFixed(1),
      avg_ntu: h ? +h.avg.toFixed(1) : null,
      min_ntu: h ? +h.mn.toFixed(1) : null,
      max_ntu: h ? +h.mx.toFixed(1) : null,
      turbid_hours: h ? +(h.above / 3600).toFixed(2) : 0,
    });
  }
  return out;
}

function yearlyStats() {
  const blow = db.prepare(
    `SELECT year_key, COUNT(*) c, COALESCE(SUM(duration_s),0) s FROM blowdowns GROUP BY year_key`,
  ).all();
  const hr = Object.fromEntries(db.prepare(
    `SELECT year_key, SUM(sum_ntu)/SUM(n) avg, MAX(max_ntu) mx, SUM(above_s) above FROM hourly GROUP BY year_key`,
  ).all().map((r) => [r.year_key, r]));
  const years = new Set([...blow.map((b) => b.year_key), ...Object.keys(hr), keys(Date.now()).year]);
  const bm = Object.fromEntries(blow.map((b) => [b.year_key, b]));
  return [...years].sort().reverse().map((y) => ({
    year: y,
    blowdowns: bm[y]?.c || 0,
    open_hours: +((bm[y]?.s || 0) / 3600).toFixed(2),
    avg_ntu: hr[y] ? +hr[y].avg.toFixed(1) : null,
    max_ntu: hr[y] ? +hr[y].mx.toFixed(1) : null,
    turbid_hours: hr[y] ? +(hr[y].above / 3600).toFixed(2) : 0,
  }));
}

function readings(minutes) {
  const since = Date.now() - minutes * 60000;
  const rows = db.prepare('SELECT ts, ntu, valve FROM readings WHERE ts >= ? ORDER BY ts').all(since);
  const max = 720;
  if (rows.length <= max) return rows;
  // ย่อจำนวนจุด: เฉลี่ยเป็นช่วง ๆ (และคงสถานะวาล์วเปิดถ้ามีในช่วงนั้น)
  const step = Math.ceil(rows.length / max);
  const out = [];
  for (let i = 0; i < rows.length; i += step) {
    const chunk = rows.slice(i, i + step);
    out.push({
      ts: chunk[Math.floor(chunk.length / 2)].ts,
      ntu: +(chunk.reduce((a, r) => a + r.ntu, 0) / chunk.length).toFixed(1),
      valve: chunk.some((r) => r.valve) ? 1 : 0,
    });
  }
  return out;
}

module.exports = {
  getConfig, getState, notify, ingest,
  summaryCounts, dailyStats, monthlyStats, yearlyStats, readings,
};
