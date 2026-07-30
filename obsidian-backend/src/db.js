const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'obsidian.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    telegram_chat_id TEXT,
    reminder_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_offset_minutes INTEGER NOT NULL DEFAULT 30,
    overdue_enabled INTEGER NOT NULL DEFAULT 1,
    digest_enabled INTEGER NOT NULL DEFAULT 1,
    digest_hour_local INTEGER NOT NULL DEFAULT 8,
    assign_enabled INTEGER NOT NULL DEFAULT 0,
    last_digest_date TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    due_at TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notification_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    UNIQUE(task_id, type)
  );

  CREATE TABLE IF NOT EXISTS link_tokens (
    token TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );
`);

// Seed a single config row if it doesn't exist yet (this is a single-user system).
const configExists = db.prepare('SELECT 1 FROM config WHERE id = 1').get();
if (!configExists) {
  db.prepare(`
    INSERT INTO config (id, reminder_enabled, reminder_offset_minutes, overdue_enabled, digest_enabled, digest_hour_local, assign_enabled)
    VALUES (1, 1, 30, 1, 1, 8, 0)
  `).run();
}

// Seed a few example tasks on first run so the UI isn't empty.
const taskCount = db.prepare('SELECT COUNT(*) as c FROM tasks').get().c;
if (taskCount === 0) {
  const now = Date.now();
  const insert = db.prepare(`
    INSERT INTO tasks (id, title, category, priority, due_at, done, created_at)
    VALUES (@id, @title, @category, @priority, @due_at, @done, @created_at)
  `);
  const seed = [
    { title: 'ติดตั้งแพตช์ระบบตรวจสอบ v2.3', category: 'ปฏิบัติการ', priority: 'critical', offsetMs: 36 * 60000 },
    { title: 'ทบทวนรายงานสรุปเหตุการณ์', category: 'งาน', priority: 'high', offsetMs: 4 * 3600000 },
    { title: 'เติมน้ำมันเครื่องปั่นไฟสำรอง', category: 'ซ่อมบำรุง', priority: 'medium', offsetMs: -3 * 3600000 },
  ];
  seed.forEach((t, i) => {
    insert.run({
      id: 'seed-' + i,
      title: t.title,
      category: t.category,
      priority: t.priority,
      due_at: new Date(now + t.offsetMs).toISOString(),
      done: 0,
      created_at: new Date(now).toISOString(),
    });
  });
}

module.exports = db;
