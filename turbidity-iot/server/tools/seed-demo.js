// ⚠️ สร้าง "ข้อมูลตัวอย่าง" ย้อนหลังเพื่อดูหน้าตาแดชบอร์ดเท่านั้น — อย่ารันบนระบบจริง
//   node tools/seed-demo.js            (ใส่ข้อมูลย้อนหลัง 400 วัน)
//   node tools/seed-demo.js --clear    (ลบสถิติทั้งหมด)
require('dotenv').config();
const db = require('../src/db');
const { keys } = require('../src/time');

if (process.argv.includes('--clear')) {
  db.exec('DELETE FROM hourly; DELETE FROM blowdowns; DELETE FROM readings; DELETE FROM events;');
  console.log('cleared');
  process.exit(0);
}

const DAYS = 400;
const now = Date.now();
let rnd = 42;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

const insH = db.prepare(`INSERT OR REPLACE INTO hourly (hour_key, day_key, month_key, year_key, n, sum_ntu, min_ntu, max_ntu, above_s, open_s)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const insB = db.prepare(`INSERT INTO blowdowns (start_ts, end_ts, duration_s, start_ntu, end_ntu, peak_ntu, reason, close_reason, day_key, month_key, year_key)
  VALUES (?, ?, ?, ?, ?, ?, 'auto', 'auto', ?, ?, ?)`);

db.transaction(() => {
  for (let h = DAYS * 24; h > 0; h--) {
    const ts = now - h * 3600000;
    const k = keys(ts);
    const month = parseInt(k.month.slice(5), 10);
    const rainy = month >= 6 && month <= 10;            // ฤดูฝนน้ำขุ่นกว่า
    const base = rainy ? 60 : 35;
    const avg = base + rand() * 20;
    const spike = rand() < (rainy ? 0.08 : 0.03);
    const mx = spike ? 130 + rand() * 200 : avg + rand() * 15;
    const openS = spike ? 60 + rand() * 300 : 0;
    insH.run(k.hour, k.day, k.month, k.year, 720, avg * 720, Math.max(0, avg - 15), mx, openS * 0.8, openS);
    if (spike) insB.run(ts, ts + openS * 1000, openS, 120 + rand() * 30, 80 + rand() * 15, mx, k.day, k.month, k.year);
  }
})();
console.log(`seeded ${DAYS} days of demo statistics`);
