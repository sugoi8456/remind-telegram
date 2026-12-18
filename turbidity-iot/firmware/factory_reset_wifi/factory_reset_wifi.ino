/*
 * =====================================================================
 *  ล้างการตั้งค่าบอร์ด ESP32 ทั้งหมด แล้วตั้งค่า Wi-Fi ใหม่ (AquaGuard)
 * =====================================================================
 *  ขั้นตอนในโปรแกรม (Serial Monitor 115200):
 *   1) พิมพ์ RESET แล้ว Enter เพื่อยืนยัน
 *   2) ล้างทั้งหมด: ค่าตั้งวาล์วใน NVS (ค่ามาตรฐาน NTU, เวลาเปิด/ปิด, คาลิเบรต, โหมด)
 *      + ชื่อ/รหัส Wi-Fi ที่ ESP32 จำไว้ + ข้อมูลอื่นทั้งหมดในพื้นที่ NVS
 *   3) สแกน Wi-Fi รอบข้าง → เลือกหมายเลข (หรือพิมพ์ชื่อ) → พิมพ์รหัสผ่าน
 *   4) ทดสอบเชื่อมต่อจริง แสดง IP / ความแรงสัญญาณ
 *   5) พิมพ์บรรทัดสำหรับวางใน turbidity_valve/secrets.h ให้คัดลอก
 *
 *  ข้ามการพิมพ์ได้: ใส่ NEW_WIFI_SSID / NEW_WIFI_PASSWORD ด้านล่าง
 *
 *  หลังจากนั้น: แก้ secrets.h ตามที่โปรแกรมพิมพ์ให้ แล้วอัปโหลด turbidity_valve.ino กลับเข้าไป
 *  (โปรแกรมนี้ไม่ได้ควบคุมวาล์ว — รีเลย์จะไม่ทำงานระหว่างนี้)
 * =====================================================================
 */
#include <WiFi.h>
#include <Preferences.h>
#include <nvs_flash.h>

#define NEW_WIFI_SSID     ""     // เว้นว่าง = เลือกจาก Serial Monitor
#define NEW_WIFI_PASSWORD ""

// ------------------------------------------------------------------
volatile uint8_t gLastReason = 0;
void onWiFiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) gLastReason = info.wifi_sta_disconnected.reason;
}

const char* reasonText(uint8_t r) {
  switch (r) {
    case 15: case 204: return "รหัสผ่านไม่ถูกต้อง";
    case 202: case 23: return "ยืนยันตัวตนไม่ผ่าน — ตรวจรหัสผ่าน";
    case 201:          return "หา Wi-Fi ชื่อนี้ไม่เจอ — ตรวจชื่อ (ตัวพิมพ์เล็ก/ใหญ่) หรือเป็น 5 GHz";
    case 200:          return "สัญญาณอ่อน/หาย — ขยับบอร์ดใกล้เราเตอร์";
    case 0:            return "หมดเวลา (ไม่ทราบสาเหตุ)";
    default:           return "เชื่อมต่อไม่สำเร็จ";
  }
}

const char* quality(int rssi) {
  if (rssi >= -55) return "ดีมาก";
  if (rssi >= -67) return "ดี";
  if (rssi >= -75) return "พอใช้";
  if (rssi >= -85) return "อ่อน";
  return "แย่มาก";
}

// อ่าน 1 บรรทัดจาก Serial Monitor: จบเมื่อกด Enter หรือหยุดพิมพ์ 0.5 วินาที
// (ใช้ได้ทุกการตั้งค่าท้ายบรรทัด รวมถึง "No line ending")
String readLine() {
  String s;
  uint32_t lastChar = 0;
  while (true) {
    if (Serial.available()) {
      char c = Serial.read();
      lastChar = millis();
      if (c == '\r') continue;
      if (c == '\n') { if (s.length()) break; else continue; }
      s += c;
    } else {
      if (s.length() && millis() - lastChar > 500) break;
      delay(10);
    }
  }
  return s;
}

// ------------------------------------------------------------------
//  1) ล้างทั้งหมด
// ------------------------------------------------------------------
bool eraseAll() {
  Serial.println("[1/3] ล้างค่า Wi-Fi ที่บอร์ดจำไว้...");
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true, true);                 // ตัดการเชื่อมต่อ + ลบชื่อ/รหัส Wi-Fi ที่บันทึกไว้
  delay(300);
  WiFi.mode(WIFI_OFF);
  delay(300);

  Serial.println("[2/3] ล้างพื้นที่ NVS ทั้งหมด (ค่าตั้งวาล์ว, คาลิเบรต, Wi-Fi)...");
  esp_err_t e1 = nvs_flash_erase();             // ปิดการใช้งาน NVS ให้เองก่อนลบ
  esp_err_t e2 = nvs_flash_init();
  if (e1 != ESP_OK || e2 != ESP_OK) {
    Serial.printf("!! ล้าง NVS ไม่สำเร็จ (erase=%d, init=%d)\n", (int)e1, (int)e2);
    return false;
  }

  Serial.println("[3/3] ตรวจสอบ...");
  Preferences p;
  bool stillThere = p.begin("turbidity", true);  // เปิดแบบอ่านอย่างเดียว: ต้องเปิดไม่ได้ (ถูกลบแล้ว)
  if (stillThere) p.end();
  Serial.println(stillThere ? "!! ยังพบค่าตั้งเก่า" : "ล้างเรียบร้อย — ไม่มีค่าตั้งเก่าเหลืออยู่");
  Serial.println("(ข้อความ nvs_open failed: NOT_FOUND ด้านบน ถ้ามี = ปกติ แปลว่าถูกลบแล้ว)");
  return !stillThere;
}

// ------------------------------------------------------------------
//  2) เลือก Wi-Fi ใหม่
// ------------------------------------------------------------------
String chooseSsid() {
  while (true) {
    Serial.println();
    Serial.println("กำลังสแกน Wi-Fi รอบข้าง...");
    WiFi.mode(WIFI_STA);
    int n = WiFi.scanNetworks();
    if (n > 0) {
      Serial.println(" #  RSSI  ช่อง  ชื่อ Wi-Fi");
      for (int i = 0; i < n && i < 25; i++) {
        Serial.printf("%2d  %4d  %4ld  %s%s\n", i + 1, (int)WiFi.RSSI(i), (long)WiFi.channel(i), WiFi.SSID(i).c_str(),
                      WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "  (ไม่มีรหัส)" : "");
      }
    } else {
      Serial.println("ไม่พบ Wi-Fi (ESP32 ใช้ได้เฉพาะ 2.4 GHz)");
    }
    Serial.println();
    Serial.println("พิมพ์หมายเลข Wi-Fi ที่ต้องการ หรือพิมพ์ชื่อ Wi-Fi เอง (กรณีซ่อนชื่อ) · พิมพ์ 0 เพื่อสแกนใหม่");
    String in = readLine();
    int num = in.toInt();
    bool isNumber = in.length() > 0 && in.length() <= 2 && (num > 0 || in == "0");
    if (isNumber) {
      if (num == 0) { WiFi.scanDelete(); continue; }
      if (num >= 1 && num <= n && num <= 25) { String s = WiFi.SSID(num - 1); WiFi.scanDelete(); return s; }
      Serial.println("หมายเลขไม่ถูกต้อง");
      WiFi.scanDelete();
      continue;
    }
    WiFi.scanDelete();
    return in;                                   // ชื่อที่พิมพ์เอง
  }
}

// ------------------------------------------------------------------
//  3) ทดสอบเชื่อมต่อ
// ------------------------------------------------------------------
bool tryConnect(const String& ssid, const String& pass) {
  Serial.printf("\nกำลังเชื่อมต่อ \"%s\" ", ssid.c_str());
  gLastReason = 0;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(ssid.c_str(), pass.c_str());
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(500);
    Serial.print('.');
  }
  Serial.println();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.printf("เชื่อมต่อไม่สำเร็จ: %s (รหัส %u)\n", reasonText(gLastReason), (unsigned)gLastReason);
    WiFi.disconnect(true, true);                 // ไม่เก็บค่าที่ใช้ไม่ได้ไว้
    return false;
  }
  int rssi = WiFi.RSSI();
  Serial.println("เชื่อมต่อสำเร็จ!");
  Serial.printf("  IP บอร์ด      : %s\n", WiFi.localIP().toString().c_str());
  Serial.printf("  Gateway      : %s\n", WiFi.gatewayIP().toString().c_str());
  Serial.printf("  ความแรงสัญญาณ: %d dBm (%s)\n", rssi, quality(rssi));
  if (rssi < -75) Serial.println("  !! สัญญาณอ่อน — ควรย้ายจุดติดตั้งหรือเพิ่มตัวขยายสัญญาณ");
  return true;
}

// แทน " และ \ ด้วยรูปแบบที่ใส่ในสตริง C ได้
String cEscape(const String& s) {
  String o;
  for (unsigned i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') o += '\\';
    o += c;
  }
  return o;
}

void printSecrets(const String& ssid, const String& pass) {
  String gw = WiFi.gatewayIP().toString();
  String net = gw.substring(0, gw.lastIndexOf('.') + 1);
  Serial.println();
  Serial.println("================ คัดลอก 2 บรรทัดนี้ไปแทนใน turbidity_valve/secrets.h ================");
  Serial.printf("#define WIFI_SSID      \"%s\"\n", cEscape(ssid).c_str());
  Serial.printf("#define WIFI_PASSWORD  \"%s\"\n", cEscape(pass).c_str());
  Serial.println("===========================================================================================");
  Serial.println("และแก้ SERVER_URL ให้เป็น IP ของคอมที่รันเซิร์ฟเวอร์ ซึ่งต้องต่อ Wi-Fi เดียวกันนี้");
  Serial.printf("  IP คอมจะเป็น %sxxx  เช่น  #define SERVER_URL \"http://%s105:3000\"\n", net.c_str(), net.c_str());
  Serial.println("  (Windows: เปิด cmd พิมพ์ ipconfig ดู IPv4 Address)");
  Serial.println();
  Serial.println("ขั้นต่อไป: แก้ secrets.h → เปิด turbidity_valve.ino → Upload");
  Serial.println("บอร์ดจะเริ่มด้วยค่าเริ่มต้นจาก config.h ทั้งหมด (ค่ามาตรฐาน 5.0 NTU ฯลฯ)");
  Serial.println("ค่าบนหน้าเว็บ (เซิร์ฟเวอร์) ไม่ถูกลบ — บอร์ดจะรับค่าจากเว็บมาใช้เมื่อเชื่อมต่อได้");
}

// ------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(800);
  WiFi.onEvent(onWiFiEvent);
  Serial.println();
  Serial.println("=== AquaGuard: ล้างการตั้งค่าบอร์ด + ตั้งค่า Wi-Fi ใหม่ ===");
  Serial.printf("MAC บอร์ด: %s\n", WiFi.macAddress().c_str());
  Serial.println("จะล้าง: ค่าตั้งวาล์ว (NTU, เวลา, คาลิเบรต, โหมด) และ Wi-Fi ที่จำไว้ทั้งหมด");
  Serial.println("พิมพ์ RESET ในช่องด้านบนของ Serial Monitor แล้วกด Enter เพื่อยืนยัน");
  while (true) {
    String in = readLine();
    in.trim();
    if (in == "RESET") break;
    Serial.println("ยังไม่ล้าง — พิมพ์ RESET (ตัวพิมพ์ใหญ่) เพื่อยืนยัน");
  }

  Serial.println();
  if (!eraseAll()) {
    Serial.println("ลองใหม่: กดปุ่ม EN บนบอร์ด หรือใช้ Tools → Erase All Flash Before Sketch Upload → Enabled");
    return;
  }

  Serial.println();
  Serial.println("---------------- ตั้งค่า Wi-Fi ใหม่ ----------------");
  String ssid = NEW_WIFI_SSID, pass = NEW_WIFI_PASSWORD;
  while (true) {
    if (ssid.length() == 0) ssid = chooseSsid();
    if (pass.length() == 0) {
      Serial.printf("พิมพ์รหัสผ่านของ \"%s\" แล้วกด Enter (Wi-Fi ไม่มีรหัส พิมพ์ - )\n", ssid.c_str());
      pass = readLine();
      if (pass == "-") pass = "";
    }
    if (tryConnect(ssid, pass)) break;
    Serial.println("ลองใหม่อีกครั้ง — เลือก Wi-Fi และใส่รหัสผ่านใหม่");
    ssid = ""; pass = "";
  }
  printSecrets(ssid, pass);
  WiFi.disconnect(true, true);                   // ไม่ทิ้งค่า Wi-Fi ไว้ใน NVS — โปรแกรมหลักใช้ค่าจาก secrets.h
  Serial.println();
  Serial.println("เสร็จแล้ว ✔  (กด EN เพื่อทำใหม่)");
}

void loop() { delay(1000); }
