const express = require('express');
const db = require('../db');
const telegram = require('../telegram');

const router = express.Router();

router.get('/status', (req, res) => {
  res.json({
    connected: telegram.isConnected(),
    botConfigured: !!process.env.TELEGRAM_BOT_TOKEN,
    mode: telegram.getMode(),
  });
});

router.post('/link', (req, res) => {
  const username = telegram.getBotUsername();
  if (!username) {
    return res.status(503).json({
      error: 'บอทยังไม่พร้อม ตรวจสอบว่าตั้งค่า TELEGRAM_BOT_TOKEN ถูกต้องแล้วหรือยัง',
    });
  }
  const token = telegram.createLinkToken();
  res.json({ linkUrl: `https://t.me/${username}?start=${token}` });
});

router.post('/disconnect', (req, res) => {
  telegram.disconnect();
  res.json({ ok: true });
});

router.post('/test', async (req, res) => {
  try {
    const message = '🧪 นี่คือข้อความทดสอบจากระบบ Obsidian Task Ops';
    await telegram.sendMessage(message);
    db.prepare('INSERT INTO notification_log (task_id, type, message, sent_at) VALUES (NULL, ?, ?, ?)')
      .run('test', message, new Date().toISOString());
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.get('/log', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 40, 100);
  const rows = db.prepare('SELECT * FROM notification_log ORDER BY sent_at DESC LIMIT ?').all(limit);
  res.json(rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    type: r.type,
    message: r.message,
    sentAt: r.sent_at,
  })));
});

router.delete('/log', (req, res) => {
  db.prepare('DELETE FROM notification_log').run();
  res.status(204).end();
});

module.exports = router;
