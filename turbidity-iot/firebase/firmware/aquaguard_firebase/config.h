#pragma once
// =====================================================================
//  ตั้งค่าอุปกรณ์ ESP32-WROOM-32 (รุ่น Firebase)
//  ค่าลับ (Wi-Fi, Firebase) ใส่ในไฟล์ secrets.h ในโฟลเดอร์เดียวกัน
//    → คัดลอก secrets.example.h เป็น secrets.h แล้วแก้ · secrets.h ไม่ถูกเก็บใน git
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

// ---------- Firebase ----------
#ifndef FIREBASE_API_KEY
#define FIREBASE_API_KEY          "YOUR_FIREBASE_WEB_API_KEY"
#endif
#ifndef FIREBASE_DATABASE_URL
#define FIREBASE_DATABASE_URL     "https://YOUR-PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app"
#endif
#ifndef DEVICE_ID
#define DEVICE_ID                 "esp32-turbidity-01"
#endif
#ifndef FIREBASE_DEVICE_EMAIL
#define FIREBASE_DEVICE_EMAIL     DEVICE_ID "@aquaguard.example.com"
#endif
#ifndef FIREBASE_DEVICE_PASSWORD
#define FIREBASE_DEVICE_PASSWORD  "YOUR_DEVICE_PASSWORD"
#endif
// ปกติไม่ต้องแก้ (ใช้แก้เป็นตัวจำลองตอนทดสอบบนคอมพิวเตอร์)
#ifndef FIREBASE_AUTH_URL
#define FIREBASE_AUTH_URL         "https://identitytoolkit.googleapis.com"
#endif
#ifndef FIREBASE_DB_QUERY_EXTRA
#define FIREBASE_DB_QUERY_EXTRA   ""
#endif
// ตรวจใบรับรอง Firebase ด้วย Root CA ใน root_ca.h (แนะนำ)
// ถ้าเชื่อมต่อไม่ได้เพราะใบรับรอง (Serial ขึ้น -1 ทั้งที่เน็ตใช้ได้) ลองตั้งเป็น 1 ชั่วคราวเพื่อหาสาเหตุ
#ifndef FIREBASE_INSECURE_TLS
#define FIREBASE_INSECURE_TLS 0
#endif

// ---------- LINE Official Account (ไม่ใส่ token = ไม่ส่ง LINE) ----------
// LINE Developers → channel ของ OA → แท็บ Messaging API → Channel access token (long-lived) → Issue
#ifndef LINE_CHANNEL_ACCESS_TOKEN
#define LINE_CHANNEL_ACCESS_TOKEN ""
#endif
#ifndef LINE_API_URL
#define LINE_API_URL              "https://api.line.me"
#endif
#ifndef LINE_INSECURE_TLS
#define LINE_INSECURE_TLS 0
#endif
// กันโควตาหมด: แจ้งเปิด/ปิดวาล์วได้สูงสุดกี่ข้อความต่อชั่วโมง (เกินแล้วรวบยอดแจ้งในข้อความถัดไป)
#ifndef LINE_MAX_VALVE_MSG_PER_HOUR
#define LINE_MAX_VALVE_MSG_PER_HOUR 12
#endif
// รูปแบบแจ้งเตือน: 1 = การ์ด infographic (Flex Message) · 0 = ข้อความตัวอักษรแบบเดิม
#ifndef LINE_USE_FLEX
#define LINE_USE_FLEX 1
#endif
// ลิงก์หน้าเว็บ (เช่น https://xxxx.netlify.app) → ใส่ปุ่ม "เปิดแดชบอร์ด" ท้ายการ์ด · เว้นว่าง = ไม่มีปุ่ม
#ifndef LINE_DASHBOARD_URL
#define LINE_DASHBOARD_URL ""
#endif
// ขาดการเชื่อมต่อนานเกินเท่านี้ → เมื่อกลับมาออนไลน์ส่ง LINE แจ้ง
#define OFFLINE_ALERT_MS        60000
#define LINE_QUOTA_INTERVAL_MS  1800000  // อัปเดตจำนวนข้อความที่ใช้ไปทุก 30 นาที
#define LINE_MAX_RECIPIENTS     20

// ---------- ขาที่ใช้ ----------
#define PIN_TURBIDITY    34   // ADC1_CH6 (input-only) ← สัญญาณ A จากเซ็นเซอร์ผ่านวงจรแบ่งแรงดัน
#define PIN_RELAY        26   // → IN ของ Optocoupler relay module
#define PIN_STATUS_LED   2    // LED บนบอร์ด

// Optocoupler module แบบ High/Low trigger: ตั้งให้ตรงกับจัมเปอร์บนโมดูล
//   จัมเปอร์ H → true  (ส่ง HIGH = รีเลย์ทำงาน) · จัมเปอร์ L → false (ส่ง LOW = รีเลย์ทำงาน)
#define RELAY_ACTIVE_HIGH true

// ---------- วงจรแบ่งแรงดัน ----------
// R1 = 10k (จากเซ็นเซอร์ → GPIO34), R2 = 20k (GPIO34 → GND) → Vsensor = Vadc * 1.5
#define DIVIDER_RATIO    1.5f

// ---------- ค่าเริ่มต้นของการควบคุม (เปลี่ยนได้จากหน้าเว็บ) ----------
#define DEFAULT_THRESHOLD_NTU   5.0f    // ค่ามาตรฐานความขุ่น (NTU) — ต้องคาลิเบรตในน้ำสะอาดก่อนใช้
#define DEFAULT_OPEN_DELAY_S    10      // NTU > มาตรฐาน (น้ำขุ่น) ต่อเนื่องกี่วินาทีจึงเปิดวาล์ว
#define DEFAULT_CLOSE_DELAY_S   10      // NTU ≤ มาตรฐาน (น้ำใส) ต่อเนื่องกี่วินาทีจึงปิดวาล์ว
#define DEFAULT_MAX_OPEN_S      30      // เปิดนานสุดกี่วินาที แล้วปิดและวัดความขุ่นใหม่ (0 = ไม่จำกัด)
#define DEFAULT_CLEAN_VOLTAGE   4.20f   // แรงดันเซ็นเซอร์ในน้ำสะอาด (ใช้คาลิเบรต)

// ---------- จังหวะเวลา ----------
#define SAMPLE_INTERVAL_MS      500     // อ่านค่า NTU ทุก 0.5 วินาที
#define CTRL_POLL_MS            2000    // ตรวจคำสั่งเปิด–ปิด/ค่าตั้งจาก Firebase ทุก 2 วินาที
#define STATUS_INTERVAL_MS      5000    // อัปเดตสถานะขึ้น Firebase ทุก 5 วินาที
#define HISTORY_INTERVAL_MS     20000   // บันทึกค่าลงประวัติ (กราฟ) ทุก 20 วินาที
#define DAILY_INTERVAL_MS       60000   // บันทึกสถิติรายวันทุก 1 นาที
#define HTTP_TIMEOUT_MS         6000
#define TZ_OFFSET_S             (7 * 3600)   // เวลาประเทศไทย (UTC+7) สำหรับแบ่งสถิติรายวัน
