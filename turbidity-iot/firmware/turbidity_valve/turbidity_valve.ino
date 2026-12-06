/*
 * =====================================================================
 *  ระบบควบคุมวาล์วโบลว์ดาวน์ตามค่าความขุ่นของน้ำ (Turbidity Blowdown)
 *  บอร์ด : ESP32-WROOM-32 (Arduino core ESP32 v2.x / v3.x)
 *  ไลบรารี: ArduinoJson v7  (Library Manager → "ArduinoJson" by Benoit Blanchon)
 * =====================================================================
 *  การทำงาน
 *   1) อ่านค่าเซ็นเซอร์ความขุ่นทุก 0.5 วินาที แปลงเป็น NTU
 *   2) NTU > ค่ามาตรฐาน ต่อเนื่อง 10 วินาที  → เปิดวาล์วโซลินอยด์ (โบลว์น้ำออก)
 *   3) NTU ≤ ค่ามาตรฐาน ต่อเนื่อง 30 วินาที → ปิดวาล์วโซลินอยด์
 *   - การควบคุมทำในบอร์ดทั้งหมด: Wi-Fi/เซิร์ฟเวอร์ล่มก็ยังทำงานต่อได้
 *   - ส่งข้อมูล + เหตุการณ์ขึ้นเซิร์ฟเวอร์ (core 0) แยกจากลูปควบคุม (core 1)
 *   - เหตุการณ์ที่ส่งไม่สำเร็จถูกเก็บในคิว แล้วส่งซ้ำเมื่อออนไลน์
 *   - ความปลอดภัย: เซ็นเซอร์หลุด → ปิดวาล์ว, วาล์วเปิดนานเกิน max_open → ปิดวาล์ว
 * =====================================================================
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "config.h"

// ------------------------------------------------------------------
//  สถานะที่ใช้ร่วมกันระหว่าง 2 core (ป้องกันด้วย spinlock)
// ------------------------------------------------------------------
static portMUX_TYPE gLock = portMUX_INITIALIZER_UNLOCKED;

struct Settings {
  float    thresholdNtu;
  uint32_t openDelayS;
  uint32_t closeDelayS;
  uint32_t maxOpenS;
  float    cleanVoltage;
  char     mode[8];          // "auto" | "open" | "close"
};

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
  char     reason[16];       // auto | manual | fault | max_open
  float    ntu;
};

static Settings gSet;
static Snapshot gSnap;

#define EVENT_QUEUE_LEN 32
static Event    gEvents[EVENT_QUEUE_LEN];
static uint8_t  gEventCount = 0;
static uint32_t gEventSeq   = 0;
static uint32_t gBootId     = 0;

static Preferences prefs;

// ------------------------------------------------------------------
//  Utilities
// ------------------------------------------------------------------
void pushEvent(const char* type, const char* reason, float ntu) {
  portENTER_CRITICAL(&gLock);
  if (gEventCount == EVENT_QUEUE_LEN) {            // คิวเต็ม: ทิ้งเหตุการณ์เก่าสุด
    memmove(&gEvents[0], &gEvents[1], sizeof(Event) * (EVENT_QUEUE_LEN - 1));
    gEventCount--;
  }
  Event& e = gEvents[gEventCount++];
  e.seq  = ++gEventSeq;
  e.atMs = millis();
  strlcpy(e.type, type, sizeof(e.type));
  strlcpy(e.reason, reason, sizeof(e.reason));
  e.ntu = ntu;
  portEXIT_CRITICAL(&gLock);
  Serial.printf("[event] #%u %s (%s) ntu=%.1f\n", e.seq, type, reason, ntu);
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

void setRelay(bool on) {
  digitalWrite(PIN_RELAY, (on == RELAY_ACTIVE_HIGH) ? HIGH : LOW);
}

void loadSettings() {
  prefs.begin("turbidity", true);
  gSet.thresholdNtu = prefs.getFloat("thr",   DEFAULT_THRESHOLD_NTU);
  gSet.openDelayS   = prefs.getUInt ("od",    DEFAULT_OPEN_DELAY_S);
  gSet.closeDelayS  = prefs.getUInt ("cd",    DEFAULT_CLOSE_DELAY_S);
  gSet.maxOpenS     = prefs.getUInt ("mo",    DEFAULT_MAX_OPEN_S);
  gSet.cleanVoltage = prefs.getFloat("cv",    DEFAULT_CLEAN_VOLTAGE);
  prefs.end();
  strlcpy(gSet.mode, "auto", sizeof(gSet.mode));   // บูตใหม่กลับเป็นอัตโนมัติเสมอ
}

void saveSettings(const Settings& s) {
  prefs.begin("turbidity", false);
  prefs.putFloat("thr", s.thresholdNtu);
  prefs.putUInt ("od",  s.openDelayS);
  prefs.putUInt ("cd",  s.closeDelayS);
  prefs.putUInt ("mo",  s.maxOpenS);
  prefs.putFloat("cv",  s.cleanVoltage);
  prefs.end();
}

// ------------------------------------------------------------------
//  เซ็นเซอร์ความขุ่น
// ------------------------------------------------------------------
// อ่าน ADC 32 ครั้งแล้วตัดค่าสุดโต่งออก (trimmed mean) — ลดสัญญาณรบกวนจากรีเลย์/วาล์ว
float readSensorVoltage() {
  const int N = 32;
  uint32_t buf[N];
  for (int i = 0; i < N; i++) {
    buf[i] = analogReadMilliVolts(PIN_TURBIDITY);   // ใช้ค่า calibration จากโรงงานของ ESP32
    delayMicroseconds(200);
  }
  // insertion sort (N เล็ก)
  for (int i = 1; i < N; i++) {
    uint32_t k = buf[i]; int j = i - 1;
    while (j >= 0 && buf[j] > k) { buf[j + 1] = buf[j]; j--; }
    buf[j + 1] = k;
  }
  uint32_t sum = 0;
  for (int i = 4; i < N - 4; i++) sum += buf[i];
  float vAdc = (sum / float(N - 8)) / 1000.0f;
  return vAdc * DIVIDER_RATIO;
}

// สมการของเซ็นเซอร์ความขุ่นแบบ analog (DFRobot SEN0189 และรุ่นเทียบเท่า)
//   NTU = -1120.4·V² + 5742.3·V − 4352.9   (ใช้ได้ในช่วง 2.5–4.2 V)
// ชดเชยค่าด้วยแรงดันน้ำสะอาด (cleanVoltage) เพื่อให้น้ำสะอาด ≈ 0 NTU
float voltageToNtu(float v, float cleanV) {
  if (cleanV > 1.0f) v = v * (4.2f / cleanV);
  if (v >= 4.2f) return 0.0f;
  if (v <= 2.5f) return 3000.0f;
  float ntu = -1120.4f * v * v + 5742.3f * v - 4352.9f;
  return constrain(ntu, 0.0f, 3000.0f);
}

// ------------------------------------------------------------------
//  ลูปควบคุม (core 1)
// ------------------------------------------------------------------
static float    ntuWindow[5];
static uint8_t  ntuIdx = 0, ntuFilled = 0;
static uint32_t aboveSince = 0, normalSince = 0, openedAt = 0;
static bool     valveOpen = false, sensorFault = false, maxOpenLock = false;
static char     lastMode[8] = "auto";

float medianOf5(float* a, uint8_t n) {
  float t[5]; memcpy(t, a, sizeof(float) * n);
  for (uint8_t i = 1; i < n; i++) { float k = t[i]; int j = i - 1; while (j >= 0 && t[j] > k) { t[j + 1] = t[j]; j--; } t[j + 1] = k; }
  return t[n / 2];
}

void openValve(const char* reason, float ntu) {
  if (valveOpen) return;
  valveOpen = true; openedAt = millis();
  setRelay(true);
  pushEvent("valve_open", reason, ntu);
}

void closeValve(const char* reason, float ntu) {
  if (!valveOpen) return;
  valveOpen = false;
  setRelay(false);
  pushEvent("valve_close", reason, ntu);
}

void controlStep() {
  Settings s;
  portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);

  const uint32_t now = millis();
  float v = readSensorVoltage();

  // --- ตรวจเซ็นเซอร์หลุด/เสีย (แรงดันต่ำผิดปกติ) ---
  bool fault = (v < 0.30f);
  if (fault != sensorFault) {
    sensorFault = fault;
    pushEvent(fault ? "sensor_fault" : "sensor_ok", "fault", 0);
    aboveSince = normalSince = 0;
    ntuFilled = 0;
  }

  float rawNtu = voltageToNtu(v, s.cleanVoltage);
  ntuWindow[ntuIdx] = rawNtu; ntuIdx = (ntuIdx + 1) % 5; if (ntuFilled < 5) ntuFilled++;
  float ntu = medianOf5(ntuWindow, ntuFilled);       // median filter ตัดค่ากระโดด

  // --- โหมดสั่งงานด้วยมือจากเว็บ ---
  if (strcmp(s.mode, lastMode) != 0) {
    strlcpy(lastMode, s.mode, sizeof(lastMode));
    aboveSince = normalSince = 0;
    maxOpenLock = false;
  }
  if (strcmp(s.mode, "open") == 0) {
    openValve("manual", ntu);
  } else if (strcmp(s.mode, "close") == 0) {
    closeValve("manual", ntu);
  } else if (sensorFault) {
    closeValve("fault", ntu);                         // ไม่เชื่อค่าเซ็นเซอร์ที่เสีย → ปิดวาล์วไว้ก่อน
  } else {
    // --- โหมดอัตโนมัติ: นับเวลาต่อเนื่อง ---
    bool above = ntu > s.thresholdNtu;
    if (above) { normalSince = 0; if (!aboveSince) aboveSince = now; }
    else       { aboveSince  = 0; if (!normalSince) normalSince = now; }

    if (!valveOpen && above && !maxOpenLock && (now - aboveSince) >= s.openDelayS * 1000UL) {
      openValve("auto", ntu);
    }
    if (valveOpen && !above && (now - normalSince) >= s.closeDelayS * 1000UL) {
      closeValve("auto", ntu);
    }
    // ปลดล็อก max-open เมื่อค่ากลับมาปกติครบเวลาปิด
    if (maxOpenLock && !above && (now - normalSince) >= s.closeDelayS * 1000UL) maxOpenLock = false;
  }

  // --- ป้องกันวาล์วค้างเปิดนานเกินไป (เฉพาะโหมดอัตโนมัติ) ---
  if (valveOpen && strcmp(s.mode, "auto") == 0 && s.maxOpenS > 0 &&
      (now - openedAt) >= s.maxOpenS * 1000UL) {
    maxOpenLock = true;
    closeValve("max_open", ntu);
    pushEvent("max_open", "max_open", ntu);
  }

  portENTER_CRITICAL(&gLock);
  gSnap.ntu         = ntu;
  gSnap.voltage     = v;
  gSnap.valveOpen   = valveOpen;
  gSnap.sensorFault = sensorFault;
  gSnap.maxOpenLock = maxOpenLock;
  gSnap.aboveForS   = aboveSince  ? (now - aboveSince)  / 1000 : 0;
  gSnap.normalForS  = normalSince ? (now - normalSince) / 1000 : 0;
  portEXIT_CRITICAL(&gLock);

  // LED: ติดค้าง = วาล์วเปิด, กะพริบเร็ว = เซ็นเซอร์เสีย
  digitalWrite(PIN_STATUS_LED, sensorFault ? ((now / 150) % 2) : valveOpen);
}

// ------------------------------------------------------------------
//  งานเครือข่าย (core 0)
// ------------------------------------------------------------------
void ensureWifi() {
  static uint32_t lastTry = 0;
  if (WiFi.status() == WL_CONNECTED) return;
  if (lastTry && millis() - lastTry < 15000) return;
  lastTry = millis();
  Serial.println("[wifi] connecting...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void applyServerConfig(JsonObject cfg) {
  if (cfg.isNull()) return;
  Settings s;
  portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);
  Settings old = s;

  if (cfg["threshold_ntu"].is<float>())  s.thresholdNtu = cfg["threshold_ntu"];
  if (cfg["open_delay_s"].is<int>())     s.openDelayS   = cfg["open_delay_s"];
  if (cfg["close_delay_s"].is<int>())    s.closeDelayS  = cfg["close_delay_s"];
  if (cfg["max_open_s"].is<int>())       s.maxOpenS     = cfg["max_open_s"];
  if (cfg["clean_voltage"].is<float>())  s.cleanVoltage = cfg["clean_voltage"];
  if (cfg["mode"].is<const char*>())     strlcpy(s.mode, cfg["mode"] | "auto", sizeof(s.mode));

  portENTER_CRITICAL(&gLock); gSet = s; portEXIT_CRITICAL(&gLock);

  if (old.thresholdNtu != s.thresholdNtu || old.openDelayS != s.openDelayS ||
      old.closeDelayS != s.closeDelayS || old.maxOpenS != s.maxOpenS ||
      old.cleanVoltage != s.cleanVoltage) {
    saveSettings(s);
    Serial.printf("[config] thr=%.1f open=%us close=%us max=%us clean=%.2fV\n",
                  s.thresholdNtu, s.openDelayS, s.closeDelayS, s.maxOpenS, s.cleanVoltage);
  }
}

void sendTelemetry() {
  Snapshot snap; Settings s; Event evs[EVENT_QUEUE_LEN]; uint8_t n;
  portENTER_CRITICAL(&gLock);
  snap = gSnap; s = gSet; n = gEventCount;
  memcpy(evs, gEvents, sizeof(Event) * n);
  portEXIT_CRITICAL(&gLock);

  JsonDocument doc;
  doc["device_id"]   = DEVICE_ID;
  doc["boot_id"]     = gBootId;
  doc["uptime_s"]    = millis() / 1000;
  doc["ntu"]         = roundf(snap.ntu * 10) / 10.0f;
  doc["voltage"]     = roundf(snap.voltage * 1000) / 1000.0f;
  doc["valve"]       = snap.valveOpen ? 1 : 0;
  doc["sensor_fault"]= snap.sensorFault;
  doc["max_open_lock"]= snap.maxOpenLock;
  doc["above_for_s"] = snap.aboveForS;
  doc["normal_for_s"]= snap.normalForS;
  doc["mode"]        = s.mode;
  doc["threshold_ntu"]= s.thresholdNtu;
  doc["rssi"]        = WiFi.RSSI();
  doc["fw"]          = "1.0.0";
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
  String body; serializeJson(doc, body);

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.begin(String(SERVER_URL) + "/api/device/telemetry");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);
  int code = http.POST(body);
  if (code == 200) {
    JsonDocument res;
    if (!deserializeJson(res, http.getString())) {
      applyServerConfig(res["config"].as<JsonObject>());
      if (res["ack_seq"].is<uint32_t>()) ackEvents(res["ack_seq"]);
    }
  } else {
    Serial.printf("[http] telemetry failed: %d\n", code);
  }
  http.end();
}

void networkTask(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  uint32_t lastSend = 0;
  for (;;) {
    ensureWifi();
    bool hasEvents;
    portENTER_CRITICAL(&gLock); hasEvents = gEventCount > 0; portEXIT_CRITICAL(&gLock);
    // ส่งตามรอบ หรือส่งทันทีเมื่อมีเหตุการณ์ใหม่ (วาล์วเปิด/ปิด)
    if (WiFi.status() == WL_CONNECTED &&
        (millis() - lastSend >= TELEMETRY_INTERVAL_MS || (hasEvents && millis() - lastSend >= 1000))) {
      lastSend = millis();
      sendTelemetry();
    }
    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

// ------------------------------------------------------------------
void setup() {
  // ตั้งระดับขารีเลย์เป็น "ไม่ทำงาน" ก่อนกำหนดเป็น OUTPUT — กันวาล์วกระตุกตอนบูต
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_HIGH ? LOW : HIGH);
  pinMode(PIN_RELAY, OUTPUT);
  setRelay(false);
  pinMode(PIN_STATUS_LED, OUTPUT);

  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== Turbidity Blowdown Controller ===");

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TURBIDITY, ADC_11db);   // ช่วงวัด ~0.15–3.1 V

  gBootId = esp_random();
  loadSettings();
  Serial.printf("threshold=%.1f NTU, open after %us, close after %us\n",
                gSet.thresholdNtu, gSet.openDelayS, gSet.closeDelayS);

  xTaskCreatePinnedToCore(networkTask, "net", 8192, nullptr, 1, nullptr, 0);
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
    Serial.printf("V=%.3f NTU=%.1f valve=%s %s above=%us normal=%us\n",
                  s.voltage, s.ntu, s.valveOpen ? "OPEN" : "CLOSED",
                  s.sensorFault ? "[SENSOR FAULT]" : "", s.aboveForS, s.normalForS);
  }
  delay(5);
}
