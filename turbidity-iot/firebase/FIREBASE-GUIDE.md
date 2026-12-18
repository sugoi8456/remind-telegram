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

ทั้งมือถือและบอร์ด **ต่างคนต่างต่อออกไปหา Firebase** จึงไม่ต้องรู้ IP กัน ไม่ต้องเปิดพอร์ตเราเตอร์

| ไฟล์ | ใช้ทำอะไร |
|---|---|
| `firmware/aquaguard_firebase/` | โค้ด ESP32 (เปิดไฟล์ `.ino` ใน Arduino IDE) |
| `web/dist/index.html` | หน้าเว็บไฟล์เดียว สำหรับ deploy บน Netlify |
| `database.rules.json` | กฎความปลอดภัยของฐานข้อมูล (วางใน Firebase Console) |
| `firebase.json` | ใช้กับ Firebase CLI/Emulator (ไม่บังคับ) |
| `test/` | ชุดทดสอบอัตโนมัติ (ไม่ต้องใช้ตอนติดตั้งจริง) |

> รุ่นนี้ **ยังไม่มีแจ้งเตือน LINE OA** (ต้องใช้ Cloud Functions ซึ่งต้องเปิดแพ็กเกจ Blaze แบบผูกบัตร)
> ถ้าต้องการ LINE ให้ใช้รุ่นเซิร์ฟเวอร์ Node เดิม (`server/` + `firmware/turbidity_valve/`) ซึ่งยังอยู่ครบ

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
=== AquaGuard (Firebase) v2.0.0-firebase ===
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

## โควตาฟรี (Spark) พอไหม

| รายการ | ใช้จริงโดยประมาณ (1 บอร์ด) | ฟรี |
|---|---|---|
| พื้นที่เก็บข้อมูล | ~0.3 MB/วัน (ประวัติทุก 20 วิ) ≈ 100 MB/ปี | 1 GB |
| ดาวน์โหลด | ~1–2 GB/เดือน (ส่วนใหญ่จากบอร์ดอ่านคำสั่งทุก 2 วิ) | 10 GB/เดือน |
| ผู้ใช้เปิดเว็บพร้อมกัน | ไม่กี่คน | 100 การเชื่อมต่อ |
| Netlify | ไฟล์เดียว 300 KB | 100 GB/เดือน |

ถ้าใช้งานหลายปี: Realtime Database → Data → `devices/esp32-…/history` → ลบทิ้งได้เป็นครั้งคราว
(สถิติรายวัน/รายเดือนอยู่ใน `daily` ไม่หายไปด้วย)

## โครงสร้างข้อมูล (สำหรับอ้างอิง)

```
admins/{uid}: true
devices/esp32-turbidity-01/
  ctrl     mode(auto|open|close), threshold_ntu, open_delay_s, close_delay_s, max_open_s,
           clean_voltage, cal_req, cal_result, updated_by, updated_at      ← มือถือเขียน / บอร์ดอ่าน
  status   ntu, voltage, valve, mode, sensor_fault, rssi, fw, uptime_s, ts  ← บอร์ดเขียนทุก 5 วิ
  events/  valve_open, valve_close, max_open_lock, sensor_fault, reboot ...
  history/ {ts, ntu, valve} ทุก 20 วิ
  daily/YYYY-MM-DD  blowdowns, open_s, turbid_s, ntu_min/max/avg
```

## ทดสอบอัตโนมัติ (สำหรับนักพัฒนา)

```sh
sh firebase/test/run_tests.sh          # เฟิร์มแวร์จริง ⇄ Firebase Emulator + กฎความปลอดภัย (54 ข้อ)
WEB=1 sh firebase/test/run_tests.sh    # + หน้าเว็บบนมือถือจำลอง iPhone 13 ⇄ บอร์ดจำลอง (25 ข้อ)
```

ต้องมี Node 18+, Java 21+, g++ (และ Playwright + Chromium สำหรับ `WEB=1`)
