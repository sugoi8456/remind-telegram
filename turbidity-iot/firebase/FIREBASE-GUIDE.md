# AquaGuard รุ่น Firebase — คู่มือติดตั้งทีละขั้น

ควบคุมวาล์วและดูค่าความขุ่นจากมือถือได้ทุกที่ (Wi‑Fi / 4G / 5G) โดยไม่ต้องอยู่ในเครือข่ายเดียวกับ ESP32
และไม่ต้องเปิดคอมพิวเตอร์ทิ้งไว้เป็นเซิร์ฟเวอร์

```
 มือถือ (4G/5G)                  Firebase (Google Cloud)                ESP32 ที่หน้างาน (Wi‑Fi 2.4G)
 ┌──────────────┐  HTTPS/WSS   ┌──────────────────────────┐   HTTPS   ┌─────────────────────────┐
 │ เว็บบน Netlify │ ───────────▶ │ Authentication (ล็อกอิน)    │ ◀──────── │ ล็อกอินด้วยบัญชีของบอร์ด      │
 │ index.html    │ ◀─────────── │ Realtime Database         │ ────────▶ │ อ่านคำสั่งทุก 2 วินาที        │
 └──────────────┘  ข้อมูลสด      │  devices/esp32-…/ctrl     │  คำสั่ง     │ ส่งสถานะทุก 5 วินาที         │
                               │  devices/esp32-…/status   │           │ ควบคุมวาล์วเองแม้เน็ตหลุด     │
                               └──────────────────────────┘           └─────────────────────────┘
```

บอร์ดส่งแจ้งเตือนเข้า **LINE OA** ตรง (`api.line.me`) — ทั้งมือถือและบอร์ด **ต่างคนต่างต่อออกไปหา Firebase/LINE** จึงไม่ต้องรู้ IP กัน ไม่ต้องเปิดพอร์ตเราเตอร์

| ไฟล์ | ใช้ทำอะไร |
|---|---|
| `firmware/aquaguard_firebase/` | โค้ด ESP32 (เปิดไฟล์ `.ino` ใน Arduino IDE) |
| `web/dist/index.html` | หน้าเว็บไฟล์เดียว สำหรับ deploy บน Netlify |
| `database.rules.json` | กฎความปลอดภัยของฐานข้อมูล (วางใน Firebase Console) |
| `firebase.json` | ใช้กับ Firebase CLI/Emulator (ไม่บังคับ) |
| `apps-script/Code.gs` | (ไม่บังคับ) Google Apps Script: แจ้ง LINE เมื่อบอร์ดหลุด + บันทึก Google Sheets + สมัครรับแจ้งเตือนผ่านแชต — ขั้นที่ 10 |
| `test/` | ชุดทดสอบอัตโนมัติ (ไม่ต้องใช้ตอนติดตั้งจริง) |

**แจ้งเตือน LINE OA:** บอร์ด ESP32 ส่งข้อความเข้า LINE Messaging API เอง (ไม่ต้องมีเซิร์ฟเวอร์ ไม่ต้องผูกบัตร)
ตั้งผู้รับ/ตัวเลือก/ปุ่มทดสอบได้จากหน้าเว็บ — ดู [ขั้นที่ 9](#ขั้นที่-9--แจ้งเตือน-line-oa)

---

## ขั้นที่ 1 — สร้างโปรเจกต์ Firebase (ฟรี)

1. เข้า <https://console.firebase.google.com> → **Create a project** (เพิ่มโปรเจกต์)
2. ตั้งชื่อ เช่น `aquaguard-xxxx` → ปิด Google Analytics ได้ → **Create project**
3. แพ็กเกจเริ่มต้นคือ **Spark (ฟรี)** — ใช้ได้เลย ไม่ต้องผูกบัตร

## ขั้นที่ 2 — เปิดระบบล็อกอิน (Authentication)

1. เมนูซ้าย **Build → Authentication → Get started**
2. แท็บ **Sign-in method** → เลือก **Email/Password** → เปิด **Enable** (อันบน) → Save
3. แท็บ **Settings → User actions** → **เอาเครื่องหมายถูกออก** ที่ *Enable create (sign-up)* → Save
   (ป้องกันคนแปลกหน้าสมัครบัญชีเอง — บัญชีทั้งหมดเราสร้างเองในข้อถัดไป)
4. แท็บ **Users → Add user** สร้าง 2 บัญชี:

| บัญชี | อีเมล | รหัสผ่าน |
|---|---|---|
| ผู้ดูแล (ใช้ล็อกอินบนมือถือ) | อีเมลของคุณ | ตั้งเอง (≥ 6 ตัว) |
| บอร์ด ESP32 | `esp32-turbidity-01@aquaguard.example.com` | ตั้งเอง ยาว ๆ สุ่ม ๆ |

> อีเมลของบอร์ด **ต้อง** เป็น `<DEVICE_ID>@aquaguard.example.com` ตรงตัว เพราะกฎความปลอดภัยใช้ชื่อนี้
> แยกว่าใครคือบอร์ด (ไม่ต้องเป็นอีเมลที่มีอยู่จริง — ไม่มีการส่งเมลใด ๆ)

## ขั้นที่ 3 — สร้างฐานข้อมูล Realtime Database

1. เมนูซ้าย **Build → Realtime Database → Create Database**
2. Location: **Singapore (asia-southeast1)** (ใกล้ไทยที่สุด) → Next
3. เลือก **Start in locked mode** → Enable
4. แท็บ **Rules** → ลบของเดิมทั้งหมด → วางเนื้อหาไฟล์ `database.rules.json` ทั้งไฟล์ → **Publish**
5. กลับแท็บ **Data** → คัดลอกลิงก์ด้านบน เช่น
   `https://aquaguard-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app` (ไม่มี `/` ท้าย)

สิ่งที่กฎนี้บังคับ:
- ไม่ล็อกอิน → อ่าน/เขียนอะไรไม่ได้เลย
- บอร์ดเขียนได้เฉพาะสถานะ/เหตุการณ์/ประวัติของตัวเอง และแก้เหตุการณ์ย้อนหลังไม่ได้
- ผู้ดูแลสั่งเปิด/ปิด แก้ค่ามาตรฐาน และคาลิเบรตได้ ค่าที่ส่งต้องอยู่ในช่วงที่ปลอดภัย
  (เช่น มาตรฐาน 0.1–3000 NTU, เปิดค้างสูงสุด ≤ 3600 วินาที)
- บัญชีอื่นที่ล็อกอินได้แต่ไม่ใช่ผู้ดูแล → เห็นข้อความ "บัญชีนี้ยังไม่มีสิทธิ์" และไม่เห็นข้อมูล

## ขั้นที่ 4 — เอาค่าตั้งค่าเว็บ (Web config)

1. ไอคอนเฟือง ⚙ → **Project settings → General**
2. ส่วน *Your apps* → กดไอคอน **`</>`** (Web) → ตั้งชื่อ `aquaguard-web` → **Register app**
   (ไม่ต้องติ๊ก Firebase Hosting)
3. จะเห็นโค้ด `const firebaseConfig = { apiKey: "...", authDomain: "...", ... }` — เก็บค่าไว้

> `apiKey` ของ Firebase ไม่ใช่รหัสลับ (ทุกเว็บที่ใช้ Firebase เปิดเผยค่านี้ใน HTML)
> ความปลอดภัยมาจากการล็อกอิน + กฎในขั้นที่ 3

## ขั้นที่ 5 — แก้ไฟล์เว็บ แล้ว deploy บน Netlify

1. เปิด `web/dist/index.html` ด้วย Notepad / VS Code — **แก้เฉพาะบล็อกบนสุด** ของไฟล์:

```js
window.AQUAGUARD_FIREBASE = {
  apiKey: "AIza...ของคุณ",
  authDomain: "aquaguard-xxxx.firebaseapp.com",
  databaseURL: "https://aquaguard-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "aquaguard-xxxx",
  appId: "1:...:web:..."
};
window.AQUAGUARD_DEVICE_ID = "esp32-turbidity-01";
```

2. สร้างโฟลเดอร์ใหม่ เช่น `aquaguard-site` แล้ววาง `index.html` ไว้ข้างใน (ชื่อไฟล์ต้องเป็น `index.html`)
3. เข้า <https://app.netlify.com/drop> (สมัคร/ล็อกอินฟรี) → **ลากโฟลเดอร์** `aquaguard-site` ไปวาง
4. ได้ลิงก์ เช่น `https://xxxx.netlify.app` → **Site configuration → Change site name**
   เปลี่ยนเป็นชื่อจำง่าย เช่น `aquaguard-farm.netlify.app`
5. อัปเดตเว็บครั้งต่อไป: หน้า site → **Deploys** → ลากโฟลเดอร์ใหม่ไปวางทับ

ไฟล์เว็บเป็น HTTPS อัตโนมัติ (Netlify) และโหลด Firebase SDK จาก `www.gstatic.com` ของ Google

## ขั้นที่ 6 — ลงโปรแกรม ESP32 (Arduino IDE)

1. ติดตั้งครั้งแรก (ถ้าเคยทำกับรุ่นเดิมแล้ว ข้ามได้):
   - **Boards Manager** → `esp32 by Espressif Systems` (2.x หรือ 3.x)
   - **Library Manager** → `ArduinoJson` by Benoit Blanchon **เวอร์ชัน 7.x**
2. เปิด `firmware/aquaguard_firebase/aquaguard_firebase.ino`
3. ในโฟลเดอร์เดียวกัน คัดลอก `secrets.example.h` → ตั้งชื่อใหม่เป็น **`secrets.h`** แล้วแก้:

```cpp
#define WIFI_SSID      "ชื่อ Wi-Fi 2.4G"
#define WIFI_PASSWORD  "รหัส Wi-Fi"
#define FIREBASE_API_KEY        "AIza...(ค่าเดียวกับ apiKey ในขั้นที่ 4)"
#define FIREBASE_DATABASE_URL   "https://aquaguard-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app"
#define DEVICE_ID                 "esp32-turbidity-01"
#define FIREBASE_DEVICE_EMAIL     "esp32-turbidity-01@aquaguard.example.com"
#define FIREBASE_DEVICE_PASSWORD  "รหัสบัญชีบอร์ดจากขั้นที่ 2"
```

4. ปิด Arduino IDE แล้วเปิดใหม่ (ให้เห็นแท็บ `secrets.h`) → Board: **ESP32 Dev Module** → เลือก Port → **Upload**
   (ถ้าขึ้น `Wrong boot mode` ให้กดปุ่ม **BOOT** ค้างตอนขึ้น `Connecting....`)
5. เปิด **Serial Monitor 115200** ควรเห็นประมาณนี้:

```
=== AquaGuard (Firebase) v2.1.0-firebase ===
[wifi] connected, IP 192.168.1.xx, RSSI -55 dBm
[firebase] signed in as esp32-turbidity-01@aquaguard.example.com (uid ...)
[time] วันที่ 2026-12-18 (เวลาจากเซิร์ฟเวอร์ Firebase)
V=4.180 NTU=0.8 valve=CLOSED mode=auto above=0s normal=12s [cloud OK]
```

| ข้อความ | สาเหตุ / วิธีแก้ |
|---|---|
| `[firebase] sign-in failed: INVALID_LOGIN_CREDENTIALS` (หรือ `EMAIL_NOT_FOUND`) | อีเมลหรือรหัสบัญชีบอร์ดใน `secrets.h` ไม่ตรงกับขั้นที่ 2 |
| `API key not valid` | `FIREBASE_API_KEY` ผิด |
| `HTTP 401/403` ตอนเขียนข้อมูล | ยังไม่ได้วางกฎขั้นที่ 3 หรืออีเมลบอร์ดไม่ใช่รูปแบบ `<DEVICE_ID>@aquaguard.example.com` |
| `HTTP 404` | `FIREBASE_DATABASE_URL` ผิด (ห้ามมี `/` ท้าย) |
| `connection refused` / `-1` | Wi‑Fi ไม่มีอินเทอร์เน็ต หรือเวลาบนเราเตอร์ผิดมาก |

ระหว่างต่อ Firebase ไม่ได้ **วาล์วยังทำงานอัตโนมัติตามปกติ** (ตัดสินใจบนบอร์ด) และเหตุการณ์จะเก็บคิวไว้ส่งเมื่อเน็ตกลับมา

## ขั้นที่ 7 — ล็อกอินครั้งแรก + คาลิเบรต

1. เปิดลิงก์ Netlify บนมือถือ → ล็อกอินด้วย **บัญชีผู้ดูแล**
   - บัญชี **แรก** ที่ล็อกอินจะถูกบันทึกเป็นผู้ดูแลอัตโนมัติ (เขียนที่ `admins/<uid>`)
   - หลังจากนั้นบัญชีอื่นจะเป็นผู้ดูแลเองไม่ได้ ถ้าจะเพิ่ม: Realtime Database → Data → `admins` →
     เพิ่มคีย์เป็น **User UID** (ดูในหน้า Authentication → Users) ค่า `true`
2. ควรเห็นสถานะ **ออนไลน์** และค่า NTU วิ่งทุก ~5 วินาที
3. แช่เซ็นเซอร์ในน้ำสะอาด รอค่านิ่ง → **ตั้งค่า → คาลิเบรต** → ขึ้น "ตั้งค่าน้ำสะอาด = 4.xx V"
4. เพิ่มเป็นแอปบนหน้าจอ: Safari → แชร์ → *Add to Home Screen* / Chrome → ⋮ → *Add to Home screen*

## ขั้นที่ 8 — ทดสอบควบคุมผ่าน 4G/5G (ไม่อยู่ใน Wi‑Fi เดียวกับบอร์ด)

| # | ทำอะไร | ผลที่ต้องได้ |
|---|---|---|
| 1 | มือถือ: **ปิด Wi‑Fi** ใช้ 4G/5G เท่านั้น | — |
| 2 | เปิดลิงก์ Netlify แล้วล็อกอิน | สถานะ "ออนไลน์" ค่า NTU อัปเดต |
| 3 | กด **บังคับเปิด** | ได้ยินรีเลย์ "แตก" ภายใน ~1–3 วินาที, LED บอร์ดติด, หน้าเว็บขึ้น "วาล์วเปิด" |
| 4 | กด **บังคับปิด** | รีเลย์ตัดภายใน ~1–3 วินาที |
| 5 | กด **อัตโนมัติ** แล้วจุ่มเซ็นเซอร์ในน้ำขุ่น | ~10 วินาทีวาล์วเปิดเอง, รายการเหตุการณ์ขึ้น "เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน" |
| 6 | ย้ายกลับน้ำใส | ~10 วินาทีวาล์วปิดเอง |
| 7 | ถอดปลั๊กเราเตอร์ที่บอร์ดใช้ | ~20 วินาทีหน้าเว็บขึ้น "ออฟไลน์" |
| 8 | เสียบเราเตอร์คืน | กลับมา "ออนไลน์" เอง, เหตุการณ์ช่วงเน็ตหลุดตามมาครบ |
| 9 | ถอดไฟบอร์ดตอนอยู่โหมด "บังคับเปิด" แล้วเสียบคืน | บอร์ดกลับเป็น **อัตโนมัติ** เอง (ไม่เปิดค้างหลังไฟดับ) |

ความหน่วงปกติ: กดบนมือถือ → รีเลย์ทำงาน **1–3 วินาที** (บอร์ดอ่านคำสั่งทุก 2 วินาที)

## ขั้นที่ 9 — แจ้งเตือน LINE OA

บอร์ดเป็นผู้ส่งข้อความเอง → **Channel access token อยู่ในบอร์ดเท่านั้น** (ไม่อยู่บนเว็บ/Firebase) ไม่ต้องตั้ง Webhook

### 9.1 สร้าง LINE OA + เปิด Messaging API
1. สร้างบัญชีที่ <https://manager.line.biz> → **สร้างบัญชี LINE Official Account** (ใช้แพ็กเกจฟรีได้)
2. ใน LINE OA Manager → ⚙ **ตั้งค่า → Messaging API → ใช้ Messaging API** → เลือก/สร้าง Provider → ตกลง
3. (แนะนำ) **ตั้งค่าการตอบกลับ** → ปิด "ข้อความตอบกลับอัตโนมัติ" และ "ข้อความทักทาย" ถ้าไม่ต้องการ

### 9.2 ออก Channel access token ใส่บอร์ด
1. เข้า <https://developers.line.biz/console> → Provider → channel ของ OA → แท็บ **Messaging API**
2. ล่างสุด **Channel access token (long-lived)** → **Issue** → คัดลอก (ยาว ~170 ตัวอักษร)
3. ใส่ใน `secrets.h` ของบอร์ด แล้ว Upload ใหม่:

```cpp
#define LINE_CHANNEL_ACCESS_TOKEN "ค่าที่คัดลอกมา"
```

Serial Monitor ต้องขึ้น `LINE OA: เปิดใช้` และหน้าเว็บ (แผงข้อมูล → LINE OA) ขึ้น `เชื่อมต่อแล้ว · ... · ใช้ไป x/300 ข้อความเดือนนี้`

### 9.3 เลือกผู้รับ
- **ไม่ระบุผู้รับ (ค่าเริ่มต้น):** ส่งแบบ broadcast ถึง **ทุกคนที่เพิ่มเพื่อน OA** → ให้ทุกคนที่ต้องการรับแจ้งเตือนสแกน QR ของ OA (LINE OA Manager → หน้าแรก → เพิ่มเพื่อน)
  ⚠ ใครก็ตามที่เพิ่มเพื่อน OA จะได้รับแจ้งเตือนด้วย — ไม่ควรเผยแพร่ QR สาธารณะ
- **ระบุผู้รับ:** หน้าเว็บ → ตั้งค่า → การแจ้งเตือน LINE OA → ใส่ **User ID** (ขึ้นต้นด้วย `U`) หรือ **Group ID** (`C`) → เพิ่มผู้รับ
  - User ID ของตัวเอง: LINE Developers → channel ของ OA → **Basic settings → Your user ID**
  - ผู้รับต้องเพิ่มเพื่อน OA ก่อน (กลุ่ม: เชิญ OA เข้ากลุ่ม และเปิด "Allow bot to join group chats" ใน LINE Developers)
  - ระบุได้สูงสุด 20 ราย · ลบผู้รับทั้งหมด = กลับเป็นส่งถึงเพื่อนทุกคน

### 9.4 ทดสอบ + ตัวเลือก
หน้าเว็บ → ตั้งค่า → **ส่งข้อความทดสอบ** → ควรขึ้น "ส่งข้อความทดสอบแล้ว…" และได้รับใน LINE ภายในไม่กี่วินาที

| ตัวเลือกในหน้าเว็บ | ข้อความที่บอร์ดส่ง |
|---|---|
| แจ้งเมื่อเปิดวาล์ว | 🚰 เปิดวาล์ว — ความขุ่น, มาตรฐาน, สาเหตุ, เวลา, วันนี้เปิดกี่ครั้ง |
| แจ้งเมื่อปิดวาล์ว | ✅/⏱ ปิดวาล์ว — เปิดนานเท่าไร, ความขุ่นสูงสุด |
| แจ้งเมื่อบอร์ดเปิดเครื่องใหม่ / กลับมาออนไลน์ | 🔄 เริ่มทำงาน (ไฟดับ/รีสตาร์ท) · 📶 กลับมาออนไลน์ + หลุดไปนานเท่าไร (หลุดเกิน 1 นาที) |
| ส่งสรุปรายวันเวลา (0–23, -1 = ปิด) | 📊 สรุปประจำวัน — จำนวนครั้ง, เวลาเปิดรวม, ความขุ่นเฉลี่ย/สูงสุด (ค่าเริ่มต้น 18:00) |
| (แจ้งเสมอ) | ⚠️ เซ็นเซอร์ผิดปกติ / ✅ กลับมาปกติ |

รายการเหตุการณ์บนเว็บจะมีป้าย **LINE ✓** เมื่อส่งสำเร็จ

### 9.5 ข้อจำกัดที่ควรรู้
- **บอร์ดแจ้ง "ออฟไลน์" เองไม่ได้** — ตอนเน็ตหลุด บอร์ดส่ง LINE ไม่ได้เช่นกัน จึงแจ้งเมื่อ **กลับมาออนไลน์** (บอกระยะเวลาที่หลุด) และหน้าเว็บขึ้น "ออฟไลน์" ภายใน ~20 วินาที
  ต้องการแจ้งทันทีที่บอร์ดหายไป → ติดตั้ง **Google Apps Script (ขั้นที่ 10)** ให้เฝ้าแทน
- **โควตาข้อความ:** แพ็กเกจฟรีของ LINE OA จำกัดจำนวนข้อความต่อเดือน (ไทย ~300 ข้อความ — หน้าเว็บแสดงยอดจริงจาก LINE)
  นับ **ต่อผู้รับ** เช่น เปิด+ปิดวาล์ว 1 รอบ ถึงเพื่อน 3 คน = 6 ข้อความ
  - บอร์ดจำกัดแจ้งเปิด/ปิดวาล์วไม่เกิน 12 ข้อความ/ชั่วโมง (เกินแล้วรวบยอดบอกในข้อความถัดไป) — ปรับได้ที่ `LINE_MAX_VALVE_MSG_PER_HOUR` ใน `secrets.h`
  - ประหยัดโควตา: ปิด "แจ้งเมื่อปิดวาล์ว" แล้วใช้สรุปรายวันแทน
  - โควตาหมด → หน้าเว็บขึ้น ⚠ เกินโควตา · วาล์วยังทำงานตามปกติ

| ปัญหา | วิธีแก้ |
|---|---|
| แผงข้อมูลขึ้น "ยังไม่ได้ตั้งค่า" | ยังไม่ได้ใส่ `LINE_CHANNEL_ACCESS_TOKEN` หรือยังไม่ได้ Upload ใหม่ |
| ⚠ LINE token ไม่ถูกต้อง | Issue token ใหม่แล้วคัดลอกให้ครบ |
| ⚠ LINE ปฏิเสธคำขอ (The property, 'to'…) | User ID/Group ID ผิด หรือผู้รับยังไม่ได้เพิ่มเพื่อน OA |
| ⚠ เกินโควตา | รอเดือนใหม่ / ลดผู้รับ / ปิดแจ้งปิดวาล์ว / อัปเกรดแพ็กเกจ LINE OA |
| Serial: `[line] ... -1` ทั้งที่ Firebase ใช้ได้ | ปัญหาใบรับรอง → ตั้ง `#define LINE_INSECURE_TLS 1` ใน `secrets.h` ชั่วคราว |

## ขั้นที่ 10 — Google Apps Script คู่กับ Firebase (ไม่บังคับ)

```
 ESP32 ──▶ Firebase ◀── มือถือ (ควบคุมวาล์ว — เร็วเหมือนเดิม ไม่ผ่าน Apps Script)
              ▲ │
     ทุก 1 นาที │ ▼ ทุก 5 นาที
        Google Apps Script ──▶ Google Sheets (เหตุการณ์ · สรุปรายวัน · ความขุ่นรายชั่วโมง)
              │  ▲
     LINE แจ้ง │  │ Webhook: ผู้ใช้พิมพ์ "สมัคร <รหัส>" / "สถานะ" / "ยกเลิก"
              ▼  │
            LINE OA
```

สิ่งที่ได้เพิ่ม:
- **แจ้ง LINE ทันทีเมื่อบอร์ดขาดการเชื่อมต่อ** (เงียบเกิน 3 นาที) — สิ่งที่บอร์ดทำเองไม่ได้
- **บันทึกลง Google Sheets** อัตโนมัติ: ชีต `เหตุการณ์`, `สรุปรายวัน`, `ความขุ่นรายชั่วโมง` (เปิดดู/กรอง/ทำกราฟ/ส่งออก Excel ได้)
- **สมัครรับแจ้งเตือนผ่านแชต LINE:** ผู้รับพิมพ์ `สมัคร <รหัส>` → ถูกเพิ่มเป็นผู้รับเอง (ไม่ต้องหา User ID) · `สถานะ` → ตอบค่าปัจจุบัน · `ยกเลิก` → เลิกรับ
- Apps Script หยุดทำงาน → **วาล์ว หน้าเว็บ และ LINE จากบอร์ดยังทำงานปกติ** (หน้าเว็บขึ้นเตือน "⚠ หยุดทำงาน")

### 10.1 สร้างบัญชีให้สคริปต์ใน Firebase
1. Firebase Console → **Authentication → Users → Add user**
   - อีเมล: `apps-script@aquaguard-hub.example.com` (ไม่ต้องมีจริง) · รหัสผ่าน: ตั้งยาว ๆ สุ่ม ๆ
2. คัดลอก **User UID** ของบัญชีนี้
3. **Realtime Database → Data** → ที่ `admins` กด **+** → Key = UID ที่คัดลอก, Value = `true` → Add
   (บัญชีนี้มีสิทธิ์ผู้ดูแล — เก็บรหัสผ่านให้ดี)
4. **Rules** → วาง `database.rules.json` รุ่นล่าสุดอีกครั้ง → Publish (มีส่วน `hub` เพิ่ม)

### 10.2 สร้าง Google Sheets + วางโค้ด
1. <https://sheets.new> → ตั้งชื่อ เช่น `AquaGuard บันทึกข้อมูล`
2. เมนู **ส่วนขยาย → Apps Script** → ลบโค้ดเดิม → วางเนื้อหา `apps-script/Code.gs` ทั้งไฟล์ → 💾 บันทึก
3. ใส่ค่าตั้ง — แนะนำใส่ใน **⚙ Project Settings → Script Properties → Add script property** (ไม่ต้องเก็บรหัสในโค้ด):

| Property | ค่า |
|---|---|
| `FIREBASE_API_KEY` | apiKey เดียวกับขั้นที่ 4 |
| `FIREBASE_DB_URL` | ลิงก์ฐานข้อมูล (ขั้นที่ 3) |
| `HUB_PASSWORD` | รหัสผ่านบัญชีสคริปต์จาก 10.1 |
| `LINE_CHANNEL_ACCESS_TOKEN` | token เดียวกับในบอร์ด (ขั้นที่ 9) — ไม่ใส่ = ไม่ส่ง LINE จากสคริปต์ |
| `REGISTER_CODE` | รหัสสมัครรับแจ้งเตือน เช่น `4821` — ไม่ใส่ = ปิดการสมัครผ่านแชต |

   (หรือแก้ในบล็อก `CONFIG` ด้านบนของโค้ดก็ได้ · ถ้าใช้ชื่อบัญชี/DEVICE_ID อื่น ใส่ `HUB_EMAIL` / `DEVICE_ID` เพิ่ม)
4. เลือกฟังก์ชัน **`setup`** ในแถบด้านบน → **Run** → อนุญาตสิทธิ์
   (Google ขึ้น "Google hasn't verified this app" → **Advanced → Go to … (unsafe)** — เป็นสคริปต์ของคุณเอง)
5. Execution log ต้องขึ้น `ติดตั้งเสร็จ — เชื่อม Firebase ได้` · ในชีตมีแท็บ 3 แท็บ · หน้าเว็บแถว **Apps Script / Sheets** ขึ้น "ทำงานอยู่ · … · เปิด Google Sheets"
6. ทดสอบ LINE จากสคริปต์: เลือกฟังก์ชัน **`testLine`** → Run

| Execution log | วิธีแก้ |
|---|---|
| ล็อกอิน Firebase ไม่สำเร็จ (INVALID_LOGIN_CREDENTIALS) | `HUB_PASSWORD` / `HUB_EMAIL` ไม่ตรงกับ 10.1 |
| Firebase ปฏิเสธสิทธิ์ — เพิ่ม UID … ใน admins แล้วหรือยัง? | ทำ 10.1 ข้อ 3 และวางกฎใหม่ (ข้อ 4) |
| Firebase GET … → HTTP 404 | `FIREBASE_DB_URL` ผิด |

### 10.3 เปิดการสมัครผ่านแชต LINE (Webhook)
1. Apps Script → **Deploy → New deployment** → ⚙ เลือก **Web app**
   - Execute as: **Me** · Who has access: **Anyone** → **Deploy** → คัดลอก **Web app URL** (ลงท้าย `/exec`)
2. LINE Developers → channel ของ OA → **Messaging API** → **Webhook URL** → วาง URL → Update → เปิด **Use webhook**
   - ปุ่ม **Verify** อาจขึ้น error (302) — ปกติของ Apps Script ไม่ต้องกังวล ให้ทดสอบด้วยการพิมพ์ในแชตแทน
3. LINE OA Manager → **ตั้งค่าการตอบกลับ** → เปิด **Webhook** · ปิด "ข้อความตอบกลับอัตโนมัติ" (กันตอบซ้ำ)
4. ทดสอบ: ในแชต OA พิมพ์ `สมัคร 4821` (รหัสของคุณ) → ได้ "✅ ลงทะเบียนรับแจ้งเตือน…" และชื่อไปโผล่ในหน้าเว็บ → ตั้งค่า → ผู้รับ
5. แก้โค้ดภายหลัง: **Deploy → Manage deployments → ✏ → Version: New version → Deploy** (URL เดิม)

| พิมพ์ในแชต | ผล |
|---|---|
| `สมัคร <รหัส>` | เพิ่มเป็นผู้รับ (ในกลุ่ม = ทั้งกลุ่มได้รับ) · ผิด 5 ครั้งล็อก 1 ชม. |
| `สถานะ` | ตอบ ออนไลน์/ออฟไลน์, ความขุ่น, วาล์ว, โหมด (เฉพาะผู้ที่สมัครแล้ว) |
| `ยกเลิก` | เลิกรับแจ้งเตือน |

> ⚠ เมื่อมีผู้สมัครคนแรก ระบบจะส่ง **เฉพาะผู้ที่อยู่ในรายชื่อ** (ไม่ broadcast ถึงเพื่อนทุกคนแล้ว) — ทุกคนที่ต้องการรับต้องพิมพ์ `สมัคร <รหัส>`
> ข้อความตอบกลับ (reply) ไม่นับโควตา LINE

### 10.4 โควตาของ Google (บัญชี Gmail ทั่วไป ฟรี)
- ตัวตั้งเวลารันรวมได้ ~90 นาที/วัน → สคริปต์ใช้ราว 20–30 นาที/วัน (นาทีปกติใช้คำขอเดียว, ซิงก์ชีตทุก 5 นาที)
- เรียกเว็บภายนอก 20,000 ครั้ง/วัน → ใช้ราว 3,000
- Google Sheets ~10 ล้านช่อง → ชีตรายชั่วโมงเพิ่มปีละ ~8,800 แถว, เหตุการณ์ขึ้นกับการใช้งาน — ใช้ได้หลายปี

## โควตาฟรี (Spark) พอไหม

| รายการ | ใช้จริงโดยประมาณ (1 บอร์ด) | ฟรี |
|---|---|---|
| พื้นที่เก็บข้อมูล | ~0.3 MB/วัน (ประวัติทุก 20 วิ) ≈ 100 MB/ปี | 1 GB |
| ดาวน์โหลด | ~1–2 GB/เดือน (ส่วนใหญ่จากบอร์ดอ่านคำสั่งทุก 2 วิ) | 10 GB/เดือน |
| ผู้ใช้เปิดเว็บพร้อมกัน | ไม่กี่คน | 100 การเชื่อมต่อ |
| Netlify | ไฟล์เดียว ~310 KB | 100 GB/เดือน |
| LINE OA (ฟรี) | ขึ้นกับจำนวนเหตุการณ์ × ผู้รับ | ~300 ข้อความ/เดือน (ดูขั้นที่ 9.5) |

ถ้าใช้งานหลายปี: Realtime Database → Data → `devices/esp32-…/history` → ลบทิ้งได้เป็นครั้งคราว
(สถิติรายวัน/รายเดือนอยู่ใน `daily` ไม่หายไปด้วย)

## โครงสร้างข้อมูล (สำหรับอ้างอิง)

```
admins/{uid}: true
devices/esp32-turbidity-01/
  ctrl     mode(auto|open|close), threshold_ntu, open_delay_s, close_delay_s, max_open_s,
           clean_voltage, cal_req, cal_result, updated_by, updated_at,
           alert_on_open/close/offline, daily_summary_hour, line_to/{id}: ชื่อ (เว็บ/สมัครผ่านแชต),
           line_test_req, line_test_result                                 ← มือถือเขียน / บอร์ดอ่าน
  status   ntu, voltage, valve, mode, sensor_fault, rssi, fw, uptime_s, ts,
           line{on, to, sent, quota, used, err}                           ← บอร์ดเขียนทุก 5 วิ
  events/  valve_open, valve_close, max_open, sensor_fault, reboot ... (+ line_sent)
  history/ {ts, ntu, valve} ทุก 20 วิ
  daily/YYYY-MM-DD  blowdowns, open_s, turbid_s, ntu_min/max/avg
  hub      ts, ok, err, offline, sheet_url, line, register                ← Apps Script เขียน (ขั้นที่ 10)
```

## ทดสอบอัตโนมัติ (สำหรับนักพัฒนา)

```sh
sh firebase/test/run_tests.sh          # เฟิร์มแวร์จริง ⇄ Firebase Emulator + ตัวจำลอง LINE + กฎความปลอดภัย (88 ข้อ)
                                       # + Google Apps Script (Code.gs) กับบริการ Google จำลอง (49 ข้อ)
WEB=1 sh firebase/test/run_tests.sh    # + หน้าเว็บบนมือถือจำลอง iPhone 13 ⇄ บอร์ดจำลอง (41 ข้อ)
```

ต้องมี Node 18+, Java 21+, g++ (และ Playwright + Chromium สำหรับ `WEB=1`)
