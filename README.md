# Obsidian Task Ops — Backend

ระบบ to-do list ที่ส่งแจ้งเตือนผ่าน Telegram จริง ครบทั้งหน้าเว็บ (frontend), API, ฐานข้อมูล และตัวส่งแจ้งเตือนอัตโนมัติ รันเป็น Node.js โปรเจกต์เดียว ไม่ต้องแยก deploy หลายที่

## มีอะไรให้บ้าง

- **หน้าเว็บ** (`public/index.html`) — ธีม Obsidian/Hazard พร้อม glitch effect ภาษาไทยล้วน เสิร์ฟจาก backend นี้โดยตรง
- **API** (`/api/tasks`, `/api/settings`, `/api/telegram/*`) — CRUD ภารกิจ, ตั้งค่าแจ้งเตือน, เชื่อมต่อ/ทดสอบ Telegram
- **ฐานข้อมูล** SQLite ไฟล์เดียว (`data/obsidian.db`) ไม่ต้องติดตั้ง DB แยก
- **ตัวส่งแจ้งเตือน** (`src/scheduler.js`) รันด้วย cron ทุก 1 นาที เช็คภารกิจใกล้ครบกำหนด/เกินกำหนด/สรุปประจำวัน แล้วส่งเข้า Telegram จริง
- **ระบบเชื่อมต่อ Telegram แบบไม่ต้องกรอก Bot Token ในหน้าเว็บ** — ปลอดภัยกว่า mockup เดิม เพราะ Token อยู่ในไฟล์ `.env` ฝั่ง server เท่านั้น ผู้ใช้แค่กดลิงก์เพื่อผูกบัญชี
- **บอทรับข้อความผ่าน Webhook** (ไม่ใช่ polling) — Telegram ยิงข้อความเข้ามาที่ endpoint ของเราโดยตรงแทนการค้างเปิด connection ไว้คอยถาม ทำให้เบากว่า ตอบสนองเร็วกว่า และรองรับการ deploy บนโฮสต์ประเภท serverless ได้ด้วย (ยังไม่ได้ปรับส่วนอื่นให้รันบน serverless เต็มรูปแบบ — ดูหมายเหตุท้ายไฟล์)

> หมายเหตุ: ระบบนี้ออกแบบเป็น **single-user** (ใช้คนเดียว/ครัวเรือนเดียว) ไม่มีระบบ login หลายบัญชี ถ้าต้องการหลายผู้ใช้ต้องขยายเพิ่ม (ดูหัวข้อท้ายไฟล์)

## ตั้งค่า Telegram Bot (ทำครั้งเดียว)

1. เปิดแชทกับ [@BotFather](https://t.me/BotFather) บน Telegram
2. พิมพ์ `/newbot` แล้วทำตามขั้นตอน จะได้ **Bot Token** หน้าตาประมาณ `123456789:AAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`
3. เก็บ Token นี้ไว้ ห้ามแชร์ให้ใครหรือ commit ขึ้น git

### เรื่อง Webhook ที่ต้องรู้

บอทตัวนี้ใช้ **Telegram Webhook** เป็นค่าเริ่มต้น ซึ่งต้องมี URL สาธารณะ (public HTTPS) ให้ Telegram ยิงข้อความเข้ามาได้ ระบบมีตัวแปร `PUBLIC_URL` ควบคุมพฤติกรรมนี้:

- **ตั้งค่า `PUBLIC_URL`** (เช่นตอน deploy ขึ้นจริงแล้ว) → บอทจะเรียก Telegram ให้ตั้ง webhook มาที่ `PUBLIC_URL/webhook/telegram` โดยอัตโนมัติทุกครั้งที่ server เริ่มทำงาน
- **ไม่ได้ตั้งค่า `PUBLIC_URL`** (เช่นตอนพัฒนาในเครื่องตัวเอง ไม่มี URL สาธารณะ) → ระบบจะ fallback ไปใช้ **polling** แทนโดยอัตโนมัติ สะดวกสำหรับทดสอบในเครื่อง แต่ไม่ควรใช้บน production

**ทดสอบ webhook ในเครื่องตัวเอง (ถ้าอยากลอง ไม่บังคับ):** ใช้ [ngrok](https://ngrok.com) เปิด tunnel เช่น `ngrok http 3000` จะได้ URL สาธารณะชั่วคราว เอามาใส่เป็น `PUBLIC_URL` ใน `.env` แล้วรัน `npm start` ใหม่

## รันบนเครื่องตัวเอง (ทดสอบก่อน deploy)

```bash
npm install
cp .env.example .env
# แก้ไข .env ใส่ TELEGRAM_BOT_TOKEN ที่ได้จาก BotFather
# ปล่อย PUBLIC_URL ว่างไว้ก่อนก็ได้ — ระบบจะใช้โหมด polling ให้อัตโนมัติตอนพัฒนาในเครื่อง
npm start
```

เปิดเบราว์เซอร์ไปที่ `http://localhost:3000` จะเห็นหน้าเว็บทันที กดปุ่ม **"รับลิงก์เชื่อมต่อ"** ในพาเนล Telegram แล้วเปิดลิงก์นั้นบนมือถือ/เดสก์ท็อป Telegram เพื่อผูกบัญชี

## โครงสร้างโปรเจกต์

```
obsidian-backend/
  server.js              ← จุดเริ่มต้น รวม API + เสิร์ฟหน้าเว็บ
  src/
    db.js                ← เชื่อมต่อ SQLite + สร้างตาราง
    telegram.js           ← บอท Telegram (webhook เป็นหลัก, fallback เป็น polling ตอน dev, /start linking, sendMessage)
    scheduler.js           ← cron ตรวจสอบภารกิจทุกนาที
    routes/
      tasks.js
      settings.js
      telegram.js
  public/
    index.html            ← หน้าเว็บ (frontend)
    assets/hero.png        ← ภาพมาสคอต
  data/                    ← ไฟล์ฐานข้อมูล SQLite (สร้างอัตโนมัติตอนรันครั้งแรก)
```

---

## แนะนำเว็บสำหรับอัปโหลด/deploy

เนื่องจากระบบนี้ต้องมี **process ที่รันตลอดเวลา** (คอย poll Telegram + cron ทุกนาที) จึงต้องใช้โฮสต์ที่รองรับ Node.js แบบ persistent process — จะฝากไว้กับ Netlify แบบหน้าเว็บ static ล้วนแบบก่อนหน้านี้ไม่ได้ ต้องใช้โฮสต์ backend โดยเฉพาะ แนะนำ 2 ตัวเลือกตามความสะดวก:

### ตัวเลือกที่ 1: Render.com (แนะนำสำหรับใช้งานจริง)

ฟรีสำหรับเริ่มต้น เชื่อม GitHub แล้ว deploy อัตโนมัติทุกครั้งที่ push โค้ด

1. อัปโหลดโค้ดโปรเจกต์นี้ขึ้น GitHub repo (สร้าง repo ใหม่ แล้ว `git init`, `git add .`, `git commit`, `git push`)
2. ไปที่ [render.com](https://render.com) → สมัคร/ล็อกอิน → **New +** → **Web Service**
3. เลือก repo ที่เพิ่ง push ขึ้นไป
4. ตั้งค่า:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
5. ในแท็บ **Environment**, เพิ่มตัวแปร:
   - `TELEGRAM_BOT_TOKEN` = token จาก BotFather
   - `APP_TIMEZONE` = `Asia/Bangkok`
6. กด **Create Web Service** — รอสักครู่จะได้ URL เช่น `https://obsidian-task-ops.onrender.com`
7. **สำคัญ:** กลับไปที่แท็บ Environment อีกครั้ง เพิ่มตัวแปร `PUBLIC_URL` = URL ที่ได้จากข้อ 6 (เช่น `https://obsidian-task-ops.onrender.com` ไม่ต้องมี `/` ปิดท้าย) แล้วกด **Manual Deploy → Deploy latest commit** หรือรอให้ restart อัตโนมัติ — ขั้นตอนนี้ทำให้บอทตั้งค่า webhook กับ Telegram ได้สำเร็จ (ถ้าข้ามขั้นตอนนี้ บอทจะยังใช้โหมด polling ซึ่งไม่เหมาะกับ production)

⚠️ **ข้อควรรู้เรื่องความถาวรของข้อมูล:** แผน Free ของ Render ไม่มี persistent disk แบบถาวร ถ้า service restart ไฟล์ `data/obsidian.db` อาจถูกล้าง ถ้าต้องการให้ข้อมูลอยู่ถาวรจริง ให้อัปเกรดเป็นแผนที่รองรับ **Persistent Disk** (mount ไปที่โฟลเดอร์ `data/`) หรือย้ายไปใช้ฐานข้อมูลนอก เช่น Postgres ฟรีจาก [Neon](https://neon.tech) หรือ [Supabase](https://supabase.com) (ดูวิธีปรับใน `src/db.js`)

### ตัวเลือกที่ 2: Replit (ง่ายสุด ลากไฟล์/อัปโหลดตรงๆ ไม่ต้องใช้ git)

เหมาะสำหรับทดลองเร็วๆ หรือใช้งานส่วนตัวแบบไม่ซีเรียส

1. ไปที่ [replit.com](https://replit.com) → **Create App/Repl** → เลือก **Import from a file / Upload**
2. อัปโหลดไฟล์ zip ของโปรเจกต์นี้ทั้งก้อน (ไม่ต้องรวม `node_modules`)
3. Replit จะรัน `npm install` ให้อัตโนมัติเมื่อกด **Run**
4. ไปที่แท็บ **Secrets** (รูปกุญแจ) เพิ่ม `TELEGRAM_BOT_TOKEN`, `APP_TIMEZONE` และ `PUBLIC_URL` (ใส่ URL ที่ Replit ให้มาหลังกด Run ครั้งแรก แล้วรันใหม่อีกครั้งเพื่อให้ webhook ตั้งค่าได้ถูกต้อง) แทนการใช้ไฟล์ `.env`
5. กด **Run** — Replit จะให้ URL ชั่วคราวสำหรับเปิดหน้าเว็บทันที
6. ถ้าจะให้รันตลอด 24 ชม. (ไม่ sleep) ต้องเปิดใช้ **Reserved VM / Always On** ซึ่งเป็นฟีเจอร์เสียเงินของ Replit — แผนฟรีจะ sleep เมื่อไม่มีคนเข้า ทำให้การแจ้งเตือนอัตโนมัติหยุดจนกว่าจะมีคนเปิดหน้าเว็บอีกครั้ง

**สรุป:** ถ้าอยากให้แจ้งเตือนทำงานสม่ำเสมอจริงจัง → ใช้ **Render** (หรือ Railway/Fly.io ในทำนองเดียวกัน) ถ้าแค่อยากลองเล่น/เดโมเร็วๆ โดยไม่ต้องรู้จัก git → ใช้ **Replit**

---

## ขยายต่อในอนาคต

- **หลายผู้ใช้:** เพิ่มตาราง `users` + auth (เช่น email + magic link) แล้วผูก `tasks`/`config` เข้ากับ `user_id`
- **ข้อมูลถาวรแน่นอน:** ย้ายจาก SQLite ไป Postgres (Neon/Supabase มีแผนฟรี) แล้วแก้ `src/db.js` ให้ใช้ `pg` แทน `better-sqlite3`
- **มอบหมายงานให้ทีม:** เพิ่มตาราง `task_assignees` และ endpoint มอบหมายงานที่ trigger แจ้งเตือนทันที
- **ไปให้ถึง Netlify serverless เต็มรูปแบบ:** ตอนนี้บอทใช้ webhook แล้ว (ผ่านเงื่อนไขข้อแรกของการรันบน serverless) แต่ยังเหลืออีก 2 จุดที่ต้องแก้ก่อนจะย้ายทั้งระบบไป Netlify Functions ได้จริง:
  1. ย้าย SQLite ไป Postgres ภายนอก (ไฟล์ local ไม่persist ข้าม invocation บน serverless)
  2. ย้าย `src/scheduler.js` ไปเป็น Netlify Scheduled Function แทน node-cron (และรับทราบว่าความถี่ระดับนาทีอาจถูกจำกัดตามแพลนที่ใช้)
