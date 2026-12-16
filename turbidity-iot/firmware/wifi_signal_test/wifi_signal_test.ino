/*
 * =====================================================================
 *  ทดสอบสัญญาณ Wi-Fi ของ ESP32 (ESP32-WROOM-32) — โปรแกรมแยก ใช้ตรวจหน้างาน
 * =====================================================================
 *  สิ่งที่แสดงใน Serial Monitor (115200 baud):
 *   - ทุก 1 วินาที : ความแรงสัญญาณ RSSI (dBm) + แถบระดับ + คุณภาพ, ช่องสัญญาณ,
 *                    ค่าต่ำสุด/สูงสุด/เฉลี่ย, จำนวนครั้งที่หลุด
 *   - ทุก 10 วินาที: ทดสอบเชื่อมต่อจริง — อินเทอร์เน็ต และเซิร์ฟเวอร์ AquaGuard
 *                    (/api/health) พร้อมเวลาตอบสนอง (ms)
 *   - ทุก 60 วินาที: สรุปผล (เปอร์เซ็นต์เวลาที่สัญญาณดี, ทดสอบสำเร็จกี่ครั้ง)
 *   - เมื่อหลุด     : บอกสาเหตุ (เช่น รหัสผิด, หา Wi-Fi ไม่เจอ, สัญญาณหาย)
 *
 *  คำสั่ง (พิมพ์ในช่องบน Serial Monitor แล้วกด Enter):
 *    i = ข้อมูลการเชื่อมต่อ   s = สแกน Wi-Fi รอบข้าง   t = ทดสอบเชื่อมต่อทันที
 *    r = เชื่อมต่อใหม่         c = ล้างสถิติ            p = หยุด/เล่น การแสดงทุกวินาที
 *    h = วิธีใช้
 *
 *  ค่า Wi-Fi: ถ้ามีไฟล์ secrets.h ในโฟลเดอร์นี้ (คัดลอกมาจาก turbidity_valve/)
 *  จะใช้ค่าในไฟล์นั้น ไม่ต้องแก้อะไร — ถ้าไม่มี ให้แก้ค่าด้านล่าง
 *
 *  หมายเหตุ: อัปโหลดโปรแกรมนี้จะแทนที่โปรแกรมควบคุมวาล์วในบอร์ด
 *            ทดสอบเสร็จแล้วต้องอัปโหลด turbidity_valve.ino กลับเข้าไปใหม่
 * =====================================================================
 */
#include <WiFi.h>
#include <HTTPClient.h>

#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID     "YOUR_WIFI_NAME"       // ชื่อ Wi-Fi (2.4 GHz เท่านั้น)
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#endif
#ifndef SERVER_URL
#define SERVER_URL    ""                     // เช่น "http://192.168.1.105:3000" (เว้นว่าง = ไม่ทดสอบ)
#endif
// "auto" (ค้นหาเซิร์ฟเวอร์เอง) ใช้ได้เฉพาะโปรแกรมหลัก — ที่นี่ข้ามการทดสอบเซิร์ฟเวอร์
static bool serverTestable() { return strlen(SERVER_URL) && strcasecmp(SERVER_URL, "auto") != 0; }

// URL ทดสอบอินเทอร์เน็ต (ตอบกลับ HTTP 204 เสมอ ถ้าออกเน็ตได้)
#define INTERNET_TEST_URL "http://connectivitycheck.gstatic.com/generate_204"

const uint32_t PRINT_EVERY_MS   = 1000;
const uint32_t TEST_EVERY_MS    = 10000;
const uint32_t SUMMARY_EVERY_MS = 60000;

// ------------------------------------------------------------------
//  สถิติ
// ------------------------------------------------------------------
struct Stats {
  int32_t  minRssi = 0, maxRssi = -127;
  int64_t  sumRssi = 0;
  uint32_t samples = 0;
  uint32_t good = 0, fair = 0, weak = 0;           // ดี (≥ -67), พอใช้ (-68..-75), อ่อน (< -75)
  uint32_t disconnects = 0;
  uint32_t netOk = 0, netFail = 0, srvOk = 0, srvFail = 0;
  uint32_t netMsSum = 0, srvMsSum = 0;
  uint32_t startedAt = 0;
  void reset() { *this = Stats(); startedAt = millis(); }
} st;

volatile bool    gDisconnected = false;
volatile uint8_t gLastReason   = 0;
volatile bool    gGotIp        = false;
uint32_t gConnectedAt = 0;
bool     gPaused = false;

// ------------------------------------------------------------------
//  ข้อความช่วยอ่าน
// ------------------------------------------------------------------
const char* quality(int rssi) {
  if (rssi >= -55) return "ดีมาก";
  if (rssi >= -67) return "ดี";
  if (rssi >= -75) return "พอใช้";
  if (rssi >= -85) return "อ่อน";
  return "แย่มาก";
}

// แถบ 10 ช่อง: -100 dBm = ว่าง, -40 dBm = เต็ม
void bar(int rssi, char* out) {
  int n = (rssi + 100) / 6;
  if (n < 0) n = 0;
  if (n > 10) n = 10;
  for (int i = 0; i < 10; i++) out[i] = i < n ? '#' : '-';
  out[10] = 0;
}

const char* reasonText(uint8_t r) {
  switch (r) {
    case 2:   return "หมดเวลายืนยันตัวตน (AUTH_EXPIRE)";
    case 3:   return "เราเตอร์ตัดการเชื่อมต่อ (AUTH_LEAVE)";
    case 4:   return "หมดเวลาเชื่อมต่อ (ASSOC_EXPIRE)";
    case 8:   return "บอร์ดสั่งตัดการเชื่อมต่อเอง (ASSOC_LEAVE)";
    case 15:  return "รหัสผ่านไม่ถูกต้อง (4WAY_HANDSHAKE_TIMEOUT)";
    case 23:  return "ยืนยันตัวตนไม่ผ่าน (802_1X_AUTH_FAILED)";
    case 200: return "สัญญาณหาย/ไกลเกินไป (BEACON_TIMEOUT)";
    case 201: return "หา Wi-Fi ชื่อนี้ไม่เจอ — ตรวจชื่อ หรือเป็น 5 GHz (NO_AP_FOUND)";
    case 202: return "ยืนยันตัวตนไม่ผ่าน — ตรวจรหัสผ่าน (AUTH_FAIL)";
    case 203: return "เชื่อมต่อไม่สำเร็จ (ASSOC_FAIL)";
    case 204: return "รหัสผ่านไม่ถูกต้อง (HANDSHAKE_TIMEOUT)";
    case 205: return "เชื่อมต่อไม่สำเร็จ (CONNECTION_FAIL)";
    default:  return "อื่น ๆ";
  }
}

String clock(uint32_t ms) {
  uint32_t s = ms / 1000;
  char b[16];
  snprintf(b, sizeof(b), "%02lu:%02lu:%02lu", (unsigned long)(s / 3600), (unsigned long)(s / 60 % 60), (unsigned long)(s % 60));
  return String(b);
}

// ------------------------------------------------------------------
//  เหตุการณ์ Wi-Fi (เรียกจาก task ของระบบ — ตั้งค่าตัวแปรอย่างเดียว)
// ------------------------------------------------------------------
void onWiFiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    gLastReason = info.wifi_sta_disconnected.reason;
    gDisconnected = true;
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    gGotIp = true;
  }
}

// ------------------------------------------------------------------
//  แสดงข้อมูล
// ------------------------------------------------------------------
void printInfo() {
  Serial.println();
  Serial.println("------------- ข้อมูลการเชื่อมต่อ -------------");
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("ยังไม่ได้เชื่อมต่อ Wi-Fi");
  } else {
    Serial.printf("Wi-Fi (SSID)   : %s\n", WiFi.SSID().c_str());
    Serial.printf("เราเตอร์ (BSSID) : %s  ช่อง %ld\n", WiFi.BSSIDstr().c_str(), (long)WiFi.channel());
    Serial.printf("ความแรงสัญญาณ  : %d dBm (%s)\n", (int)WiFi.RSSI(), quality(WiFi.RSSI()));
    Serial.printf("IP บอร์ด        : %s\n", WiFi.localIP().toString().c_str());
    Serial.printf("Gateway        : %s\n", WiFi.gatewayIP().toString().c_str());
    Serial.printf("Subnet / DNS   : %s / %s\n", WiFi.subnetMask().toString().c_str(), WiFi.dnsIP().toString().c_str());
    Serial.printf("เชื่อมต่อมาแล้ว   : %s\n", clock(millis() - gConnectedAt).c_str());
  }
  Serial.printf("MAC บอร์ด       : %s\n", WiFi.macAddress().c_str());
  Serial.printf("เซิร์ฟเวอร์       : %s\n", serverTestable() ? SERVER_URL : "(ไม่ได้ตั้ง IP / auto — ข้ามการทดสอบ)");
  Serial.println("----------------------------------------------");
}

void printHelp() {
  Serial.println();
  Serial.println("คำสั่ง: i=ข้อมูล  s=สแกน Wi-Fi  t=ทดสอบเชื่อมต่อ  r=เชื่อมต่อใหม่  c=ล้างสถิติ  p=หยุด/เล่น  h=วิธีใช้");
  Serial.println("เกณฑ์: ≥ -55 ดีมาก | -56..-67 ดี | -68..-75 พอใช้ | -76..-85 อ่อน (หลุดบ่อย) | < -85 แย่มาก");
}

void scanNearby() {
  Serial.println();
  Serial.println("กำลังสแกน Wi-Fi รอบข้าง (ประมาณ 3 วินาที)...");
  int n = WiFi.scanNetworks();
  if (n <= 0) { Serial.println("ไม่พบ Wi-Fi"); WiFi.scanDelete(); return; }
  int myCh = WiFi.status() == WL_CONNECTED ? (int)WiFi.channel() : -1;
  Serial.printf("พบ %d เครือข่าย (เรียงตามลำดับที่สแกนได้)\n", n);
  Serial.println(" #  RSSI  ช่อง  รหัส  ชื่อ Wi-Fi");
  int sameCh = 0;
  for (int i = 0; i < n && i < 30; i++) {
    bool mine = WiFi.SSID(i) == WIFI_SSID;
    if (WiFi.channel(i) == myCh && !mine) sameCh++;
    Serial.printf("%2d  %4d  %4ld  %4s  %s%s\n", i + 1, (int)WiFi.RSSI(i), (long)WiFi.channel(i),
                  WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "ไม่มี" : "มี",
                  WiFi.SSID(i).c_str(), mine ? "   <-- Wi-Fi ที่ใช้" : "");
  }
  if (myCh > 0) {
    Serial.printf("Wi-Fi อื่นที่ใช้ช่อง %d เดียวกัน: %d เครือข่าย%s\n", myCh, sameCh,
                  sameCh >= 4 ? " — ช่องแน่น ลองเปลี่ยนช่องที่เราเตอร์ (1, 6 หรือ 11)" : "");
  }
  WiFi.scanDelete();
}

// ทดสอบ HTTP GET จริง คืนเวลาที่ใช้ (ms) หรือ -1 ถ้าไม่สำเร็จ
long httpTest(const String& url, int expectCode, int& code) {
  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(3000);
  uint32_t t0 = millis();
  if (!http.begin(url)) { code = -100; return -1; }
  code = http.GET();
  long ms = (long)(millis() - t0);
  http.end();
  return code == expectCode ? ms : -1;
}

void runTests() {
  if (WiFi.status() != WL_CONNECTED) { Serial.println("[test] ข้าม — ยังไม่ได้เชื่อมต่อ Wi-Fi"); return; }
  int code;
  long ms = httpTest(INTERNET_TEST_URL, 204, code);
  if (ms >= 0) { st.netOk++; st.netMsSum += ms; Serial.printf("[test] อินเทอร์เน็ต : ผ่าน %ld ms", ms); }
  else { st.netFail++; Serial.printf("[test] อินเทอร์เน็ต : ไม่ผ่าน (%s)", code < 0 ? HTTPClient::errorToString(code).c_str() : String("HTTP " + String(code)).c_str()); }

  if (serverTestable()) {
    ms = httpTest(String(SERVER_URL) + "/api/health", 200, code);
    if (ms >= 0) { st.srvOk++; st.srvMsSum += ms; Serial.printf(" | เซิร์ฟเวอร์ AquaGuard : ผ่าน %ld ms\n", ms); }
    else {
      st.srvFail++;
      Serial.printf(" | เซิร์ฟเวอร์ AquaGuard : ไม่ผ่าน (%s)\n", code < 0 ? HTTPClient::errorToString(code).c_str() : String("HTTP " + String(code)).c_str());
      Serial.println("       -> ตรวจ SERVER_URL (IP คอม), เปิดเซิร์ฟเวอร์ (npm start) แล้วหรือยัง, Firewall พอร์ต 3000, คอมกับบอร์ดอยู่ Wi-Fi วงเดียวกัน");
    }
  } else {
    Serial.println(" | เซิร์ฟเวอร์ : ข้าม (SERVER_URL ว่าง/auto — ดูผลใน turbidity_valve: [discover] พบเซิร์ฟเวอร์)");
  }
}

void printSummary() {
  uint32_t total = st.good + st.fair + st.weak;
  Serial.println();
  Serial.printf("================ สรุป %s ================\n", clock(millis() - st.startedAt).c_str());
  if (st.samples) {
    Serial.printf("RSSI ต่ำสุด %ld / สูงสุด %ld / เฉลี่ย %.1f dBm (%lu ค่า)\n", (long)st.minRssi, (long)st.maxRssi,
                  (double)st.sumRssi / st.samples, (unsigned long)st.samples);
    Serial.printf("เวลาที่สัญญาณ ดี %.0f%%  พอใช้ %.0f%%  อ่อน %.0f%%\n",
                  100.0 * st.good / total, 100.0 * st.fair / total, 100.0 * st.weak / total);
  }
  Serial.printf("หลุดการเชื่อมต่อ %lu ครั้ง\n", (unsigned long)st.disconnects);
  Serial.printf("อินเทอร์เน็ต ผ่าน %lu / ไม่ผ่าน %lu", (unsigned long)st.netOk, (unsigned long)st.netFail);
  if (st.netOk) Serial.printf(" (เฉลี่ย %lu ms)", (unsigned long)(st.netMsSum / st.netOk));
  Serial.printf("\nเซิร์ฟเวอร์ ผ่าน %lu / ไม่ผ่าน %lu", (unsigned long)st.srvOk, (unsigned long)st.srvFail);
  if (st.srvOk) Serial.printf(" (เฉลี่ย %lu ms)", (unsigned long)(st.srvMsSum / st.srvOk));
  Serial.println();
  // คำแนะนำ
  if (st.samples) {
    double avg = (double)st.sumRssi / st.samples;
    if (avg < -75 || st.disconnects > 0)
      Serial.println("คำแนะนำ: สัญญาณอ่อน/หลุด — ย้ายบอร์ดใกล้เราเตอร์, เลี่ยงกล่องโลหะ, หันเสาอากาศบนบอร์ดออกด้านนอก หรือเพิ่มตัวขยายสัญญาณ");
    else if (avg < -67)
      Serial.println("คำแนะนำ: ใช้งานได้ แต่ถ้าติดตั้งในตู้โลหะ/ผนังหนา สัญญาณอาจลดลงอีก ควรเผื่อไว้");
    else
      Serial.println("คำแนะนำ: สัญญาณเพียงพอสำหรับใช้งานจริง");
  }
  Serial.println("==============================================");
}

// ------------------------------------------------------------------
void connectWiFi() {
  Serial.printf("[wifi] กำลังเชื่อมต่อ \"%s\" ...\n", WIFI_SSID);
  WiFi.disconnect(true);
  delay(200);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);                 // ปิดโหมดประหยัดไฟ ให้ค่า RSSI/latency นิ่ง
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(500);
    Serial.print('.');
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    gConnectedAt = millis();
    Serial.printf("[wifi] เชื่อมต่อแล้ว ใช้เวลา %.1f วินาที, IP %s, RSSI %d dBm\n",
                  (millis() - t0) / 1000.0, WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
  } else {
    Serial.printf("[wifi] เชื่อมต่อไม่สำเร็จใน 20 วินาที — สาเหตุล่าสุด: %s\n", gLastReason ? reasonText(gLastReason) : "ไม่ทราบ");
    Serial.println("       ระบบจะพยายามต่อใหม่เองต่อไป (พิมพ์ s เพื่อสแกนดูว่าเห็น Wi-Fi นี้หรือไม่)");
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println();
  Serial.println("=== ESP32 Wi-Fi Signal Test ===");
  if (strcmp(WIFI_SSID, "YOUR_WIFI_NAME") == 0)
    Serial.println("!! ยังไม่ได้ตั้งชื่อ Wi-Fi — แก้ WIFI_SSID / WIFI_PASSWORD หรือคัดลอก secrets.h มาไว้ในโฟลเดอร์นี้");
  WiFi.onEvent(onWiFiEvent);
  st.reset();
  connectWiFi();
  printInfo();
  printHelp();
  runTests();
}

void loop() {
  static uint32_t lastPrint = 0, lastTest = 0, lastSummary = 0;
  uint32_t now = millis();

  // เหตุการณ์หลุด/ต่อกลับ
  if (gDisconnected) {
    gDisconnected = false;
    if (gConnectedAt) {                    // นับเฉพาะหลุดหลังจากเคยต่อได้
      st.disconnects++;
      Serial.printf("\n[%s] !!! Wi-Fi หลุด — สาเหตุ: %s (รหัส %u) — กำลังต่อใหม่อัตโนมัติ\n",
                    clock(now).c_str(), reasonText(gLastReason), (unsigned)gLastReason);
      gConnectedAt = 0;
    }
  }
  if (gGotIp) {
    gGotIp = false;
    if (!gConnectedAt) {
      gConnectedAt = now;
      Serial.printf("[%s] เชื่อมต่อกลับแล้ว IP %s\n", clock(now).c_str(), WiFi.localIP().toString().c_str());
    }
  }

  // คำสั่งจาก Serial Monitor
  while (Serial.available()) {
    char c = Serial.read();
    switch (c) {
      case 'i': case 'I': printInfo(); break;
      case 's': case 'S': scanNearby(); break;
      case 't': case 'T': runTests(); break;
      case 'r': case 'R': gConnectedAt = 0; connectWiFi(); break;
      case 'c': case 'C': st.reset(); Serial.println("ล้างสถิติแล้ว"); break;
      case 'p': case 'P': gPaused = !gPaused; Serial.println(gPaused ? "หยุดแสดงทุกวินาที (พิมพ์ p เพื่อเล่นต่อ)" : "แสดงต่อ"); break;
      case 'h': case 'H': case '?': printHelp(); break;
      default: break;                       // ข้าม Enter / ตัวอื่น
    }
  }

  // ทุก 1 วินาที: ความแรงสัญญาณ
  if (now - lastPrint >= PRINT_EVERY_MS) {
    lastPrint = now;
    if (WiFi.status() == WL_CONNECTED) {
      int r = WiFi.RSSI();
      if (r < 0) {                          // 0 = อ่านไม่ได้ชั่วขณะ
        st.samples++; st.sumRssi += r;
        if (r < st.minRssi || st.samples == 1) st.minRssi = r;
        if (r > st.maxRssi) st.maxRssi = r;
        if (r >= -67) st.good++; else if (r >= -75) st.fair++; else st.weak++;
      }
      if (!gPaused) {
        char b[11]; bar(r, b);
        Serial.printf("[%s] RSSI %4d dBm [%s] %s | ช่อง %2ld | ต่ำสุด %ld สูงสุด %ld เฉลี่ย %.1f | หลุด %lu\n",
                      clock(now).c_str(), r, b, quality(r), (long)WiFi.channel(),
                      (long)st.minRssi, (long)st.maxRssi, st.samples ? (double)st.sumRssi / st.samples : 0.0,
                      (unsigned long)st.disconnects);
      }
    } else if (!gPaused) {
      Serial.printf("[%s] ยังไม่ได้เชื่อมต่อ Wi-Fi (สถานะ %d) — กำลังลองใหม่...\n", clock(now).c_str(), (int)WiFi.status());
    }
  }

  // ทุก 10 วินาที: ทดสอบเชื่อมต่อจริง
  if (now - lastTest >= TEST_EVERY_MS) { lastTest = now; runTests(); }

  // ทุก 60 วินาที: สรุป
  if (now - lastSummary >= SUMMARY_EVERY_MS) { lastSummary = now; printSummary(); }

  delay(20);
}
