const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'turbidity.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  -- ค่าตั้งระบบ (แถวเดียว) — ส่งให้ ESP32 ทุกครั้งที่ส่งข้อมูลขึ้นมา
  CREATE TABLE IF NOT EXISTS config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    threshold_ntu REAL NOT NULL DEFAULT 5,
    open_delay_s INTEGER NOT NULL DEFAULT 10,
    close_delay_s INTEGER NOT NULL DEFAULT 10,
    max_open_s INTEGER NOT NULL DEFAULT 30,
    clean_voltage REAL NOT NULL DEFAULT 4.2,
    mode TEXT NOT NULL DEFAULT 'auto',
    alert_on_open INTEGER NOT NULL DEFAULT 1,
    alert_on_close INTEGER NOT NULL DEFAULT 1,
    alert_offline INTEGER NOT NULL DEFAULT 1,
    daily_summary_hour INTEGER NOT NULL DEFAULT 18,
    last_summary_date TEXT
  );

  -- สถานะล่าสุดของอุปกรณ์
  CREATE TABLE IF NOT EXISTS device_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    device_id TEXT,
    boot_id INTEGER,
    last_ack_seq INTEGER NOT NULL DEFAULT 0,
    last_seen INTEGER,
    ntu REAL, voltage REAL, valve INTEGER NOT NULL DEFAULT 0,
    sensor_fault INTEGER NOT NULL DEFAULT 0,
    max_open_lock INTEGER NOT NULL DEFAULT 0,
    above_for_s INTEGER, normal_for_s INTEGER,
    rssi INTEGER, uptime_s INTEGER, fw TEXT, mode TEXT,
    offline_alerted INTEGER NOT NULL DEFAULT 0
  );

  -- ค่าดิบ (เก็บตาม RAW_RETENTION_DAYS)
  CREATE TABLE IF NOT EXISTS readings (
    ts INTEGER NOT NULL,
    ntu REAL NOT NULL,
    valve INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_readings_ts ON readings(ts);

  -- สรุปรายชั่วโมง (เก็บถาวร) → ใช้ทำสถิติรายวัน/เดือน/ปี
  CREATE TABLE IF NOT EXISTS hourly (
    hour_key TEXT PRIMARY KEY,
    day_key TEXT NOT NULL, month_key TEXT NOT NULL, year_key TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    sum_ntu REAL NOT NULL DEFAULT 0,
    min_ntu REAL, max_ntu REAL,
    above_s REAL NOT NULL DEFAULT 0,   -- วินาทีที่น้ำขุ่นเกินค่ามาตรฐาน
    open_s REAL NOT NULL DEFAULT 0     -- วินาทีที่วาล์วเปิด
  );
  CREATE INDEX IF NOT EXISTS idx_hourly_day ON hourly(day_key);
  CREATE INDEX IF NOT EXISTS idx_hourly_month ON hourly(month_key);

  -- การโบลว์น้ำออก 1 แถว = วาล์วเปิด 1 ครั้ง
  CREATE TABLE IF NOT EXISTS blowdowns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_ts INTEGER NOT NULL,
    end_ts INTEGER,
    duration_s REAL,
    start_ntu REAL, end_ntu REAL, peak_ntu REAL,
    reason TEXT, close_reason TEXT,
    day_key TEXT NOT NULL, month_key TEXT NOT NULL, year_key TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_blow_day ON blowdowns(day_key);
  CREATE INDEX IF NOT EXISTS idx_blow_month ON blowdowns(month_key);

  -- บันทึกเหตุการณ์/การแจ้งเตือน
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL,
    line_sent INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

  -- ผู้รับแจ้งเตือนทาง LINE OA (user หรือ group)
  CREATE TABLE IF NOT EXISTS line_recipients (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    added_at INTEGER NOT NULL
  );
`);

db.prepare('INSERT OR IGNORE INTO config (id) VALUES (1)').run();

// อัปเกรดฐานข้อมูลเดิม: ชุดก่อนหน้าตั้งค่าเริ่มต้นไว้ 4 NTU ซึ่งต่ำเกินความละเอียดของเซ็นเซอร์ → ปรับเป็น 100 NTU (ทำครั้งเดียว)
if (db.pragma('user_version', { simple: true }) < 2) {
  db.prepare('UPDATE config SET threshold_ntu = 100 WHERE id = 1 AND threshold_ntu = 4').run();
  db.pragma('user_version = 2');
}
// v3: สลับตรรกะ (น้ำใส → เปิด, น้ำขุ่น → ปิด) + เวลาใหม่ เปิด 10 วิ / ปิด 10 วิ / เปิดนานสุด 30 วิ
if (db.pragma('user_version', { simple: true }) < 3) {
  db.prepare('UPDATE config SET open_delay_s = 10, close_delay_s = 10, max_open_s = 30 WHERE id = 1').run();
  db.pragma('user_version = 3');
}
// v4: ค่ามาตรฐานใหม่ 5.0 NTU (เปลี่ยนเฉพาะฐานข้อมูลที่ยังใช้ค่าเริ่มต้นเดิม 100)
if (db.pragma('user_version', { simple: true }) < 4) {
  db.prepare('UPDATE config SET threshold_ntu = 5 WHERE id = 1 AND threshold_ntu = 100').run();
  db.pragma('user_version = 4');
}
db.prepare('INSERT OR IGNORE INTO device_state (id) VALUES (1)').run();

module.exports = db;
