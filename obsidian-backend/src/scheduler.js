const cron = require('node-cron');
const db = require('./db');
const telegram = require('./telegram');

const TZ = process.env.APP_TIMEZONE || 'Asia/Bangkok';

function localParts(date) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return { dateStr: `${parts.year}-${parts.month}-${parts.day}`, hour: parseInt(parts.hour, 10) };
}

function logAlreadySent(taskId, type) {
  return !!db.prepare('SELECT 1 FROM notification_log WHERE task_id = ? AND type = ?').get(taskId, type);
}

function recordLog(taskId, type, message) {
  try {
    db.prepare('INSERT INTO notification_log (task_id, type, message, sent_at) VALUES (?, ?, ?, ?)')
      .run(taskId, type, message, new Date().toISOString());
  } catch (e) {
    // UNIQUE constraint race — safe to ignore, it means another tick already logged it
  }
}

async function tick() {
  if (!telegram.isConnected()) return;
  const cfg = db.prepare('SELECT * FROM config WHERE id = 1').get();
  const now = new Date();

  // --- Before-due reminders ---
  if (cfg.reminder_enabled) {
    const offsetMs = cfg.reminder_offset_minutes * 60000;
    const soon = new Date(now.getTime() + offsetMs);
    const dueSoon = db.prepare(`
      SELECT * FROM tasks WHERE done = 0 AND due_at <= ? AND due_at > ?
    `).all(soon.toISOString(), now.toISOString());

    for (const t of dueSoon) {
      if (logAlreadySent(t.id, 'reminder')) continue;
      const minsLeft = Math.round((new Date(t.due_at) - now) / 60000);
      const message = `⏰ แจ้งเตือน: "${t.title}" จะครบกำหนดในอีกประมาณ ${minsLeft} นาที`;
      try {
        await telegram.sendMessage(message);
        recordLog(t.id, 'reminder', message);
      } catch (e) {
        console.error('[scheduler] ส่งแจ้งเตือน reminder ล้มเหลว:', e.message);
      }
    }
  }

  // --- Overdue alerts ---
  if (cfg.overdue_enabled) {
    const overdue = db.prepare(`
      SELECT * FROM tasks WHERE done = 0 AND due_at <= ?
    `).all(now.toISOString());

    for (const t of overdue) {
      if (logAlreadySent(t.id, 'overdue')) continue;
      const message = `🔴 เกินกำหนดแล้ว: "${t.title}"`;
      try {
        await telegram.sendMessage(message);
        recordLog(t.id, 'overdue', message);
      } catch (e) {
        console.error('[scheduler] ส่งแจ้งเตือน overdue ล้มเหลว:', e.message);
      }
    }
  }

  // --- Daily digest ---
  if (cfg.digest_enabled) {
    const { dateStr, hour } = localParts(now);
    if (hour === cfg.digest_hour_local && cfg.last_digest_date !== dateStr) {
      const openCount = db.prepare('SELECT COUNT(*) as c FROM tasks WHERE done = 0').get().c;
      const message = `📋 สรุปประจำวัน: มีภารกิจค้าง ${openCount} รายการ`;
      try {
        await telegram.sendMessage(message);
        recordLog(null, 'digest', message);
        db.prepare('UPDATE config SET last_digest_date = ? WHERE id = 1').run(dateStr);
      } catch (e) {
        console.error('[scheduler] ส่งสรุปประจำวันล้มเหลว:', e.message);
      }
    }
  }
}

function start() {
  // รันทุกนาที — ตรวจสอบภารกิจและยิงแจ้งเตือนตามเงื่อนไข
  cron.schedule('* * * * *', () => {
    tick().catch((e) => console.error('[scheduler] tick error:', e));
  });
  console.log('[scheduler] เริ่มทำงาน ตรวจสอบภารกิจทุก 1 นาที (timezone: ' + TZ + ')');
}

module.exports = { start, tick };
