require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const db = require('./src/db');
const svc = require('./src/service');
const line = require('./src/line');
const monitor = require('./src/monitor');
const discovery = require('./src/discovery');
const { keys, OFFSET_MS } = require('./src/time');

const app = express();
app.disable('x-powered-by');
// เชื่อ X-Forwarded-For เฉพาะจาก tunnel/reverse proxy ที่รันบนเครื่องเดียวกัน (ngrok, cloudflared, nginx)
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// ---------------------------------------------------------------
//  LINE webhook — ต้องใช้ raw body เพื่อตรวจลายเซ็น (วางก่อน express.json)
// ---------------------------------------------------------------
app.post('/api/line/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  if (!line.verifySignature(req.body, req.get('x-line-signature'))) return res.sendStatus(401);
  res.sendStatus(200);
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return; }

  const code = (process.env.LINE_REGISTER_CODE || '').trim();
  const help = `พิมพ์ "สมัคร${code ? ' <รหัส>' : ''}" เพื่อรับการแจ้งเตือน\n"สถานะ" ดูค่าปัจจุบัน\n"ยกเลิก" หยุดรับการแจ้งเตือน`;

  for (const ev of payload.events || []) {
    const src = ev.source || {};
    const id = src.groupId || src.roomId || src.userId;
    try {
      if (ev.type === 'follow' || ev.type === 'join') {
        await line.reply(ev.replyToken, `สวัสดีครับ 👋 ระบบแจ้งเตือนความขุ่นน้ำ\n${help}`);
        continue;
      }
      if (ev.type !== 'message' || ev.message?.type !== 'text' || !id) continue;
      const text = ev.message.text.trim();

      if (/^(สมัคร|register)/i.test(text)) {
        const given = text.replace(/^(สมัคร|register)/i, '').trim();
        if (code && given !== code) {
          await line.reply(ev.replyToken, '❌ รหัสลงทะเบียนไม่ถูกต้อง');
          continue;
        }
        const name = await line.fetchName(src);
        db.prepare(`INSERT INTO line_recipients (id, type, name, active, added_at) VALUES (?, ?, ?, 1, ?)
                    ON CONFLICT(id) DO UPDATE SET active = 1, name = COALESCE(excluded.name, name)`)
          .run(id, src.type || 'user', name, Date.now());
        await line.reply(ev.replyToken, '✅ ลงทะเบียนรับการแจ้งเตือนเรียบร้อย');
      } else if (/^(ยกเลิก|unsubscribe)/i.test(text)) {
        db.prepare('UPDATE line_recipients SET active = 0 WHERE id = ?').run(id);
        await line.reply(ev.replyToken, 'หยุดส่งการแจ้งเตือนแล้ว');
      } else if (/^(สถานะ|status)/i.test(text)) {
        const st = svc.getState();
        const cfg = svc.getConfig();
        const s = svc.summaryCounts();
        const online = st.last_seen && Date.now() - st.last_seen < 60000;
        await line.reply(ev.replyToken,
          `📟 สถานะระบบ (${online ? 'ออนไลน์' : 'ออฟไลน์'})\n` +
          `ความขุ่น: ${st.ntu ?? '-'} NTU / มาตรฐาน ${cfg.threshold_ntu} NTU\n` +
          `วาล์ว: ${st.valve ? 'เปิด 🚰' : 'ปิด'} | โหมด: ${cfg.mode}\n` +
          `เปิดวาล์ววันนี้ ${s.today.count} | เดือนนี้ ${s.month.count} | ปีนี้ ${s.year.count} ครั้ง`);
      } else {
        await line.reply(ev.replyToken, help);
      }
    } catch (err) {
      console.error('[line webhook]', err.message);
    }
  }
});

app.use(express.json({ limit: '256kb' }));

// ---------------------------------------------------------------
//  ESP32 → server
// ---------------------------------------------------------------
function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

app.post('/api/device/telemetry', (req, res) => {
  if (!process.env.DEVICE_KEY || !safeEqual(req.get('X-Device-Key'), process.env.DEVICE_KEY)) return res.sendStatus(401);
  const b = req.body || {};
  if (!Number.isInteger(b.boot_id) || b.boot_id < 0) return res.status(400).json({ error: 'boot_id ไม่ถูกต้อง' });
  if (b.events != null && !Array.isArray(b.events)) return res.status(400).json({ error: 'events ต้องเป็น array' });
  try {
    res.json(svc.ingest(req.body || {}));
  } catch (err) {
    console.error('[telemetry]', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------
//  Dashboard API (อ่านได้ทุกคน, แก้ไขต้องใช้รหัสผู้ดูแล)
// ---------------------------------------------------------------
// จำกัดการเดารหัส: ผิดเกิน 10 ครั้งใน 10 นาที (ต่อ IP) → ล็อก 10 นาที
const authFails = new Map();
const FAIL_LIMIT = 10, FAIL_WINDOW_MS = 10 * 60 * 1000;
function requireAdmin(req, res, next) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return res.status(403).json({ error: 'ยังไม่ได้ตั้ง ADMIN_PASSWORD ในไฟล์ .env — ปิดการแก้ไขไว้เพื่อความปลอดภัย' });
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const rec = authFails.get(ip);
  if (rec && now - rec.first > FAIL_WINDOW_MS) authFails.delete(ip);
  const cur = authFails.get(ip);
  if (cur && cur.n >= FAIL_LIMIT) {
    return res.status(429).json({ error: 'ใส่รหัสผิดหลายครั้ง กรุณารอ 10 นาที' });
  }
  if (safeEqual(req.get('X-Admin-Password'), pw)) return next();
  if (req.get('X-Admin-Password')) {
    if (cur) cur.n++; else authFails.set(ip, { n: 1, first: now });
  }
  res.status(401).json({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of authFails) if (now - r.first > FAIL_WINDOW_MS) authFails.delete(ip);
}, 60000).unref();

app.get('/api/status', (req, res) => {
  const st = svc.getState();
  const cfg = svc.getConfig();
  const offlineMs = (parseInt(process.env.OFFLINE_AFTER_SECONDS || '60', 10)) * 1000;
  const openNow = db.prepare('SELECT start_ts, peak_ntu FROM blowdowns WHERE end_ts IS NULL ORDER BY start_ts DESC LIMIT 1').get();
  res.json({
    now: Date.now(),
    online: !!st.last_seen && Date.now() - st.last_seen < offlineMs,
    device: st,
    config: cfg,
    open_blowdown: openNow || null,
    counts: svc.summaryCounts(),
    line: { enabled: line.enabled(), recipients: db.prepare('SELECT COUNT(*) c FROM line_recipients WHERE active = 1').get().c },
  });
});

app.get('/api/readings', (req, res) => {
  const minutes = Math.min(Math.max(parseInt(req.query.minutes, 10) || 60, 5), 60 * 24 * 14);
  res.json(svc.readings(minutes));
});

app.get('/api/stats/daily', (req, res) => {
  res.json(svc.dailyStats(Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 366)));
});

app.get('/api/stats/monthly', (req, res) => {
  const year = parseInt(req.query.year, 10) || parseInt(keys(Date.now()).year, 10);
  res.json(svc.monthlyStats(year));
});

app.get('/api/stats/yearly', (req, res) => res.json(svc.yearlyStats()));

app.get('/api/events', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 500);
  res.json(db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT ?').all(limit));
});

app.get('/api/blowdowns', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 1000);
  res.json(db.prepare('SELECT * FROM blowdowns ORDER BY start_ts DESC LIMIT ?').all(limit));
});

app.get('/api/export/blowdowns.csv', (req, res) => {
  const rows = db.prepare('SELECT * FROM blowdowns ORDER BY start_ts').all();
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  // เวลาท้องถิ่น (ตาม TZ_OFFSET_MINUTES) รูปแบบ YYYY-MM-DD HH:mm:ss เปิดใน Excel ได้ตรง
  const local = (t) => (t ? new Date(t + OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ') : '');
  const lines = ['id,start_local,end_local,duration_s,start_ntu,peak_ntu,end_ntu,reason,close_reason,day,start_utc,end_utc'];
  for (const r of rows) {
    lines.push([r.id, local(r.start_ts), local(r.end_ts), r.duration_s != null ? r.duration_s.toFixed(1) : '',
      r.start_ntu ?? '', r.peak_ntu ?? '', r.end_ntu ?? '', r.reason ?? '', r.close_reason ?? '', r.day_key,
      iso(r.start_ts), iso(r.end_ts)].join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="blowdowns.csv"');
  res.send('﻿' + lines.join('\n'));
});

app.post('/api/auth/check', requireAdmin, (req, res) => res.json({ ok: true }));

app.put('/api/config', requireAdmin, (req, res) => {
  const b = req.body || {};
  const cur = svc.getConfig();
  const num = (v, min, max, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
  };
  const next = {
    threshold_ntu: num(b.threshold_ntu, 0, 3000, cur.threshold_ntu),
    open_delay_s: Math.round(num(b.open_delay_s, 1, 3600, cur.open_delay_s)),
    close_delay_s: Math.round(num(b.close_delay_s, 1, 3600, cur.close_delay_s)),
    max_open_s: Math.round(num(b.max_open_s, 0, 86400, cur.max_open_s)),
    clean_voltage: num(b.clean_voltage, 2.5, 5, cur.clean_voltage),
    mode: ['auto', 'open', 'close'].includes(b.mode) ? b.mode : cur.mode,
    alert_on_open: b.alert_on_open == null ? cur.alert_on_open : (b.alert_on_open ? 1 : 0),
    alert_on_close: b.alert_on_close == null ? cur.alert_on_close : (b.alert_on_close ? 1 : 0),
    alert_offline: b.alert_offline == null ? cur.alert_offline : (b.alert_offline ? 1 : 0),
    daily_summary_hour: Math.round(num(b.daily_summary_hour, -1, 23, cur.daily_summary_hour)),
  };
  db.prepare(`UPDATE config SET threshold_ntu=@threshold_ntu, open_delay_s=@open_delay_s, close_delay_s=@close_delay_s,
    max_open_s=@max_open_s, clean_voltage=@clean_voltage, mode=@mode, alert_on_open=@alert_on_open,
    alert_on_close=@alert_on_close, alert_offline=@alert_offline, daily_summary_hour=@daily_summary_hour WHERE id = 1`).run(next);
  if (next.mode !== cur.mode) {
    const label = { auto: 'อัตโนมัติ', open: 'บังคับเปิดวาล์ว', close: 'บังคับปิดวาล์ว' }[next.mode];
    svc.notify('mode', 'info', `🛠️ เปลี่ยนโหมดการทำงานเป็น "${label}" จากเว็บแอป`);
  }
  res.json(svc.getConfig());
});

// คาลิเบรต: ใช้แรงดันปัจจุบันเป็นค่า "น้ำสะอาด" (จุ่มเซ็นเซอร์ในน้ำสะอาดก่อนกด)
app.post('/api/calibrate', requireAdmin, (req, res) => {
  const st = svc.getState();
  const offlineMs = (parseInt(process.env.OFFLINE_AFTER_SECONDS || '60', 10)) * 1000;
  if (!st.last_seen || Date.now() - st.last_seen > offlineMs) return res.status(400).json({ error: 'อุปกรณ์ออฟไลน์ — คาลิเบรตได้เมื่อบอร์ดออนไลน์เท่านั้น' });
  if (st.sensor_fault) return res.status(400).json({ error: 'เซ็นเซอร์ผิดปกติ ตรวจสอบการต่อสายก่อนคาลิเบรต' });
  if (!st.voltage || st.voltage < 2.5 || st.voltage > 5) return res.status(400).json({ error: 'แรงดันเซ็นเซอร์ผิดปกติ (ต้องอยู่ระหว่าง 2.5–5 V) ตรวจสอบการต่อสาย' });
  db.prepare('UPDATE config SET clean_voltage = ? WHERE id = 1').run(st.voltage);
  res.json({ clean_voltage: st.voltage });
});

app.get('/api/line/recipients', requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT id, type, name, active, added_at FROM line_recipients ORDER BY added_at DESC').all());
});

app.delete('/api/line/recipients/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM line_recipients WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/line/test', requireAdmin, async (req, res) => {
  if (!line.enabled()) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN' });
  try {
    const n = await line.broadcast('🔔 ทดสอบการแจ้งเตือนจากระบบตรวจวัดความขุ่นน้ำ');
    res.json({ sent: n });
  } catch (err) {
    res.status(502).json({ error: `ส่งไม่สำเร็จ: ${err.message}` });
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/vendor/chart.umd.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js')));
app.use(express.static(path.join(__dirname, 'public')));

// ข้อผิดพลาดที่ไม่คาดคิด → ตอบ JSON แทนหน้า HTML
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON ไม่ถูกต้อง' });
  console.error('[error]', err);
  res.status(500).json({ error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์' });
});

function checkEnv() {
  const warn = (m) => console.warn(`⚠️  ${m}`);
  const k = process.env.DEVICE_KEY || '';
  if (!k) warn('ยังไม่ได้ตั้ง DEVICE_KEY — ESP32 จะส่งข้อมูลไม่ได้');
  else if (k === 'change-me-device-key' || k.length < 12) warn('DEVICE_KEY ยังเป็นค่าตัวอย่างหรือสั้นเกินไป — ควรเปลี่ยนเป็นรหัสสุ่มยาว ≥ 12 ตัว (แก้ทั้ง .env และ secrets.h)');
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!pw) warn('ยังไม่ได้ตั้ง ADMIN_PASSWORD — ปิดการแก้ไขค่าตั้ง/สั่งวาล์วจากเว็บไว้');
  else if (pw === 'change-me-admin' || pw.length < 8) warn('ADMIN_PASSWORD ยังเป็นค่าตัวอย่างหรือสั้นเกินไป — ควรเปลี่ยนก่อนใช้งานจริง');
  if (!line.enabled()) console.warn('ℹ️  ยังไม่ได้ตั้งค่า LINE OA — การแจ้งเตือนจะแสดงเฉพาะบนเว็บ');
  else if (!process.env.LINE_CHANNEL_SECRET) warn('มี LINE_CHANNEL_ACCESS_TOKEN แต่ไม่มี LINE_CHANNEL_SECRET — webhook (คำสั่ง "สมัคร") จะใช้ไม่ได้');
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`AquaGuard server: http://localhost:${PORT}`);
    const lan = discovery.lanAddresses();
    for (const a of lan) console.log(`  เปิดจากมือถือ/คอมอื่นใน Wi-Fi เดียวกัน: http://${a.address}:${PORT}   (${a.name})`);
    checkEnv();
  });
  const dport = parseInt(process.env.DISCOVERY_PORT ?? '41234', 10);
  if (process.env.DEVICE_KEY && dport > 0) {
    discovery.start({ port: dport, httpPort: PORT, key: process.env.DEVICE_KEY });
    console.log(`  บอร์ดที่ตั้ง SERVER_URL "auto" จะค้นหาเซิร์ฟเวอร์นี้เองผ่าน UDP ${dport}`);
  }
  monitor.start();
}

module.exports = app;
