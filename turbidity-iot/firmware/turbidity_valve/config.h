#pragma once
// =====================================================================
//  ตั้งค่าอุปกรณ์ ESP32-WROOM-32
//  ค่าลับ (Wi-Fi, URL เซิร์ฟเวอร์, DEVICE_KEY) ใส่ในไฟล์ secrets.h ในโฟลเดอร์เดียวกัน
//    → คัดลอก secrets.example.h เป็น secrets.h แล้วแก้
//    → secrets.h ไม่ถูกเก็บใน git (กันรหัสหลุดขึ้นอินเทอร์เน็ต)
//  ค่าด้านล่างที่มี #ifndef เป็นค่าสำรอง ใช้เมื่อไม่มี secrets.h
// =====================================================================
#if defined(__has_include)
#  if __has_include("secrets.h")
#    include "secrets.h"
#  endif
#endif

// ---------- Wi-Fi (2.4 GHz เท่านั้น) ----------
#ifndef WIFI_SSID
#define WIFI_SSID        "YOUR_WIFI_SSID"
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD    "YOUR_WIFI_PASSWORD"
#endif

// ---------- เซิร์ฟเวอร์ (Node.js ในโฟลเดอร์ server/) ----------
// "auto" (แนะนำ) = บอร์ดค้นหาคอมที่รันเซิร์ฟเวอร์ในวง Wi-Fi เดียวกันเอง ไม่ต้องรู้ IP
// หรือกำหนดเอง เช่น "http://192.168.1.50:3000"  หรือ  "https://your-app.onrender.com"
// ถ้าเป็น https:// บอร์ดจะเข้ารหัสการเชื่อมต่อให้อัตโนมัติ แต่ "ไม่ตรวจใบรับรอง"
// ต้องการตรวจใบรับรองด้วย ให้ #define SERVER_ROOT_CA "-----BEGIN CERTIFICATE-----\n...\n" ใน secrets.h
#ifndef SERVER_URL
#define SERVER_URL       "auto"
#endif
#ifndef DEVICE_ID
#define DEVICE_ID        "esp32-turbidity-01"
#endif
#ifndef DEVICE_KEY
#define DEVICE_KEY       "change-me-device-key"   // ต้องตรงกับ DEVICE_KEY ใน .env ของ server
#endif

// ---------- ขาที่ใช้ ----------
#define PIN_TURBIDITY    34   // ADC1_CH6 (input-only) ← สัญญาณ A จากเซ็นเซอร์ผ่านวงจรแบ่งแรงดัน
#define PIN_RELAY        26   // → IN ของ Optocoupler relay module
#define PIN_STATUS_LED   2    // LED บนบอร์ด

// Optocoupler module แบบ High/Low trigger: ตั้งให้ตรงกับจัมเปอร์บนโมดูล
//   จัมเปอร์ H → true  (ส่ง HIGH = รีเลย์ทำงาน)
//   จัมเปอร์ L → false (ส่ง LOW  = รีเลย์ทำงาน)
#define RELAY_ACTIVE_HIGH true

// ---------- วงจรแบ่งแรงดัน ----------
// เซ็นเซอร์ใช้ไฟ 5V ให้สัญญาณ 0–4.5V แต่ ADC ของ ESP32 รับได้ ~3.1V
// R1 = 10k (จากเซ็นเซอร์ → GPIO34), R2 = 20k (GPIO34 → GND)
// Vsensor = Vadc * (R1 + R2) / R2 = Vadc * 1.5
#define DIVIDER_RATIO    1.5f

// ---------- ค่าเริ่มต้นของการควบคุม (เซิร์ฟเวอร์ส่งค่าใหม่มาทับได้) ----------
#define DEFAULT_THRESHOLD_NTU   100.0f  // ค่ามาตรฐานความขุ่น (NTU) — แนะนำ 50–1000 สำหรับ SEN0189 + ADC ของ ESP32
#define DEFAULT_OPEN_DELAY_S    10      // NTU ≤ มาตรฐาน (น้ำใส) ต่อเนื่องกี่วินาทีจึงเปิดวาล์ว
#define DEFAULT_CLOSE_DELAY_S   10      // NTU > มาตรฐาน (น้ำขุ่น) ต่อเนื่องกี่วินาทีจึงปิดวาล์ว
#define DEFAULT_MAX_OPEN_S      30      // เปิดนานสุดกี่วินาที แล้วปิด+ล็อกจนน้ำขุ่นครบเวลาปิด (0 = ไม่จำกัด)
#define DEFAULT_CLEAN_VOLTAGE   4.20f   // แรงดันเซ็นเซอร์ในน้ำสะอาด (ใช้คาลิเบรต)

// ---------- จังหวะเวลา ----------
#define SAMPLE_INTERVAL_MS      500     // อ่านค่า NTU ทุก 0.5 วินาที
#define TELEMETRY_INTERVAL_MS   5000    // ส่งข้อมูลขึ้นเซิร์ฟเวอร์ทุก 5 วินาที
#define HTTP_TIMEOUT_MS         4000
