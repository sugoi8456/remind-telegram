// งานเบื้องหลัง: ตรวจอุปกรณ์ออฟไลน์, สรุปประจำวันทาง LINE, ลบข้อมูลดิบเก่า
const db = require('./db');
const svc = require('./service');
const { keys, fmtThai, fmtDuration } = require('./time');

const OFFLINE_AFTER_MS = (parseInt(process.env.OFFLINE_AFTER_SECONDS || '60', 10)) * 1000;
const RETENTION_MS = (parseInt(process.env.RAW_RETENTION_DAYS || '14', 10)) * 86400000;

function checkOffline() {
  const st = svc.getState();
  const cfg = svc.getConfig();
  if (!st.last_seen || st.offline_alerted) return;
  if (Date.now() - st.last_seen > OFFLINE_AFTER_MS) {
    db.prepare('UPDATE device_state SET offline_alerted = 1 WHERE id = 1').run();
    svc.notify('offline', 'serious',
      `📴 อุปกรณ์ขาดการเชื่อมต่อ\nได้รับข้อมูลล่าสุดเมื่อ ${fmtThai(st.last_seen)}\n` +
      `สถานะวาล์วล่าสุด: ${st.valve ? 'เปิด' : 'ปิด'}\n(บอร์ดยังควบคุมวาล์วเองได้แม้ไม่มีอินเทอร์เน็ต)`,
      { push: !!cfg.alert_offline });
  }
}

function dailySummary() {
  const cfg = svc.getConfig();
  const now = Date.now();
  const k = keys(now);
  if (cfg.daily_summary_hour < 0 || k.hourOfDay !== cfg.daily_summary_hour) return;
  if (cfg.last_summary_date === k.day) return;
  db.prepare('UPDATE config SET last_summary_date = ? WHERE id = 1').run(k.day);

  const s = svc.summaryCounts(now);
  const today = svc.dailyStats(1)[0];
  const st = svc.getState();
  svc.notify('daily_summary', 'info',
    `📊 สรุปประจำวัน ${fmtThai(now).slice(0, 10)}\n` +
    `• โบลว์น้ำออกวันนี้: ${s.today.count} ครั้ง (รวม ${fmtDuration(s.today.open_s)})\n` +
    `• เดือนนี้: ${s.month.count} ครั้ง | ปีนี้: ${s.year.count} ครั้ง\n` +
    `• ความขุ่นเฉลี่ยวันนี้: ${today.avg_ntu ?? '-'} NTU (สูงสุด ${today.max_ntu ?? '-'})\n` +
    `• เวลาน้ำขุ่นเกินมาตรฐาน: ${today.turbid_min} นาที\n` +
    `• ตอนนี้: ${st.ntu ?? '-'} NTU, วาล์ว${st.valve ? 'เปิด' : 'ปิด'}`);
}

function cleanup() {
  db.prepare('DELETE FROM readings WHERE ts < ?').run(Date.now() - RETENTION_MS);
  db.prepare('DELETE FROM events WHERE ts < ?').run(Date.now() - 365 * 86400000);
}

function start() {
  setInterval(checkOffline, 10000);
  setInterval(dailySummary, 60000);
  setInterval(cleanup, 3600000);
  cleanup();
}

module.exports = { start };
