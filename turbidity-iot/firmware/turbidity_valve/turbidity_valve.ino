/*
 * =====================================================================
 *  ระบบควบคุมวาล์วโซลินอยด์ตามค่าความขุ่นของน้ำ (AquaGuard)
 *  บอร์ด  : ESP32-WROOM-32 → Arduino IDE เลือก "ESP32 Dev Module"
 *  Core   : esp32 by Espressif Systems v2.0.x หรือ v3.x
 *  ไลบรารี: ArduinoJson v7.x (Library Manager → "ArduinoJson" by Benoit Blanchon)
 * =====================================================================
 *  การทำงาน
 *   1) อ่านค่าเซ็นเซอร์ความขุ่นทุก 0.5 วินาที แปลงเป็น NTU
 *   2) NTU ≤ ค่ามาตรฐาน (น้ำใส)  ต่อเนื่อง 10 วินาที → เปิดวาล์วโซลินอยด์
 *   3) NTU > ค่ามาตรฐาน (น้ำขุ่น) ต่อเนื่อง 10 วินาที → ปิดวาล์วโซลินอยด์
 *   4) เปิดนานสุด 30 วินาที → ปิดและล็อก จนน้ำขุ่นครบเวลาปิดจึงเปิดรอบใหม่ได้
 *   - ตัดสินใจเปิด/ปิดวาล์วในบอร์ดทั้งหมด (controller.h): Wi-Fi/เซิร์ฟเวอร์ล่มก็ยังทำงาน
 *   - ส่งข้อมูล + เหตุการณ์ขึ้นเซิร์ฟเวอร์บน core 0 แยกจากลูปควบคุม (core 1)
 *   - เหตุการณ์ที่ส่งไม่สำเร็จเก็บในคิว แล้วส่งซ้ำเมื่อกลับมาออนไลน์
 *   - SERVER_URL "auto": ค้นหาคอมที่รันเซิร์ฟเวอร์ในวง Wi-Fi เดียวกันเอง (discovery.h)
 *     ไม่ต้องใส่ IP · ถ้า IP คอมเปลี่ยน บอร์ดจะค้นหาใหม่ให้อัตโนมัติ
 *   - ความปลอดภัย: เซ็นเซอร์หลุด → ปิดวาล์ว, เปิดนานเกิน max_open → ปิดวาล์ว,
 *     บูตใหม่ → วาล์วปิด + โหมดอัตโนมัติเสมอ
 * =====================================================================
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WiFiUdp.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "config.h"
#include "controller.h"
#include "discovery.h"

#if ARDUINOJSON_VERSION_MAJOR < 7
#error "ต้องใช้ไลบรารี ArduinoJson เวอร์ชัน 7.x — อัปเดตใน Library Manager"
#endif

#ifndef ESP_ARDUINO_VERSION_MAJOR
#define ESP_ARDUINO_VERSION_MAJOR 1
#endif

#define FW_VERSION "1.3.0"

// ------------------------------------------------------------------
//  สถานะที่ใช้ร่วมกันระหว่าง 2 core (ป้องกันด้วย spinlock)
// ------------------------------------------------------------------
static portMUX_TYPE gLock = portMUX_INITIALIZER_UNLOCKED;

struct Snapshot {
  float    ntu;
  float    voltage;          // แรงดันที่ขาเซ็นเซอร์ (หลังชดเชยวงจรแบ่งแรงดัน)
  bool     valveOpen;
  bool     sensorFault;
  bool     maxOpenLock;      // ถูกตัดเพราะเปิดนานเกินกำหนด
  uint32_t aboveForS;        // ขุ่นต่อเนื่องมาแล้วกี่วินาที
  uint32_t normalForS;       // ปกติต่อเนื่องมาแล้วกี่วินาที
};

struct Event {
  uint32_t seq;
  uint32_t atMs;             // millis() ตอนเกิดเหตุ → ส่ง ms_ago ให้เซิร์ฟเวอร์คำนวณเวลาจริง
  char     type[16];         // valve_open | valve_close | sensor_fault | sensor_ok | max_open
  char     reason[12];       // auto | manual | fault | max_open
  float    ntu;
};

static tv::Settings gSet;    // เขียนโดย network task, อ่านโดยลูปควบคุม
static Snapshot     gSnap = {};

#define EVENT_QUEUE_LEN 32
static Event    gEvents[EVENT_QUEUE_LEN];
static uint8_t  gEventCount = 0;
static uint32_t gEventSeq   = 0;
static uint32_t gBootId     = 0;

static Preferences prefs;

// URL เซิร์ฟเวอร์ที่ใช้อยู่ (ใช้เฉพาะใน network task) — ว่าง = ยังไม่รู้ ต้องค้นหา
static String  gServerUrl;
static uint8_t gConnFails = 0;
static const bool kAutoServer = aqd::isAuto(SERVER_URL);

// ------------------------------------------------------------------
//  คิวเหตุการณ์
// ------------------------------------------------------------------
void pushEvent(void*, const char* type, const char* reason, float ntu) {
  uint32_t seq;
  portENTER_CRITICAL(&gLock);
  if (gEventCount == EVENT_QUEUE_LEN) {            // คิวเต็ม: ทิ้งเหตุการณ์เก่าสุด
    memmove(&gEvents[0], &gEvents[1], sizeof(Event) * (EVENT_QUEUE_LEN - 1));
    gEventCount--;
  }
  Event& e = gEvents[gEventCount++];
  seq = e.seq = ++gEventSeq;
  e.atMs = millis();
  strlcpy(e.type, type, sizeof(e.type));
  strlcpy(e.reason, reason, sizeof(e.reason));
  e.ntu = ntu;
  portEXIT_CRITICAL(&gLock);
  Serial.printf("[event] #%u %s (%s) ntu=%.1f\n", (unsigned)seq, type, reason, ntu);
}

void ackEvents(uint32_t ackSeq) {
  portENTER_CRITICAL(&gLock);
  uint8_t keep = 0;
  for (uint8_t i = 0; i < gEventCount; i++) {
    if (gEvents[i].seq > ackSeq) gEvents[keep++] = gEvents[i];
  }
  gEventCount = keep;
  portEXIT_CRITICAL(&gLock);
}

static tv::Controller gCtl(pushEvent, nullptr);

// ------------------------------------------------------------------
//  รีเลย์ + ค่าตั้งในหน่วยความจำถาวร (NVS)
// ------------------------------------------------------------------
void setRelay(bool on) {
  digitalWrite(PIN_RELAY, (on == RELAY_ACTIVE_HIGH) ? HIGH : LOW);
}

// เพิ่มเลขนี้เมื่อเปลี่ยนค่าเริ่มต้นใน config.h → บอร์ดจะล้างค่าตั้งเก่าใน NVS ทิ้งเองตอนบูตครั้งแรก
#define SETTINGS_VERSION 4

void loadSettings() {
  tv::Settings s;
  prefs.begin("turbidity", false);
  if (prefs.getUInt("ver", 0) != SETTINGS_VERSION) {
    prefs.clear();
    prefs.putUInt("ver", SETTINGS_VERSION);
    Serial.println("[config] ล้างค่าตั้งเก่า ใช้ค่าเริ่มต้นจาก config.h");
  }
  s.thresholdNtu = prefs.getFloat("thr", DEFAULT_THRESHOLD_NTU);
  s.openDelayS   = prefs.getUInt ("od",  DEFAULT_OPEN_DELAY_S);
  s.closeDelayS  = prefs.getUInt ("cd",  DEFAULT_CLOSE_DELAY_S);
  s.maxOpenS     = prefs.getUInt ("mo",  DEFAULT_MAX_OPEN_S);
  s.cleanVoltage = prefs.getFloat("cv",  DEFAULT_CLEAN_VOLTAGE);
  prefs.end();
  s.mode = tv::Mode::Auto;                          // บูตใหม่กลับเป็นอัตโนมัติเสมอ
  tv::sanitize(s);
  gSet = s;
}

void saveSettings(const tv::Settings& s) {
  prefs.begin("turbidity", false);
  prefs.putFloat("thr", s.thresholdNtu);
  prefs.putUInt ("od",  s.openDelayS);
  prefs.putUInt ("cd",  s.closeDelayS);
  prefs.putUInt ("mo",  s.maxOpenS);
  prefs.putFloat("cv",  s.cleanVoltage);
  prefs.end();
}

// ------------------------------------------------------------------
//  อ่านเซ็นเซอร์: อ่าน ADC 32 ครั้ง ตัดค่าสุดโต่งบน/ล่างอย่างละ 4 (trimmed mean)
//  ลดสัญญาณรบกวนจากรีเลย์/วาล์ว
// ------------------------------------------------------------------
float readSensorVoltage() {
  const int N = 32;
  uint32_t buf[N];
  for (int i = 0; i < N; i++) {
    buf[i] = analogReadMilliVolts(PIN_TURBIDITY);   // ใช้ค่า calibration จากโรงงานของ ESP32
    delayMicroseconds(200);
  }
  for (int i = 1; i < N; i++) {                     // insertion sort (N เล็ก)
    uint32_t k = buf[i]; int j = i - 1;
    while (j >= 0 && buf[j] > k) { buf[j + 1] = buf[j]; j--; }
    buf[j + 1] = k;
  }
  uint32_t sum = 0;
  for (int i = 4; i < N - 4; i++) sum += buf[i];
  float vAdc = (sum / float(N - 8)) / 1000.0f;
  return vAdc * DIVIDER_RATIO;
}

// ------------------------------------------------------------------
//  ลูปควบคุม (core 1)
// ------------------------------------------------------------------
void controlStep() {
  tv::Settings s;
  portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);

  const uint32_t now = millis();
  const bool wasOpen = gCtl.valveOpen();
  gCtl.step(now, readSensorVoltage(), s);
  if (gCtl.valveOpen() != wasOpen) setRelay(gCtl.valveOpen());

  portENTER_CRITICAL(&gLock);
  gSnap.ntu         = gCtl.ntu();
  gSnap.voltage     = gCtl.voltage();
  gSnap.valveOpen   = gCtl.valveOpen();
  gSnap.sensorFault = gCtl.sensorFault();
  gSnap.maxOpenLock = gCtl.maxOpenLock();
  gSnap.aboveForS   = gCtl.aboveForS(now);
  gSnap.normalForS  = gCtl.normalForS(now);
  portEXIT_CRITICAL(&gLock);

  // LED: ติดค้าง = วาล์วเปิด, กะพริบเร็ว = เซ็นเซอร์เสีย
  digitalWrite(PIN_STATUS_LED, gCtl.sensorFault() ? ((now / 150) % 2 ? HIGH : LOW)
                                                  : (gCtl.valveOpen() ? HIGH : LOW));
}

// ------------------------------------------------------------------
//  งานเครือข่าย (core 0)
// ------------------------------------------------------------------
void ensureWifi() {
  static uint32_t lastTry = 0;
  static bool wasConnected = false;
  if (WiFi.status() == WL_CONNECTED) {
    if (!wasConnected) {
      wasConnected = true;
      Serial.printf("[wifi] connected, IP %s, RSSI %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    }
    return;
  }
  if (wasConnected) { wasConnected = false; Serial.println("[wifi] disconnected"); }
  if (lastTry && millis() - lastTry < 15000) return;
  lastTry = millis();
  Serial.printf("[wifi] connecting to \"%s\"...\n", WIFI_SSID);
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void applyServerConfig(JsonObject cfg) {
  if (cfg.isNull()) return;
  tv::Settings s;
  portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);
  const tv::Settings old = s;

  if (cfg["threshold_ntu"].is<float>())  s.thresholdNtu = cfg["threshold_ntu"].as<float>();
  if (cfg["open_delay_s"].is<float>())   s.openDelayS   = (uint32_t)cfg["open_delay_s"].as<float>();
  if (cfg["close_delay_s"].is<float>())  s.closeDelayS  = (uint32_t)cfg["close_delay_s"].as<float>();
  if (cfg["max_open_s"].is<float>())     s.maxOpenS     = (uint32_t)cfg["max_open_s"].as<float>();
  if (cfg["clean_voltage"].is<float>())  s.cleanVoltage = cfg["clean_voltage"].as<float>();
  tv::parseMode(cfg["mode"].as<const char*>(), s.mode);
  tv::sanitize(s);

  portENTER_CRITICAL(&gLock); gSet = s; portEXIT_CRITICAL(&gLock);

  if (old.mode != s.mode) Serial.printf("[config] mode=%s\n", tv::modeName(s.mode));
  if (old.thresholdNtu != s.thresholdNtu || old.openDelayS != s.openDelayS ||
      old.closeDelayS != s.closeDelayS || old.maxOpenS != s.maxOpenS ||
      old.cleanVoltage != s.cleanVoltage) {
    saveSettings(s);
    Serial.printf("[config] thr=%.1f open=%us close=%us max=%us clean=%.2fV (saved)\n",
                  s.thresholdNtu, (unsigned)s.openDelayS, (unsigned)s.closeDelayS,
                  (unsigned)s.maxOpenS, s.cleanVoltage);
  }
}

// broadcast หาเซิร์ฟเวอร์ในวง Wi-Fi (ดู discovery.h) — สำเร็จแล้วตั้ง gServerUrl
bool discoverServer() {
  uint8_t nonce[16];
  for (int i = 0; i < 16; i += 4) { uint32_t r = esp_random(); memcpy(nonce + i, &r, 4); }
  char nonceHex[33], req[64];
  aqd::buildRequest(nonce, nonceHex, req, sizeof(req));

  WiFiUDP udp;
  if (!udp.begin(DISCOVERY_PORT + 1)) { Serial.println("[discover] เปิด UDP ไม่ได้"); return false; }
  for (int attempt = 0; attempt < 3; attempt++) {
    udp.beginPacket(IPAddress(255, 255, 255, 255), DISCOVERY_PORT);
    udp.write((const uint8_t*)req, strlen(req));
    udp.endPacket();
    const uint32_t t0 = millis();
    while (millis() - t0 < 1000) {
      if (udp.parsePacket() > 0) {
        char buf[160];
        int n = udp.read((uint8_t*)buf, sizeof(buf) - 1);
        buf[n > 0 ? n : 0] = 0;
        const uint16_t port = aqd::parseReply(buf, nonceHex, DEVICE_KEY);
        if (port) {
          char url[48];
          snprintf(url, sizeof(url), "http://%s:%u", udp.remoteIP().toString().c_str(), (unsigned)port);
          gServerUrl = url;
          gConnFails = 0;
          udp.stop();
          Serial.printf("[discover] พบเซิร์ฟเวอร์ %s\n", url);
          return true;
        }
        Serial.println("[discover] ข้ามคำตอบที่ DEVICE_KEY ไม่ตรง");
      }
      vTaskDelay(pdMS_TO_TICKS(20));
    }
  }
  udp.stop();
  return false;
}

void sendTelemetry() {
  static Event evs[EVENT_QUEUE_LEN];                 // static: ไม่กิน stack ของ task
  Snapshot snap; tv::Settings s; uint8_t n;
  portENTER_CRITICAL(&gLock);
  snap = gSnap; s = gSet; n = gEventCount;
  memcpy(evs, gEvents, sizeof(Event) * n);
  portEXIT_CRITICAL(&gLock);

  JsonDocument doc;
  doc["device_id"]     = DEVICE_ID;
  doc["boot_id"]       = gBootId;
  doc["uptime_s"]      = millis() / 1000;
  doc["ntu"]           = roundf(snap.ntu * 10) / 10.0f;
  doc["voltage"]       = roundf(snap.voltage * 1000) / 1000.0f;
  doc["valve"]         = snap.valveOpen ? 1 : 0;
  doc["sensor_fault"]  = snap.sensorFault;
  doc["max_open_lock"] = snap.maxOpenLock;
  doc["above_for_s"]   = snap.aboveForS;
  doc["normal_for_s"]  = snap.normalForS;
  doc["mode"]          = tv::modeName(s.mode);
  doc["threshold_ntu"] = s.thresholdNtu;
  doc["rssi"]          = WiFi.RSSI();
  doc["fw"]            = FW_VERSION;
  JsonArray arr = doc["events"].to<JsonArray>();
  const uint32_t now = millis();
  for (uint8_t i = 0; i < n; i++) {
    JsonObject e = arr.add<JsonObject>();
    e["seq"]    = evs[i].seq;
    e["type"]   = evs[i].type;
    e["reason"] = evs[i].reason;
    e["ntu"]    = roundf(evs[i].ntu * 10) / 10.0f;
    e["ms_ago"] = now - evs[i].atMs;
  }
  String body;
  serializeJson(doc, body);

  const String url = gServerUrl + "/api/device/telemetry";
  const bool https = url.startsWith("https://");
  WiFiClient plain;
  WiFiClientSecure secure;
  if (https) {
#ifdef SERVER_ROOT_CA
    secure.setCACert(SERVER_ROOT_CA);               // ตรวจใบรับรองเซิร์ฟเวอร์
#else
    secure.setInsecure();                           // เข้ารหัสแต่ไม่ตรวจใบรับรอง (ดู config.h)
#endif
  }

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  bool ok = https ? http.begin(secure, url) : http.begin(plain, url);
  if (!ok) { Serial.println("[http] invalid SERVER_URL"); return; }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);

  int code = http.POST(body);
  if (code > 0) gConnFails = 0;
  if (code == 200) {
    JsonDocument res;
    DeserializationError err = deserializeJson(res, http.getString());
    if (!err) {
      applyServerConfig(res["config"].as<JsonObject>());
      if (res["ack_seq"].is<uint32_t>()) ackEvents(res["ack_seq"].as<uint32_t>());
    } else {
      Serial.printf("[http] bad response: %s\n", err.c_str());
    }
  } else if (code == 401) {
    Serial.println("[http] 401 - DEVICE_KEY ไม่ตรงกับไฟล์ .env ของเซิร์ฟเวอร์");
  } else {
    Serial.printf("[http] telemetry failed: %d %s\n", code, http.errorToString(code).c_str());
    // ต่อเซิร์ฟเวอร์ไม่ได้ 3 ครั้งติด (คอมปิด/IP เปลี่ยน) → ค้นหาใหม่
    if (code < 0 && kAutoServer && ++gConnFails >= 3) {
      gConnFails = 0;
      gServerUrl = "";
      Serial.println("[discover] เซิร์ฟเวอร์ไม่ตอบ 3 ครั้ง — ค้นหาใหม่");
    }
  }
  http.end();
}

void networkTask(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);                             // ลดอาการหลุดเมื่อสัญญาณอ่อน
  uint32_t lastSend = 0, lastDiscover = 0;
  if (!kAutoServer) gServerUrl = SERVER_URL;
  for (;;) {
    ensureWifi();
    if (WiFi.status() == WL_CONNECTED && gServerUrl.length() == 0) {
      if (lastDiscover == 0 || millis() - lastDiscover >= 10000) {
        Serial.printf("[discover] ค้นหาเซิร์ฟเวอร์ในวง Wi-Fi (UDP %d)...\n", DISCOVERY_PORT);
        if (!discoverServer()) {
          Serial.println("[discover] ยังไม่พบ — เปิดเซิร์ฟเวอร์บนคอมที่ต่อ Wi-Fi เดียวกันหรือยัง? (ลองใหม่ทุก 10 วิ)");
          lastDiscover = millis();
        } else {
          lastDiscover = 0;
          lastSend = 0;
        }
      }
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }
    bool hasEvents;
    portENTER_CRITICAL(&gLock); hasEvents = gEventCount > 0; portEXIT_CRITICAL(&gLock);
    // ส่งตามรอบ หรือส่งเร็วขึ้นเมื่อมีเหตุการณ์ใหม่ (วาล์วเปิด/ปิด)
    if (WiFi.status() == WL_CONNECTED &&
        (lastSend == 0 || millis() - lastSend >= TELEMETRY_INTERVAL_MS ||
         (hasEvents && millis() - lastSend >= 1000))) {
      lastSend = millis();
      sendTelemetry();
    }
    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

// ------------------------------------------------------------------
void setup() {
  // ตั้งรีเลย์ให้ "ไม่ทำงาน" ให้เร็วที่สุดตอนบูต — กันวาล์วกระตุก
#if ESP_ARDUINO_VERSION_MAJOR < 3
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_HIGH ? LOW : HIGH);
#endif
  pinMode(PIN_RELAY, OUTPUT);
  setRelay(false);
  pinMode(PIN_STATUS_LED, OUTPUT);
  digitalWrite(PIN_STATUS_LED, LOW);

  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== AquaGuard Turbidity Valve Controller v" FW_VERSION " ===");

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TURBIDITY, ADC_11db);  // ช่วงวัด ~0.15–3.1 V

  if (strcmp(WIFI_SSID, "YOUR_WIFI_SSID") == 0)
    Serial.println("!! ยังไม่ได้ตั้ง WIFI_SSID / WIFI_PASSWORD (ไฟล์ secrets.h) — วาล์วยังทำงานอัตโนมัติ แต่ส่งข้อมูลขึ้นเว็บไม่ได้");
  if (strstr(SERVER_URL, "192.168.1.50") != nullptr)
    Serial.println("!! SERVER_URL ยังเป็นค่าตัวอย่าง — แก้เป็น IP ของคอมที่รันเซิร์ฟเวอร์ในไฟล์ secrets.h");
  if (strcmp(DEVICE_KEY, "change-me-device-key") == 0)
    Serial.println("!! DEVICE_KEY ยังเป็นค่าตัวอย่าง — ควรเปลี่ยน (ให้ตรงกับ server/.env)");
  Serial.printf("Wi-Fi: \"%s\"  Server: %s\n", WIFI_SSID,
                kAutoServer ? "auto (ค้นหาคอมที่รันเซิร์ฟเวอร์ในวง Wi-Fi เดียวกันเอง)" : SERVER_URL);

  gBootId = esp_random() & 0x7FFFFFFF;
  loadSettings();
  Serial.printf("threshold=%.1f NTU, open after %us, close after %us, max open %us\n",
                gSet.thresholdNtu, (unsigned)gSet.openDelayS, (unsigned)gSet.closeDelayS,
                (unsigned)gSet.maxOpenS);

  xTaskCreatePinnedToCore(networkTask, "net", 12288, nullptr, 1, nullptr, 0);
}

void loop() {
  static uint32_t last = 0, lastLog = 0;
  if (millis() - last >= SAMPLE_INTERVAL_MS) {
    last = millis();
    controlStep();
  }
  if (millis() - lastLog >= 2000) {
    lastLog = millis();
    Snapshot s;
    portENTER_CRITICAL(&gLock); s = gSnap; portEXIT_CRITICAL(&gLock);
    Serial.printf("V=%.3f NTU=%.1f valve=%s%s above=%us normal=%us\n",
                  s.voltage, s.ntu, s.valveOpen ? "OPEN" : "CLOSED",
                  s.sensorFault ? " [SENSOR FAULT]" : "",
                  (unsigned)s.aboveForS, (unsigned)s.normalForS);
  }
  delay(5);
}
