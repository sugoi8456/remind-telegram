# คู่มือลงโค้ด ESP32-WROOM-32 ด้วย Arduino IDE

> ✅ ตรรกะควบคุมและโค้ด `.ino` ทั้งไฟล์ผ่านการคอมไพล์/ทดสอบบนคอมพิวเตอร์แล้ว (ArduinoJson v7 ตัวจริง + ESP32 API จำลอง — ดู `firmware/test/`)
> ⚠️ ยังไม่ได้คอมไพล์ด้วย Arduino IDE จริงและยังไม่ได้ลองกับบอร์ดจริง หากพบ error ให้คัดลอกข้อความ error มาเพื่อแก้ไข

## 1. เตรียมโปรแกรม (ครั้งแรกครั้งเดียว)

1. ติดตั้ง **Arduino IDE 2.x** จาก arduino.cc
2. ติดตั้งไดรเวอร์ USB ตามชิปบนบอร์ด (ดูชิปใกล้ช่อง USB)
   - **CP2102** → ไดรเวอร์ CP210x (Silicon Labs)
   - **CH340** → ไดรเวอร์ CH340 (WCH)
   - เสียบสายแล้วต้องเห็นพอร์ต COM ใหม่ (Windows: Device Manager / Mac: `/dev/cu.*`) — ใช้สาย USB ที่ส่งข้อมูลได้ ไม่ใช่สายชาร์จอย่างเดียว
3. เพิ่มบอร์ด ESP32
   - **File → Preferences** → *Additional boards manager URLs* ใส่
     `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
   - **Tools → Board → Boards Manager** → ค้นหา `esp32` → ติดตั้ง **esp32 by Espressif Systems** (รองรับ v2.x และ v3.x)
4. ติดตั้งไลบรารี: **Tools → Manage Libraries** → `ArduinoJson` ของ **Benoit Blanchon เวอร์ชัน 7.x**
   (`WiFi`, `HTTPClient`, `Preferences` มากับบอร์ด ESP32 แล้ว)

## 2. เปิดโปรเจกต์

**File → Open** → `firmware/turbidity_valve/turbidity_valve.ino`
ไฟล์ `config.h` ต้องอยู่ในโฟลเดอร์เดียวกัน และชื่อโฟลเดอร์ต้องเป็น `turbidity_valve` ตรงกับชื่อไฟล์ .ino
จะเห็นแท็บ `turbidity_valve.ino`, `config.h`, `controller.h` (ตรรกะเปิด/ปิดวาล์ว — ไม่ต้องแก้), `secrets.example.h` และ `secrets.h` (ถ้ามี)

## 3. ใส่ค่าลับใน `secrets.h` ก่อนอัปโหลด

คัดลอก `secrets.example.h` เป็น `secrets.h` (โฟลเดอร์เดียวกัน) แล้วแก้ — ถ้าได้ zip ที่มี `secrets.h` มาแล้ว ไม่ต้องแก้อะไร

```cpp
#define WIFI_SSID      "ชื่อ Wi-Fi"
#define WIFI_PASSWORD  "รหัส Wi-Fi"
#define SERVER_URL     "auto"                       // ค้นหาคอมที่รัน server เอง (หรือใส่ "http://IP:3000")
#define DEVICE_KEY     "..."                        // ต้องตรงกับ DEVICE_KEY ใน server/.env
```

`secrets.h` ไม่ถูกเก็บใน git — กันรหัส Wi-Fi หลุดขึ้นอินเทอร์เน็ต ส่วนค่าอื่นแก้ใน `config.h`:

```cpp
#define RELAY_ACTIVE_HIGH true                      // จัมเปอร์รีเลย์ H = true, L = false
#define DIVIDER_RATIO  1.5f                         // R1 10k + R2 20k → (10+20)/20
```

- ESP32 ใช้ได้เฉพาะ Wi-Fi **2.4 GHz**
- `SERVER_URL "auto"` (แนะนำ): บอร์ด broadcast หาเซิร์ฟเวอร์ใน Wi-Fi วงเดียวกันเอง (UDP 41234) — ไม่ต้องรู้ IP คอม และถ้า IP คอมเปลี่ยน บอร์ดหาใหม่ให้เอง · Serial Monitor จะขึ้น `[discover] พบเซิร์ฟเวอร์ http://192.168.x.x:3000`
  - บอร์ดเชื่อเฉพาะเซิร์ฟเวอร์ที่มี `DEVICE_KEY` ตรงกัน (ตรวจลายเซ็น HMAC) เครื่องอื่นปลอมตัวไม่ได้
  - ถ้าขึ้น `[discover] ยังไม่พบ` นาน: ตรวจว่าคอมต่อ Wi-Fi เดียวกัน, ตอน Windows Firewall ถามให้กด **Allow** (Private network), เราเตอร์บางรุ่นเปิด "AP/Client isolation" ไว้จะ broadcast ไม่ผ่าน → ใส่ IP เองแทน
- ถ้าใส่ IP เอง ห้ามใช้ `localhost` — ใช้ IP วงแลนของคอมที่รันเซิร์ฟเวอร์ (Windows: `ipconfig`) และเปิดพอร์ต 3000 ใน Firewall
- ถ้าเซิร์ฟเวอร์เป็น `https://` บอร์ดจะเข้ารหัสให้อัตโนมัติ (ค่าเริ่มต้นไม่ตรวจใบรับรอง — ถ้าต้องการตรวจ ให้ใส่ `SERVER_ROOT_CA` ใน `secrets.h`)
- `DEVICE_KEY` ไม่ตรง หรือใน `.env` เว้นว่าง → เซิร์ฟเวอร์ไม่รับข้อมูล

## 4. ตั้งค่าบอร์ดและอัปโหลด

| เมนู Tools | ค่า |
|---|---|
| Board | **ESP32 Dev Module** |
| Port | พอร์ต COM ของบอร์ด |
| Upload Speed | 921600 (ถ้าพลาดลด 115200) |
| Flash Size | 4MB |
| Partition Scheme | Default 4MB with spiffs |

กด **Verify (✓)** → **Upload (→)**
ถ้าค้างที่ `Connecting........___` ให้ **กดปุ่ม BOOT ค้าง** จนเห็น `Writing at 0x...` แล้วปล่อย เสร็จแล้วกด **EN** เพื่อรีสตาร์ท

## 5. ตรวจผลใน Serial Monitor (115200)

```
=== AquaGuard Turbidity Valve Controller v1.2.0 ===
threshold=100.0 NTU, open after 10s, close after 10s, max open 30s
[wifi] connecting to "MyWiFi"...
[wifi] connected, IP 192.168.1.77, RSSI -58 dBm
V=4.192 NTU=30.4 valve=OPEN above=0s normal=12s
```

- `[http] telemetry failed: -1` → ต่อเซิร์ฟเวอร์ไม่ได้ (ตรวจ IP / Firewall / Wi-Fi วงเดียวกัน)
- `[http] 401 - DEVICE_KEY ไม่ตรง...` → `DEVICE_KEY` ไม่ตรงกับ `.env`
- `[config] thr=...` → รับค่าตั้งจากหน้าเว็บสำเร็จ
- LED บนบอร์ด (GPIO2): ติดค้าง = วาล์วเปิด · กะพริบเร็ว = เซ็นเซอร์ผิดปกติ

## 6. ลำดับทดสอบที่แนะนำ

1. ยังไม่ต่อ 12V/วาล์ว — เสียบ USB อย่างเดียว ดู Serial Monitor
2. ต่อเซ็นเซอร์ผ่าน **วงจรแบ่งแรงดัน** (ห้ามต่อตรงเข้า GPIO34 — เซ็นเซอร์ให้ถึง 4.5V) → จุ่มหัวเซ็นเซอร์ในน้ำใส (NTU ≤ มาตรฐาน) 10 วินาที รีเลย์ต้องคลิกและไฟติด (ครบ 30 วินาทีจะตัดเองและพัก) · เอานิ้วบังหัวเซ็นเซอร์ (NTU สูง) 10 วินาที รีเลย์ต้องตัด
3. ถ้ารีเลย์ทำงานกลับด้าน สลับ `RELAY_ACTIVE_HIGH` หรือย้ายจัมเปอร์
4. ค่อยต่อ 12V + วาล์ว พร้อมไดโอด 1N4007 คร่อมขั้ววาล์ว (ดูแผนภาพใน README หัวข้อ 2)
5. คาลิเบรต: จุ่มเซ็นเซอร์ในน้ำสะอาด รอค่านิ่ง → หน้าเว็บ → ตั้งค่า → *ตั้งค่าน้ำสะอาด = แรงดันปัจจุบัน*

## 7. ปัญหาที่พบบ่อย

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| ไม่เห็นพอร์ต COM | ยังไม่ลงไดรเวอร์ หรือสาย USB เป็นแบบชาร์จอย่างเดียว |
| `ArduinoJson.h: No such file` | ยังไม่ติดตั้งไลบรารี ArduinoJson |
| error เกี่ยวกับ `JsonDocument` | ArduinoJson เป็น v6 → อัปเดตเป็น v7 |
| บอร์ดรีเซ็ตตอนวาล์วทำงาน | ใส่ไดโอดคร่อมวาล์ว + ตัวเก็บประจุ 100µF ใกล้ ESP32 แยกสาย 12V ห่างสายเซ็นเซอร์ |
| เซ็นเซอร์ผิดปกติ / NTU 3000 | สายหลุด หรือวงจรแบ่งแรงดันต่อผิด (แรงดัน < 0.3V ระบบถือว่าเสียและปิดวาล์ว) |
| ต่อ Wi-Fi ไม่ได้ | ใช้ 5 GHz อยู่ หรือชื่อ/รหัสผิด |

บอร์ดควบคุมวาล์วเองทั้งหมด — Wi-Fi หรือเซิร์ฟเวอร์ล่ม วาล์วยังทำงานตามความขุ่น เหตุการณ์ที่ส่งไม่ทันจะส่งตามเมื่อกลับมาออนไลน์ ค่าตั้งจากเว็บถูกจำไว้ในบอร์ด (ปิด-เปิดไฟไม่หาย)

## 8. ทดสอบสัญญาณ Wi-Fi (โปรแกรมแยก `firmware/wifi_signal_test/`)

ใช้ตรวจหน้างานว่าจุดติดตั้งบอร์ดสัญญาณพอหรือไม่ และบอร์ดคุยกับเซิร์ฟเวอร์ได้ไหม

1. คัดลอก `turbidity_valve/secrets.h` ไปไว้ใน `wifi_signal_test/` (หรือแก้ `WIFI_SSID` / `WIFI_PASSWORD` / `SERVER_URL` ในไฟล์ `.ino` ตรง ๆ)
2. เปิด `wifi_signal_test/wifi_signal_test.ino` → Upload → เปิด Serial Monitor 115200
3. อ่านผล:
   - ทุก 1 วินาที: `RSSI -58 dBm [######----] ดี | ช่อง 6 | ต่ำสุด/สูงสุด/เฉลี่ย | หลุด 0`
   - ทุก 10 วินาที: ทดสอบอินเทอร์เน็ต และ `SERVER_URL/api/health` พร้อมเวลาตอบสนอง
   - ทุก 60 วินาที: สรุป + คำแนะนำ · ถ้าหลุดจะบอกสาเหตุ (รหัสผิด, หา Wi-Fi ไม่เจอ, สัญญาณหาย)
4. คำสั่งพิมพ์ใน Serial Monitor: `i` ข้อมูล · `s` สแกน Wi-Fi รอบข้าง · `t` ทดสอบทันที · `r` ต่อใหม่ · `c` ล้างสถิติ · `p` หยุด/เล่น · `h` วิธีใช้

| RSSI | ความหมาย |
|---|---|
| ≥ -55 dBm | ดีมาก |
| -56 ถึง -67 | ดี — ใช้งานจริงได้สบาย |
| -68 ถึง -75 | พอใช้ — ถ้าอยู่ในตู้โลหะอาจลดลงอีก |
| -76 ถึง -85 | อ่อน — หลุดบ่อย ควรย้ายจุดหรือเพิ่มตัวขยายสัญญาณ |
| < -85 | แย่มาก |

> ทดสอบเสร็จแล้ว **ต้องอัปโหลด `turbidity_valve.ino` กลับเข้าไปใหม่** — โปรแกรมทดสอบไม่ได้ควบคุมวาล์ว

## 9. ล้างการตั้งค่าบอร์ดทั้งหมด + ตั้ง Wi-Fi ใหม่ (`firmware/factory_reset_wifi/`)

ใช้เมื่อย้ายไปใช้ Wi-Fi/เราเตอร์ใหม่ หรืออยากให้บอร์ดกลับเป็นค่าเริ่มต้น

1. เปิด `factory_reset_wifi/factory_reset_wifi.ino` → Upload → เปิด Serial Monitor 115200
2. พิมพ์ `RESET` → Enter — บอร์ดล้างค่าตั้งวาล์ว (NTU, เวลา, คาลิเบรต, โหมด) และ Wi-Fi ที่จำไว้ทั้งหมด
3. บอร์ดสแกน Wi-Fi ให้ → พิมพ์หมายเลข (หรือชื่อ Wi-Fi ที่ซ่อนไว้) → พิมพ์รหัสผ่าน → บอร์ดทดสอบเชื่อมต่อจริง (ถ้ารหัสผิดจะบอกและให้ลองใหม่)
4. เชื่อมต่อได้แล้ว บอร์ดพิมพ์ `#define WIFI_SSID ...` / `#define WIFI_PASSWORD ...` ให้คัดลอกไปแทนใน `turbidity_valve/secrets.h` พร้อมบอกช่วง IP สำหรับ `SERVER_URL`
5. แก้ `secrets.h` → อัปโหลด `turbidity_valve.ino` กลับเข้าไป

**อีกวิธี (ไม่ต้องใช้โปรแกรมนี้):** Arduino IDE → **Tools → Erase All Flash Before Sketch Upload → Enabled** แล้วอัปโหลด `turbidity_valve.ino` ที่แก้ `secrets.h` เป็น Wi-Fi ใหม่แล้ว — ลบทุกอย่างในบอร์ดก่อนลงโปรแกรม (อย่าลืมตั้งกลับเป็น Disabled ภายหลัง)

> ค่าบนเซิร์ฟเวอร์/หน้าเว็บไม่ถูกลบ — เมื่อบอร์ดกลับมาออนไลน์จะรับค่าตั้งจากเว็บไปใช้ตามเดิม

## 10. ล้างบอร์ดทั้งหมด — ทั้งโปรแกรมและค่าตั้ง (บอร์ดเปล่าเหมือนใหม่)

ลบ **ทุกอย่าง** ในแฟลชของ ESP32: โปรแกรมเดิม, ค่าตั้งวาล์ว (NTU, เวลา, คาลิเบรต, โหมด), Wi-Fi ที่จำไว้
(ถอดไฟ 12V ของวาล์วออกก่อนก็ได้เพื่อความปลอดภัย — ระหว่างล้างวาล์วจะปิดอยู่แล้ว)

**วิธี A — Arduino IDE (ง่ายสุด แนะนำ)**
1. เปิด `firmware/blank_esp32/blank_esp32.ino`
2. **Tools → Erase All Flash Before Sketch Upload → Enabled**
3. Board `ESP32 Dev Module` + Port ถูกต้อง → **Upload** (ถ้าขึ้น `Connecting....` นาน ให้กดปุ่ม BOOT ค้างไว้จนเริ่มเขียน)
4. Serial Monitor 115200 ต้องขึ้น:
   ```
   [OK] ไม่มีค่าตั้งระบบวาล์ว (NTU/เวลา/คาลิเบรต/โหมด)
   [OK] ไม่มี Wi-Fi ที่จำไว้
   ผล: บอร์ดสะอาด — ไม่มีโปรแกรม/ค่าตั้งเดิมเหลืออยู่
   ```
5. ตั้ง **Erase All Flash Before Sketch Upload → Disabled** กลับ (ไม่อย่างนั้นทุกครั้งที่อัปโหลดจะล้างค่าตั้งทิ้ง)

**วิธี B — คำสั่ง esptool (Command Prompt)** — esptool มากับ Arduino IDE อยู่แล้ว
```
cd %LOCALAPPDATA%\Arduino15\packages\esp32\tools\esptool_py
dir
cd <ชื่อโฟลเดอร์เวอร์ชันที่เห็น>
esptool.exe --chip esp32 --port COM3 erase_flash
```
(เปลี่ยน `COM3` เป็นพอร์ตของบอร์ด · macOS/Linux: `~/Library/Arduino15/...` หรือ `~/.arduino15/...` และใช้ `./esptool`)
ขึ้น `Chip erase completed successfully` = เสร็จ · บอร์ดจะว่างจริง ๆ — Serial Monitor จะขึ้น `invalid header: 0xffffffff` วนซ้ำ ซึ่ง**ปกติ** เพราะไม่มีโปรแกรมแล้ว

**วิธี C — ผ่านเว็บเบราว์เซอร์ (ไม่ต้องลงโปรแกรม)**
เปิด `https://espressif.github.io/esptool-js/` ด้วย Chrome/Edge (เครื่องมือทางการของ Espressif) → Baudrate 115200 → **Connect** → เลือกพอร์ต → **Erase Flash** → รอขึ้นว่าเสร็จ → **Disconnect** (ต้องปิด Serial Monitor ใน Arduino IDE ก่อน)

**เริ่มระบบใหม่หลังล้าง:** ใส่ค่าใน `turbidity_valve/secrets.h` (หัวข้อ 3) → อัปโหลด `turbidity_valve.ino` (หัวข้อ 4) — บอร์ดจะใช้ค่าเริ่มต้น 100 NTU · เปิด 10 วิ · ปิด 10 วิ · เปิดนานสุด 30 วิ แล้วรับค่าจากหน้าเว็บเมื่อออนไลน์

> การล้างบอร์ดไม่ลบข้อมูลบนเซิร์ฟเวอร์ (ประวัติ, สถิติ, ค่าตั้งบนเว็บ) — ถ้าต้องการล้างฝั่งเว็บด้วย ให้ปิดเซิร์ฟเวอร์แล้วลบไฟล์ `server/data/` (ฐานข้อมูล SQLite) จากนั้นเปิดใหม่
