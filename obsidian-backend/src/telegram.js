const TelegramBot = require('node-telegram-bot-api');
const crypto = require('crypto');
const db = require('./db');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const PUBLIC_URL = process.env.PUBLIC_URL; // เช่น https://your-app.onrender.com (ไม่มี / ปิดท้าย)
const WEBHOOK_PATH = '/webhook/telegram';

// ใช้ secret ที่ตั้งเองได้ผ่าน env, ถ้าไม่ตั้งจะ derive จาก token ให้คงที่ทุกครั้งที่รีสตาร์ท
// (กัน webhook ปฏิเสธ request แปลกปลอมที่ไม่ได้มาจาก Telegram จริง)
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET
  || (TOKEN ? crypto.createHash('sha256').update(TOKEN).digest('hex').slice(0, 32) : null);

let bot = null;
let botUsername = null;
let mode = 'none'; // 'webhook' | 'polling' | 'none'

function getConfig() {
  return db.prepare('SELECT * FROM config WHERE id = 1').get();
}

async function init() {
  if (!TOKEN) {
    console.warn('[telegram] ไม่พบ TELEGRAM_BOT_TOKEN ใน environment — บอทจะไม่ทำงาน จนกว่าจะตั้งค่าและรีสตาร์ทเซิร์ฟเวอร์');
    return;
  }

  if (PUBLIC_URL) {
    // โหมด Webhook: Telegram จะยิง HTTP POST มาที่ WEBHOOK_PATH ของเราเองทุกครั้งที่มีข้อความใหม่
    // จำเป็นสำหรับโฮสต์แบบ serverless (เช่น Netlify Functions) และแนะนำให้ใช้แม้บนโฮสต์แบบ persistent
    mode = 'webhook';
    bot = new TelegramBot(TOKEN, { webHook: false }); // เราจัดการ HTTP endpoint เองผ่าน Express ไม่ให้ไลบรารีเปิดพอร์ตซ้ำ

    try {
      const me = await bot.getMe();
      botUsername = me.username;
    } catch (err) {
      console.error('[telegram] getMe ล้มเหลว ตรวจสอบ TELEGRAM_BOT_TOKEN:', err.message);
      return;
    }

    const webhookUrl = `${PUBLIC_URL.replace(/\/$/, '')}${WEBHOOK_PATH}`;
    try {
      await bot.setWebHook(webhookUrl, { secret_token: WEBHOOK_SECRET });
      console.log(`[telegram] ตั้งค่า webhook สำเร็จ: ${webhookUrl}`);
    } catch (err) {
      console.error('[telegram] ตั้งค่า webhook ล้มเหลว:', err.message);
    }
  } else {
    // ไม่ได้ตั้ง PUBLIC_URL (เช่น กำลังพัฒนาในเครื่องตัวเอง) — ใช้ long polling แทนไปก่อนเพื่อความสะดวก
    mode = 'polling';
    bot = new TelegramBot(TOKEN, { polling: true });
    bot.getMe()
      .then((me) => {
        botUsername = me.username;
        console.log(`[telegram] เชื่อมต่อบอทสำเร็จ (โหมด polling): @${botUsername}`);
      })
      .catch((err) => console.error('[telegram] getMe ล้มเหลว:', err.message));
    bot.on('polling_error', (err) => console.error('[telegram] polling error:', err.message));
    console.log('[telegram] ไม่ได้ตั้งค่า PUBLIC_URL — ใช้โหมด polling (เหมาะสำหรับพัฒนาในเครื่องเท่านั้น ไม่ใช้บน serverless)');
  }

  bot.onText(/\/start(?:\s+(.+))?/, handleStart);
}

// /start <token> — ผู้ใช้กดลิงก์เชื่อมต่อจากหน้าเว็บ แล้ว Telegram จะส่งคำสั่งนี้มาอัตโนมัติ
function handleStart(msg, match) {
  const chatId = msg.chat.id;
  const token = match && match[1] ? match[1].trim() : null;

  if (!token) {
    bot.sendMessage(chatId, 'สวัสดีครับ 👋 นี่คือบอทแจ้งเตือนของระบบ Obsidian Task Ops\nกดลิงก์เชื่อมต่อจากหน้าเว็บของคุณเพื่อผูกบัญชีนี้เข้ากับระบบ');
    return;
  }

  const row = db.prepare('SELECT * FROM link_tokens WHERE token = ?').get(token);
  if (!row) {
    bot.sendMessage(chatId, '⚠️ ลิงก์เชื่อมต่อนี้หมดอายุหรือไม่ถูกต้องแล้ว กรุณากดเชื่อมต่อใหม่จากหน้าเว็บ');
    return;
  }

  db.prepare('UPDATE config SET telegram_chat_id = ? WHERE id = 1').run(String(chatId));
  db.prepare('DELETE FROM link_tokens WHERE token = ?').run(token);

  bot.sendMessage(chatId, '✅ เชื่อมต่อสำเร็จ! ตั้งแต่นี้ระบบจะส่งการแจ้งเตือนภารกิจมาที่แชทนี้');
}

// เรียกจาก route ของ Express เมื่อ Telegram ยิง webhook เข้ามา
function handleWebhookUpdate(update) {
  if (!bot) return;
  bot.processUpdate(update);
}

// ตรวจสอบ header X-Telegram-Bot-Api-Secret-Token ว่าตรงกับที่เราตั้ง webhook ไว้จริง
// กัน request ปลอมที่ไม่ได้มาจาก Telegram ยิงเข้ามาที่ endpoint นี้ตรงๆ
function verifyWebhookSecret(headerValue) {
  if (mode !== 'webhook') return true; // ไม่เกี่ยวกับโหมด polling
  if (!WEBHOOK_SECRET) return true; // ไม่มี secret ให้ตรวจ (ไม่แนะนำ แต่ไม่บล็อก)
  return headerValue === WEBHOOK_SECRET;
}

function isConnected() {
  const cfg = getConfig();
  return !!(cfg && cfg.telegram_chat_id);
}

function createLinkToken() {
  const token = crypto.randomBytes(12).toString('hex');
  db.prepare('INSERT INTO link_tokens (token, created_at) VALUES (?, ?)').run(token, new Date().toISOString());
  // ลิงก์เก่าที่ค้างเกิน 10 นาทีให้ทิ้งไปเรื่อยๆ กันตารางบวม
  db.prepare(`DELETE FROM link_tokens WHERE created_at < datetime('now', '-10 minutes')`).run();
  return token;
}

function getBotUsername() {
  return botUsername;
}

function getMode() {
  return mode;
}

async function sendMessage(text) {
  const cfg = getConfig();
  if (!bot) throw new Error('บอทยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN');
  if (!cfg || !cfg.telegram_chat_id) throw new Error('ยังไม่ได้เชื่อมต่อ Telegram');
  await bot.sendMessage(cfg.telegram_chat_id, text);
}

function disconnect() {
  db.prepare('UPDATE config SET telegram_chat_id = NULL WHERE id = 1').run();
}

module.exports = {
  init,
  isConnected,
  createLinkToken,
  getBotUsername,
  getMode,
  sendMessage,
  disconnect,
  handleWebhookUpdate,
  verifyWebhookSecret,
  WEBHOOK_PATH,
};
