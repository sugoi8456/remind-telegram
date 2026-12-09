#pragma once
// =====================================================================
//  ตัวอย่างไฟล์ค่าลับ — คัดลอกไฟล์นี้เป็น "secrets.h" (โฟลเดอร์เดียวกัน) แล้วแก้ค่า
//  secrets.h จะไม่ถูกเก็บใน git
// =====================================================================

// Wi-Fi (ESP32 ใช้ได้เฉพาะ 2.4 GHz)
#define WIFI_SSID      "YOUR_WIFI_SSID"
#define WIFI_PASSWORD  "YOUR_WIFI_PASSWORD"

// IP ของคอมที่รันเซิร์ฟเวอร์ (Windows: ipconfig → IPv4 Address) + พอร์ต 3000
#define SERVER_URL     "http://192.168.1.50:3000"

// ต้องตรงกับ DEVICE_KEY ในไฟล์ server/.env
#define DEVICE_KEY     "change-me-device-key"
