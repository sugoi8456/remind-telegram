#pragma once
// =====================================================================
//  ตัวอย่างไฟล์ค่าลับ — คัดลอกไฟล์นี้เป็น "secrets.h" (โฟลเดอร์เดียวกัน) แล้วแก้ค่า
//  secrets.h จะไม่ถูกเก็บใน git  · วิธีหาค่าแต่ละตัว: FIREBASE-GUIDE.md
// =====================================================================

// Wi-Fi (ESP32 ใช้ได้เฉพาะ 2.4 GHz)
#define WIFI_SSID      "YOUR_WIFI_SSID"
#define WIFI_PASSWORD  "YOUR_WIFI_PASSWORD"

// Firebase: Project settings → General → Web API Key
#define FIREBASE_API_KEY        "YOUR_FIREBASE_WEB_API_KEY"
// Firebase: Realtime Database → ลิงก์ด้านบนของหน้า Data (ไม่มี / ท้าย)
#define FIREBASE_DATABASE_URL   "https://YOUR-PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app"

// บัญชีของบอร์ดใน Firebase Authentication (สร้างเองในหน้า Users)
//   อีเมลต้องเป็น  <DEVICE_ID>@aquaguard.example.com  ตามกฎความปลอดภัยของฐานข้อมูล
#define DEVICE_ID                 "esp32-turbidity-01"
#define FIREBASE_DEVICE_EMAIL     "esp32-turbidity-01@aquaguard.example.com"
#define FIREBASE_DEVICE_PASSWORD  "YOUR_DEVICE_PASSWORD"
