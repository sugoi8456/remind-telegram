require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');

const telegram = require('./src/telegram');
const scheduler = require('./src/scheduler');
const tasksRouter = require('./src/routes/tasks');
const settingsRouter = require('./src/routes/settings');
const telegramRouter = require('./src/routes/telegram');

const app = express();
app.use(cors());
app.use(express.json());

app.use('/api/tasks', tasksRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/telegram', telegramRouter);

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Telegram จะยิง POST มาที่นี่เมื่อมีข้อความใหม่ (โหมด webhook)
// ต้องอยู่หลัง express.json() ด้านบนเพื่อให้ req.body ถูก parse เป็น object แล้ว
app.post(telegram.WEBHOOK_PATH, (req, res) => {
  const secretHeader = req.get('X-Telegram-Bot-Api-Secret-Token');
  if (!telegram.verifyWebhookSecret(secretHeader)) {
    return res.sendStatus(401);
  }
  telegram.handleWebhookUpdate(req.body);
  res.sendStatus(200);
});

// เสิร์ฟหน้าเว็บ (frontend) จากโฟลเดอร์ public — deploy ทีเดียวจบทั้งเว็บและ API
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

telegram.init().catch((err) => console.error('[telegram] init ล้มเหลว:', err.message));
scheduler.start();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`[server] Obsidian Task Ops backend กำลังทำงานที่พอร์ต ${PORT}`);
});
