/*
 * =====================================================================
 *  AquaGuard (รุ่น Firebase) — ควบคุมวาล์วโซลินอยด์ตามค่าความขุ่น + สั่งงานผ่านอินเทอร์เน็ต
 *  บอร์ด  : ESP32-WROOM-32 → Arduino IDE เลือก "ESP32 Dev Module"
 *  Core   : esp32 by Espressif Systems v2.0.x หรือ v3.x
 *  ไลบรารี: ArduinoJson v7.x (Library Manager → "ArduinoJson" by Benoit Blanchon)
 *           ไม่ต้องลงไลบรารี Firebase — บอร์ดคุยกับ Firebase ผ่าน REST/HTTPS เอง (firebase_rtdb.h)
 * =====================================================================
 *  การทำงาน (เหมือนรุ่นเดิมทุกอย่าง — controller.h ตัวเดียวกัน)
 *   1) อ่านค่าเซ็นเซอร์ความขุ่นทุก 0.5 วินาที แปลงเป็น NTU
 *   2) NTU > ค่ามาตรฐาน (น้ำขุ่น) ต่อเนื่อง 10 วินาที → เปิดวาล์วโซลินอยด์
 *   3) NTU ≤ ค่ามาตรฐาน (น้ำใส)  ต่อเนื่อง 10 วินาที → ปิดวาล์วโซลินอยด์
 *   4) เปิดนานสุด 30 วินาที → ปิด แล้ววัดความขุ่นใหม่ตามข้อ 2–3
 *  ส่วนที่ต่อกับ Firebase (core 0 แยกจากลูปควบคุม — เน็ตล่มวาล์วก็ยังทำงาน)
 *   - ทุก 2 วินาที  : อ่าน devices/<id>/ctrl  → คำสั่งเปิด/ปิด/อัตโนมัติ, ค่าตั้ง, คำขอคาลิเบรต
 *   - ทุก 5 วินาที  : เขียน devices/<id>/status (ค่า NTU, สถานะวาล์ว, ...)
 *   - ทันทีที่เกิด  : เพิ่ม devices/<id>/events (เปิด/ปิดวาล์ว, เซ็นเซอร์เสีย, ...) — ส่งไม่ได้เก็บคิวไว้ส่งซ้ำ
 *   - ทุก 20 วินาที : เพิ่ม devices/<id>/history (กราฟย้อนหลัง)
 *   - ทุก 1 นาที    : เขียน devices/<id>/daily/<วันที่> (สถิติรายวัน)
 *  แจ้งเตือน LINE OA (ส่งจากบอร์ดตรงถึง LINE Messaging API — ไม่ต้องมีเซิร์ฟเวอร์)
 *   - เปิด/ปิดวาล์ว, เซ็นเซอร์ผิดปกติ/กลับมาปกติ, บอร์ดเปิดเครื่องใหม่, กลับมาออนไลน์หลังเน็ตหลุด
 *   - ส่งเป็นการ์ด infographic (Flex Message) — ตั้ง LINE_USE_FLEX 0 ถ้าต้องการข้อความตัวอักษรแบบเดิม
 *   - สรุปประจำวันตามเวลาที่ตั้ง · ปุ่มทดสอบจากหน้าเว็บ · ผู้รับ/ตัวเลือกตั้งจากหน้าเว็บ (ctrl)
 *  ความปลอดภัย: เซ็นเซอร์หลุด → ปิดวาล์ว · เปิดนานเกิน max_open → ปิด · บูตใหม่ → วาล์วปิด + โหมดอัตโนมัติ
 * =====================================================================
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "config.h"
#include "controller.h"
#include "firebase_rtdb.h"
#include "line_oa.h"

#if ARDUINOJSON_VERSION_MAJOR < 7
#error "ต้องใช้ไลบรารี ArduinoJson เวอร์ชัน 7.x — อัปเดตใน Library Manager"
#endif

#ifndef ESP_ARDUINO_VERSION_MAJOR
#define ESP_ARDUINO_VERSION_MAJOR 1
#endif

#define FW_VERSION "2.2.0-firebase"

// ------------------------------------------------------------------
//  สถานะที่ใช้ร่วมกันระหว่าง 2 core (ป้องกันด้วย spinlock)
// ------------------------------------------------------------------
static portMUX_TYPE gLock = portMUX_INITIALIZER_UNLOCKED;

struct Snapshot {
  float    ntu;
  float    voltage;          // แรงดันที่ขาเซ็นเซอร์ (หลังชดเชยวงจรแบ่งแรงดัน)
  bool     valveOpen;
  bool     sensorFault;
  bool     maxOpenLock;      // ถูกตัดเพราะเปิดนานเกินกำหนด → กำลังวัดความขุ่นใหม่
  uint32_t aboveForS;        // ขุ่นต่อเนื่องมาแล้วกี่วินาที
  uint32_t normalForS;       // ใสต่อเนื่องมาแล้วกี่วินาที
  uint32_t openSinceMs;      // millis() ตอนวาล์วเปิดรอบนี้
  float    peakNtu;          // ความขุ่นสูงสุดระหว่างวาล์วเปิดรอบนี้
};

// วันเวลาตามเวลาไทย (ประกาศไว้ด้านบน — Arduino IDE สร้าง prototype ของฟังก์ชันไว้ก่อนฟังก์ชันแรก
// ถ้า struct อยู่ใต้ลงไปจะเกิด error: 'Civil' does not name a type)
struct Civil { int y; unsigned m, d, hh, mm; };

struct Event {
  uint32_t seq;
  uint32_t atMs;             // millis() ตอนเกิดเหตุ → แปลงเป็นเวลาจริงด้วยเวลาจากเซิร์ฟเวอร์ Firebase
  char     type[16];         // valve_open | valve_close | sensor_fault | sensor_ok | max_open | reboot
  char     reason[12];       // auto | manual | fault | max_open | boot
  float    ntu;
  uint32_t durS;             // valve_close: เปิดนานกี่วินาที
  float    peakNtu;          // valve_close: ความขุ่นสูงสุดระหว่างเปิด
};

static tv::Settings gSet;    // เขียนโดย network task, อ่านโดยลูปควบคุม
static Snapshot     gSnap = {};

#define EVENT_QUEUE_LEN 32
static Event    gEvents[EVENT_QUEUE_LEN];
static uint8_t  gEventCount = 0;
static uint32_t gEventSeq   = 0;
static uint32_t gBootId     = 0;

static Preferences  prefs;
static FirebaseRtdb fb;
static const String DEV_PATH = String("/devices/") + DEVICE_ID;

// ------------------------------------------------------------------
//  คิวเหตุการณ์ (เรียกจากลูปควบคุม core 1)
// ------------------------------------------------------------------
void pushEvent(void*, const char* type, const char* reason, float ntu) {
  uint32_t seq;
  const uint32_t now = millis();
  portENTER_CRITICAL(&gLock);
  if (gEventCount == EVENT_QUEUE_LEN) {            // คิวเต็ม: ทิ้งเหตุการณ์เก่าสุด
    memmove(&gEvents[0], &gEvents[1], sizeof(Event) * (EVENT_QUEUE_LEN - 1));
    gEventCount--;
  }
  Event& e = gEvents[gEventCount++];
  seq = e.seq = ++gEventSeq;
  e.atMs = now;
  strlcpy(e.type, type, sizeof(e.type));
  strlcpy(e.reason, reason, sizeof(e.reason));
  e.ntu = ntu;
  e.durS = 0; e.peakNtu = 0;
  if (strcmp(type, "valve_open") == 0) {
    gSnap.openSinceMs = now; gSnap.peakNtu = ntu;
  } else if (strcmp(type, "valve_close") == 0) {
    e.durS = (now - gSnap.openSinceMs + 500) / 1000;
    e.peakNtu = gSnap.peakNtu > ntu ? gSnap.peakNtu : ntu;
  }
  portEXIT_CRITICAL(&gLock);
  Serial.printf("[event] #%u %s (%s) ntu=%.1f\n", (unsigned)seq, type, reason, ntu);
}

static tv::Controller gCtl(pushEvent, nullptr);

// ------------------------------------------------------------------
//  รีเลย์ + ค่าตั้งในหน่วยความจำถาวร (NVS)
// ------------------------------------------------------------------
void setRelay(bool on) {
  digitalWrite(PIN_RELAY, (on == RELAY_ACTIVE_HIGH) ? HIGH : LOW);
}

// เพิ่มเลขนี้เมื่อเปลี่ยนค่าเริ่มต้นใน config.h → บอร์ดจะล้างค่าตั้งเก่าใน NVS ทิ้งเองตอนบูตครั้งแรก
#define SETTINGS_VERSION 5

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
// ------------------------------------------------------------------
float readSensorVoltage() {
  const int N = 32;
  uint32_t buf[N];
  for (int i = 0; i < N; i++) {
    buf[i] = analogReadMilliVolts(PIN_TURBIDITY);
    delayMicroseconds(200);
  }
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
  if (gSnap.valveOpen && gSnap.ntu > gSnap.peakNtu) gSnap.peakNtu = gSnap.ntu;
  portEXIT_CRITICAL(&gLock);

  // LED: ติดค้าง = วาล์วเปิด, กะพริบเร็ว = เซ็นเซอร์เสีย
  digitalWrite(PIN_STATUS_LED, gCtl.sensorFault() ? ((now / 150) % 2 ? HIGH : LOW)
                                                  : (gCtl.valveOpen() ? HIGH : LOW));
}

// ------------------------------------------------------------------
//  เวลา: ใช้เวลาจากเซิร์ฟเวอร์ Firebase (ไม่ต้องพึ่ง NTP)
// ------------------------------------------------------------------
static bool    gTimeKnown = false;
static int64_t gEpochOffsetMs = 0;                  // epoch_ms = millis() + offset

int64_t epochMs(uint32_t atMs) { return (int64_t)atMs + gEpochOffsetMs; }

// epoch ms → วันเวลาตามเวลาไทย
Civil civil(int64_t ms) {
  const int64_t secs = ms / 1000 + TZ_OFFSET_S;
  int64_t days = secs / 86400;
  const unsigned sod = (unsigned)(secs - days * 86400);
  // civil_from_days (Howard Hinnant)
  int64_t z = days + 719468;
  int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  unsigned doe = (unsigned)(z - era * 146097);
  unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  int y = (int)(yoe + era * 400);
  unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  unsigned mp = (5 * doy + 2) / 153;
  unsigned d = doy - (153 * mp + 2) / 5 + 1;
  unsigned m = mp < 10 ? mp + 3 : mp - 9;
  if (m <= 2) y++;
  return Civil{y, m, d, sod / 3600, (sod / 60) % 60};
}

// epoch ms → "YYYY-MM-DD" ตามเวลาไทย
String dayKey(int64_t ms) {
  const Civil c = civil(ms);
  char buf[32];
  snprintf(buf, sizeof(buf), "%04d-%02u-%02u", c.y, c.m, c.d);
  return String(buf);
}

// epoch ms → "18/12/2569 14:05 น." (พ.ศ.)
String fmtThai(int64_t ms) {
  const Civil c = civil(ms);
  char buf[40];
  snprintf(buf, sizeof(buf), "%02u/%02u/%d %02u:%02u น.", c.d, c.m, c.y + 543, c.hh, c.mm);
  return String(buf);
}

String fmtDuration(uint32_t sec) {
  char buf[40];
  const unsigned h = sec / 3600, m = (sec % 3600) / 60, s = sec % 60;
  if (h) snprintf(buf, sizeof(buf), "%u ชม. %u นาที", h, m);
  else if (m) snprintf(buf, sizeof(buf), "%u นาที %u วินาที", m, s);
  else snprintf(buf, sizeof(buf), "%u วินาที", s);
  return String(buf);
}

String fmt1(float v) { char b[24]; snprintf(b, sizeof(b), "%.1f", v); return String(b); }

// ------------------------------------------------------------------
//  สถิติรายวัน (สะสมในบอร์ด แล้วเขียนทับขึ้น Firebase ทุก 1 นาที)
// ------------------------------------------------------------------
struct Daily {
  String   key;
  bool     loaded = false, dirty = false;
  uint32_t blowdowns = 0;
  double   openS = 0, turbidS = 0, ntuSum = 0;
  uint32_t ntuN = 0;
  float    ntuMin = 0, ntuMax = 0;
};
static Daily gDay;

bool loadDaily(const String& key) {
  String resp;
  const int code = fb.get(DEV_PATH + "/daily/" + key, &resp);
  if (code != 200) return false;
  gDay = Daily();
  gDay.key = key; gDay.loaded = true;
  JsonDocument d;
  if (!deserializeJson(d, resp) && d.is<JsonObject>()) {
    gDay.blowdowns = d["blowdowns"] | 0;
    gDay.openS     = d["open_s"]    | 0.0;
    gDay.turbidS   = d["turbid_s"]  | 0.0;
    gDay.ntuSum    = d["ntu_sum"]   | 0.0;
    gDay.ntuN      = d["ntu_n"]     | 0;
    gDay.ntuMin    = d["ntu_min"]   | 0.0f;
    gDay.ntuMax    = d["ntu_max"]   | 0.0f;
  }
  return true;
}

bool saveDaily() {
  if (!gDay.loaded || !gDay.dirty) return true;
  JsonDocument d;
  d["blowdowns"] = gDay.blowdowns;
  d["open_s"]    = roundf(gDay.openS);
  d["turbid_s"]  = roundf(gDay.turbidS);
  d["ntu_sum"]   = round(gDay.ntuSum * 10) / 10.0;
  d["ntu_n"]     = gDay.ntuN;
  d["ntu_min"]   = roundf(gDay.ntuMin * 10) / 10.0f;
  d["ntu_max"]   = roundf(gDay.ntuMax * 10) / 10.0f;
  d["updated"][".sv"] = "timestamp";
  String body; serializeJson(d, body);
  if (fb.put(DEV_PATH + "/daily/" + gDay.key, body) != 200) return false;
  gDay.dirty = false;
  return true;
}

// ให้ gDay เป็นของวันที่ key (เปลี่ยนวัน → บันทึกวันเก่าก่อน)
bool ensureDay(const String& key) {
  if (gDay.loaded && gDay.key == key) return true;
  if (gDay.loaded) saveDaily();
  return loadDaily(key);
}

// ------------------------------------------------------------------
//  LINE OA (ใช้เฉพาะใน network task — ไม่ต้องล็อก)
// ------------------------------------------------------------------
static LineOa line;

struct LineCfg {
  bool   onOpen = true, onClose = true, onOffline = true;   // ค่าจากหน้าเว็บ (ctrl)
  int    summaryHour = 18;                                   // -1 = ไม่ส่งสรุปรายวัน
  String to[LINE_MAX_RECIPIENTS];                            // ว่าง = broadcast ถึงเพื่อนทุกคน
  int    toN = 0;
};
static LineCfg gLine;

struct LineMsg {
  String   text;              // ข้อความตัวอักษร (ใช้เป็น altText ของการ์ดด้วย)
  LineCard card;              // การ์ด infographic (Flex Message)
  String   eventKey;          // อัปเดต events/<key>/line_sent เมื่อส่งสำเร็จ
  uint8_t  tries;
  uint32_t nextTry;
};
#define LINE_QUEUE_LEN 12
static LineMsg  gLineQ[LINE_QUEUE_LEN];
static int      gLineQN = 0;
static uint32_t gLineSent = 0;
static long     gLineQuota = -2, gLineUsed = -1;  // -2 = ยังไม่รู้, -1 = ไม่จำกัด
static String   gLineErr;
static uint32_t gLineHourStart = 0, gLineQuotaAt = 0;
static int      gLineHourCount = 0, gLineSkipped = 0;
static double   gLastLineTest = 0;
static int      gLineCap = LINE_MAX_VALVE_MSG_PER_HOUR;

static const char* reasonTh(const char* r) {
  if (!strcmp(r, "auto"))     return "อัตโนมัติ (ค่าความขุ่น)";
  if (!strcmp(r, "manual"))   return "สั่งงานจากเว็บ/มือถือ";
  if (!strcmp(r, "fault"))    return "เซ็นเซอร์ผิดปกติ";
  if (!strcmp(r, "max_open")) return "เปิดนานเกินกำหนด";
  if (!strcmp(r, "boot"))     return "อุปกรณ์เริ่มทำงาน";
  return r;
}

String timeLine(int64_t ms) { return gTimeKnown ? String("\nเวลา: ") + fmtThai(ms) : String(); }
String whenTxt(int64_t ms) { return gTimeKnown ? fmtThai(ms) : String(); }

// การ์ดพื้นฐาน: ค่าความขุ่นตัวใหญ่ + เกจเทียบมาตรฐาน
LineCard ntuCard(uint8_t tone, const String& title, const String& sub, int64_t at, float ntu, float thr, const String& bigNote) {
  LineCard c;
  c.tone = tone; c.title = title; c.sub = sub; c.when = whenTxt(at);
  c.big = fmt1(ntu); c.unit = "NTU"; c.bigNote = bigNote;
  c.gauge = lineGaugePct(ntu, thr);
  c.gMid = String("มาตรฐาน ") + fmt1(thr); c.gMax = fmt1(thr * 2);
  return c;
}
String pairLine(const String& k, const String& v) { return k + "\t" + v + "\n"; }

// ส่งข้อความในคิว/ข้อความทดสอบ: การ์ด (ถ้าเปิดใช้) หรือข้อความตัวอักษร
int lineSend(const String& text, const LineCard& card) {
#if LINE_USE_FLEX
  if (card.valid()) return line.sendCard(text, card, LINE_DASHBOARD_URL, gLine.to, gLine.toN);
#endif
  return line.send(text, gLine.to, gLine.toN);
}

// เข้าคิวข้อความ LINE · valve = ข้อความเปิด/ปิดวาล์ว (นับเพดานต่อชั่วโมงกันโควตาหมด)
void lineQueue(String text, LineCard card, const String& eventKey, bool valve) {
  if (!line.configured()) return;
  if (valve) {
    const uint32_t now = millis();
    if (gLineHourStart == 0 || now - gLineHourStart >= 3600000UL) { gLineHourStart = now; gLineHourCount = 0; }
    if (gLineHourCount >= gLineCap) { gLineSkipped++; return; }
    gLineHourCount++;
    if (gLineSkipped) {
      const String skip = String("งดแจ้งเปิด/ปิดวาล์วไป ") + String(gLineSkipped) + " ครั้งในชั่วโมงที่ผ่านมา เพื่อประหยัดโควตา LINE — ดูรายละเอียดบนเว็บ";
      text += String("\n(") + skip + ")";
      card.note = card.note.length() ? card.note + "\n" + skip : skip;
      gLineSkipped = 0;
    }
  }
  if (gLineQN == LINE_QUEUE_LEN) {                           // คิวเต็ม: ทิ้งข้อความเก่าสุด
    for (int i = 1; i < LINE_QUEUE_LEN; i++) gLineQ[i - 1] = gLineQ[i];
    gLineQN--;
  }
  gLineQ[gLineQN++] = LineMsg{text, card, eventKey, 0, 0};
}

// สร้างข้อความ + การ์ด LINE จากเหตุการณ์ที่บันทึกขึ้น Firebase แล้ว
void lineForEvent(const Event& e, const String& key, const tv::Settings& s) {
  const int64_t at = epochMs(e.atMs);
  const bool autoR = !strcmp(e.reason, "auto");
  if (!strcmp(e.type, "valve_open")) {
    if (!gLine.onOpen) return;
    String t = String("🚰 เปิดวาล์ว") + (autoR ? " — น้ำขุ่นเกินมาตรฐาน" : "") +
               "\nความขุ่น: " + fmt1(e.ntu) + " NTU (มาตรฐาน " + fmt1(s.thresholdNtu) + " NTU)" +
               "\nสาเหตุ: " + reasonTh(e.reason) + timeLine(at);
    if (gDay.loaded) t += String("\nวันนี้เปิดวาล์วแล้ว ") + String((int)gDay.blowdowns) + " ครั้ง";
    LineCard c = ntuCard(autoR ? TONE_TURBID : TONE_INFO, "🚰 เปิดวาล์วระบายน้ำ",
                         autoR ? String("น้ำขุ่นเกินมาตรฐาน") : String(reasonTh(e.reason)), at, e.ntu, s.thresholdNtu,
                         String("ความขุ่นตอนเปิด · มาตรฐานไม่เกิน ") + fmt1(s.thresholdNtu) + " NTU");
    if (gDay.loaded) c.tiles += pairLine("วันนี้เปิดแล้ว", String((int)gDay.blowdowns) + " ครั้ง");
    if (autoR) c.tiles += pairLine("ปิดเองเมื่อ", String("ใสต่อเนื่อง ") + fmtDuration(s.closeDelayS));
    c.rows = pairLine("สาเหตุ", reasonTh(e.reason));
    if (autoR && s.maxOpenS) c.rows += pairLine("เปิดนานสุด", fmtDuration(s.maxOpenS));
    lineQueue(t, c, key, true);
  } else if (!strcmp(e.type, "valve_close")) {
    if (!gLine.onClose) return;
    const bool maxOpen = !strcmp(e.reason, "max_open");
    String t = String(maxOpen ? "⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด" : autoR ? "✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน" : "✅ ปิดวาล์ว") +
               "\nความขุ่น: " + fmt1(e.ntu) + " NTU" +
               "\nเปิดนาน: " + fmtDuration(e.durS) + " (สูงสุด " + fmt1(e.peakNtu) + " NTU)" +
               "\nสาเหตุ: " + reasonTh(e.reason) + timeLine(at);
    if (maxOpen) t += String("\nเริ่มวัดความขุ่นใหม่: ถ้ายังขุ่นต่อเนื่อง ") + fmtDuration(s.openDelayS) + " จะเปิดรอบใหม่";
    LineCard c = ntuCard(maxOpen ? TONE_TURBID : autoR ? TONE_CLEAR : TONE_INFO,
                         maxOpen ? "⏱ ปิดวาล์ว (ครบเวลาสูงสุด)" : "✅ ปิดวาล์วแล้ว",
                         maxOpen ? String("เปิดครบเวลาที่ตั้งไว้") : autoR ? String("น้ำใสกลับสู่มาตรฐาน") : String(reasonTh(e.reason)),
                         at, e.ntu, s.thresholdNtu, String("ความขุ่นตอนปิด · มาตรฐานไม่เกิน ") + fmt1(s.thresholdNtu) + " NTU");
    c.tiles = pairLine("เปิดนาน", fmtDuration(e.durS)) + pairLine("ขุ่นสูงสุดระหว่างเปิด", fmt1(e.peakNtu) + " NTU");
    c.rows = pairLine("สาเหตุ", reasonTh(e.reason));
    if (maxOpen) c.note = String("เริ่มวัดความขุ่นใหม่ — ถ้ายังขุ่นต่อเนื่อง ") + fmtDuration(s.openDelayS) + " จะเปิดรอบใหม่";
    lineQueue(t, c, key, true);
  } else if (!strcmp(e.type, "sensor_fault")) {
    LineCard c;
    c.tone = TONE_FAULT; c.title = "⚠️ เซ็นเซอร์ความขุ่นผิดปกติ"; c.sub = "สัญญาณหาย / สายหลุด"; c.when = whenTxt(at);
    c.big = "—"; c.bigNote = "อ่านค่าความขุ่นไม่ได้";
    c.rows = pairLine("วาล์ว", "ปิดไว้ก่อนเพื่อความปลอดภัย") + pairLine("บอร์ด", DEVICE_ID);
    c.note = "ตรวจ: สายสัญญาณ A → ขา 34 · สวิตช์บนบอร์ดเซ็นเซอร์ต้องอยู่ที่ A (Analog) · ไฟเลี้ยงเซ็นเซอร์ 5V";
    lineQueue(String("⚠️ เซ็นเซอร์ความขุ่นผิดปกติ (สัญญาณหาย/สายหลุด)\nระบบปิดวาล์วไว้ก่อน") + timeLine(at), c, key, false);
  } else if (!strcmp(e.type, "sensor_ok")) {
    // ไม่แสดงตัวเลขความขุ่น: ตอนเกิดเหตุการณ์ค่าเฉลี่ยยังไม่เต็มรอบ (ดูค่าจริงในการ์ดถัดไป/หน้าเว็บ)
    LineCard c;
    c.tone = TONE_CLEAR; c.title = "✅ เซ็นเซอร์กลับมาทำงานปกติ"; c.sub = "อ่านค่าความขุ่นได้แล้ว"; c.when = whenTxt(at);
    c.tiles = pairLine("เซ็นเซอร์", "ปกติ") + pairLine("วาล์ว", "ควบคุมตามค่าความขุ่น");
    c.rows = pairLine("บอร์ด", DEVICE_ID);
    lineQueue(String("✅ เซ็นเซอร์ความขุ่นกลับมาทำงานปกติ") + timeLine(at), c, key, false);
  } else if (!strcmp(e.type, "reboot")) {
    if (!gLine.onOffline) return;
    LineCard c;                                            // ตอนบูตยังไม่มีค่าความขุ่นเฉลี่ย → ไม่แสดงตัวเลข
    c.tone = TONE_MUTED; c.title = "🔄 อุปกรณ์เริ่มทำงาน"; c.sub = "เปิดเครื่องใหม่ / ไฟกลับมา"; c.when = whenTxt(at);
    c.tiles = pairLine("วาล์ว", "ปิด") + pairLine("โหมด", "อัตโนมัติ");
    c.rows = pairLine("บอร์ด", DEVICE_ID) + pairLine("เฟิร์มแวร์", FW_VERSION);
    lineQueue(String("🔄 อุปกรณ์เริ่มทำงาน (เปิดเครื่องใหม่ / ไฟกลับมา)\nวาล์วปิด · โหมดอัตโนมัติ\nความขุ่นปัจจุบัน ") +
              fmt1(e.ntu) + " NTU" + timeLine(at), c, key, false);
  }
}

// ส่งข้อความในคิวทีละ 1 ข้อความต่อรอบ (ไม่ให้ค้างงานอื่นนาน)
void flushLine() {
  const uint32_t now = millis();
  for (int i = 0; i < gLineQN; i++) {
    LineMsg& m = gLineQ[i];
    if (m.nextTry && (int32_t)(now - m.nextTry) < 0) continue;
    fb.disconnect();                                       // คืนหน่วยความจำ TLS ของ Firebase ก่อนเปิด TLS ไป LINE
    const int n = lineSend(m.text, m.card);
    bool drop = true;
    if (n > 0) {
      gLineSent++; gLineErr = "";
      Serial.printf("[line] ส่งแล้ว (%s)\n", gLine.toN ? (String(n) + " ราย").c_str() : "broadcast");
      if (m.eventKey.length())
        fb.put(DEV_PATH + "/events/" + m.eventKey + "/line_sent", gLine.toN ? String(n) : String("\"all\""));
    } else {
      gLineErr = line.lastError();
      if (line.lastCode() <= 0 && ++m.tries < 5) { m.nextTry = now + 30000; drop = false; }   // เน็ตมีปัญหา → ลองใหม่
    }
    if (drop) {
      for (int j = i + 1; j < gLineQN; j++) gLineQ[j - 1] = gLineQ[j];
      gLineQN--;
    }
    gLineQuotaAt = 0;                                      // อัปเดตยอดใช้โควตาในรอบถัดไป
    return;
  }
}

void refreshLineQuota() {
  long limit, used;
  fb.disconnect();
  if (line.quota(&limit, &used)) { gLineQuota = limit; gLineUsed = used; }
  else if (line.lastCode() == 401) gLineErr = line.lastError();
}

void handleLineTest(double req) {
  if (req == gLastLineTest) return;
  gLastLineTest = req;
  Snapshot snap;
  portENTER_CRITICAL(&gLock); snap = gSnap; portEXIT_CRITICAL(&gLock);
  String result;
  if (!line.configured()) {
    result = "fail:ยังไม่ได้ใส่ LINE_CHANNEL_ACCESS_TOKEN ใน secrets.h ของบอร์ด";
  } else {
    fb.disconnect();
    const String text = String("✅ ทดสอบการแจ้งเตือน AquaGuard\nบอร์ด: ") + DEVICE_ID +
                        "\nความขุ่นปัจจุบัน " + fmt1(snap.ntu) + " NTU · วาล์ว" + (snap.valveOpen ? "เปิด" : "ปิด") +
                        timeLine(epochMs(millis()));
    tv::Settings s = gSet;
    const int64_t at = epochMs(millis());
    LineCard c = ntuCard(TONE_INFO, "✅ ทดสอบการแจ้งเตือน", "การ์ดแจ้งเตือนจาก AquaGuard ทำงานปกติ", at, snap.ntu, s.thresholdNtu, "ความขุ่นปัจจุบัน");
    if (snap.sensorFault) { c.big = "—"; c.gauge = -1; c.bigNote = "เซ็นเซอร์ผิดปกติ"; }
    c.tiles = pairLine("วาล์ว", snap.valveOpen ? "เปิด" : "ปิด") + pairLine("ผู้รับ", gLine.toN ? String(gLine.toN) + " ราย" : String("เพื่อนทุกคน"));
    c.rows = pairLine("บอร์ด", DEVICE_ID) + pairLine("โหมด", s.mode == tv::Mode::Auto ? "อัตโนมัติ" : s.mode == tv::Mode::Open ? "บังคับเปิด" : "บังคับปิด");
    const int n = lineSend(text, c);
    if (n > 0) { gLineSent++; gLineErr = ""; result = gLine.toN ? String("ok:") + String(n) + "/" + String(gLine.toN) : String("ok:all"); }
    else { gLineErr = line.lastError(); result = String("fail:") + gLineErr; }
    gLineQuotaAt = 0;
  }
  Serial.printf("[line] ทดสอบ → %s\n", result.c_str());
  JsonDocument d;
  d["line_test_req"] = nullptr;
  d["line_test_result"] = result;
  String body; serializeJson(d, body);
  fb.patch(DEV_PATH + "/ctrl", body);
}

// สรุปประจำวันทาง LINE ตามชั่วโมงที่ตั้ง (ครั้งเดียวต่อวัน จำในหน่วยความจำถาวร)
void checkDailySummary() {
  if (!line.configured() || gLine.summaryHour < 0 || !gTimeKnown) return;
  const int64_t nowMs = epochMs(millis());
  const Civil c = civil(nowMs);
  if ((int)c.hh != gLine.summaryHour) return;
  const uint32_t dayNum = (uint32_t)c.y * 10000 + c.m * 100 + c.d;
  prefs.begin("turbidity", false);
  const uint32_t last = prefs.getUInt("lsd", 0);
  if (last != dayNum) prefs.putUInt("lsd", dayNum);
  prefs.end();
  if (last == dayNum) return;
  if (!ensureDay(dayKey(nowMs))) return;
  Snapshot snap;
  portENTER_CRITICAL(&gLock); snap = gSnap; portEXIT_CRITICAL(&gLock);
  char date[24];
  snprintf(date, sizeof(date), "%02u/%02u/%d", c.d, c.m, c.y + 543);
  String t = String("📊 สรุปประจำวัน ") + date +
             "\n• เปิดวาล์ววันนี้: " + String((int)gDay.blowdowns) + " ครั้ง (รวม " + fmtDuration((uint32_t)gDay.openS) + ")" +
             "\n• ความขุ่นเฉลี่ยวันนี้: " + (gDay.ntuN ? fmt1((float)(gDay.ntuSum / gDay.ntuN)) : String("-")) +
             " NTU (สูงสุด " + (gDay.ntuN ? fmt1(gDay.ntuMax) : String("-")) + ")" +
             "\n• เวลาน้ำขุ่นเกินมาตรฐาน: " + String((int)(gDay.turbidS / 60)) + " นาที" +
             "\n• ตอนนี้: " + (snap.sensorFault ? String("เซ็นเซอร์ผิดปกติ") : fmt1(snap.ntu) + " NTU") +
             ", วาล์ว" + (snap.valveOpen ? "เปิด" : "ปิด");
  const float thr = gSet.thresholdNtu;
  LineCard k;
  k.tone = TONE_SUMMARY; k.title = "📊 สรุปประจำวัน"; k.sub = String("วันที่ ") + date; k.when = whenTxt(nowMs);
  if (gDay.ntuN) {
    const float avg = (float)(gDay.ntuSum / gDay.ntuN);
    k.big = fmt1(avg); k.unit = "NTU"; k.bigNote = String("ความขุ่นเฉลี่ยวันนี้ · มาตรฐานไม่เกิน ") + fmt1(thr) + " NTU";
    k.gauge = lineGaugePct(avg, thr); k.gMid = String("มาตรฐาน ") + fmt1(thr); k.gMax = fmt1(thr * 2);
  } else { k.big = "—"; k.bigNote = "วันนี้ยังไม่มีข้อมูลความขุ่น"; }
  k.tiles = pairLine("เปิดวาล์ว", String((int)gDay.blowdowns) + " ครั้ง") +
            pairLine("เวลาเปิดรวม", fmtDuration((uint32_t)gDay.openS)) +
            pairLine("ขุ่นเกินมาตรฐาน", String((int)(gDay.turbidS / 60)) + " นาที") +
            pairLine("ต่ำสุด – สูงสุด", gDay.ntuN ? fmt1(gDay.ntuMin) + " – " + fmt1(gDay.ntuMax) : String("-"));
  k.rows = pairLine("ตอนนี้", (snap.sensorFault ? String("เซ็นเซอร์ผิดปกติ") : fmt1(snap.ntu) + " NTU") + " · วาล์ว" + (snap.valveOpen ? "เปิด" : "ปิด"));
  lineQueue(t, k, String(), false);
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

static bool     gCtrlSynced = false;   // ซิงก์ ctrl ครั้งแรกหลังบูตแล้วหรือยัง
static double   gLastCalReq = 0;

void writeCtrlDefaults(const tv::Settings& s, bool full, bool lineDefaults) {
  JsonDocument d;
  if (lineDefaults) {
    d["alert_on_open"] = true;
    d["alert_on_close"] = true;
    d["alert_offline"] = true;
    d["daily_summary_hour"] = 18;
  }
  if (full) {
    d["threshold_ntu"] = s.thresholdNtu;
    d["open_delay_s"]  = s.openDelayS;
    d["close_delay_s"] = s.closeDelayS;
    d["max_open_s"]    = s.maxOpenS;
    d["clean_voltage"] = roundf(s.cleanVoltage * 10000) / 10000.0f;
  }
  d["mode"] = "auto";
  String body; serializeJson(d, body);
  fb.patch(DEV_PATH + "/ctrl", body);
}

void handleCalibration(double req) {
  if (req == gLastCalReq) return;
  gLastCalReq = req;
  // เฉลี่ยแรงดัน 10 ครั้งใน 1 วินาที (ค่ามาตรฐาน 5 NTU ไวต่อแรงดันระดับมิลลิโวลต์)
  Snapshot snap; tv::Settings s;
  double sum = 0; bool fault = false;
  for (int i = 0; i < 10; i++) {
    portENTER_CRITICAL(&gLock); snap = gSnap; s = gSet; portEXIT_CRITICAL(&gLock);
    sum += snap.voltage; fault = fault || snap.sensorFault;
    delay(100);
  }
  snap.voltage = (float)(sum / 10);
  JsonDocument d;
  d["cal_req"] = nullptr;
  if (!fault && snap.voltage >= 2.5f && snap.voltage <= 5.0f) {
    s.cleanVoltage = roundf(snap.voltage * 10000) / 10000.0f;
    tv::sanitize(s);
    portENTER_CRITICAL(&gLock); gSet.cleanVoltage = s.cleanVoltage; portEXIT_CRITICAL(&gLock);
    saveSettings(s);
    d["clean_voltage"] = s.cleanVoltage;
    d["cal_result"] = "ok";
    Serial.printf("[calibrate] น้ำสะอาด = %.4f V\n", s.cleanVoltage);
  } else {
    d["cal_result"] = "fail";
    Serial.printf("[calibrate] ไม่สำเร็จ: แรงดัน %.3f V (ต้อง 2.5–5.0 V และเซ็นเซอร์ปกติ)\n", snap.voltage);
  }
  String body; serializeJson(d, body);
  fb.patch(DEV_PATH + "/ctrl", body);
}

// อ่านคำสั่ง + ค่าตั้งจาก Firebase แล้วใช้ทันที
void pollCtrl() {
  String resp;
  const int code = fb.get(DEV_PATH + "/ctrl", &resp);
  if (code != 200) {
    Serial.printf("[firebase] read ctrl failed: %d %s\n", code, fb.lastError().c_str());
    return;
  }
  JsonDocument c;
  const bool hasCtrl = !deserializeJson(c, resp) && c.is<JsonObject>();

  tv::Settings s;
  portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);
  const tv::Settings old = s;

  if (!gCtrlSynced) {
    // บูตใหม่: วาล์วปิด + โหมดอัตโนมัติเสมอ (ไม่สั่งเปิดค้างไว้หลังไฟดับ)
    writeCtrlDefaults(s, !hasCtrl || !c["threshold_ntu"].is<float>(), !hasCtrl || !c["daily_summary_hour"].is<int>());
    gCtrlSynced = true;
    if (hasCtrl && c["cal_req"].is<double>()) gLastCalReq = c["cal_req"].as<double>();  // คำขอค้างจากก่อนบูต → ไม่ทำ
    if (hasCtrl && c["line_test_req"].is<double>()) gLastLineTest = c["line_test_req"].as<double>();
    if (!hasCtrl) return;
    c["mode"] = "auto";
  }

  if (c["threshold_ntu"].is<float>())  s.thresholdNtu = c["threshold_ntu"].as<float>();
  if (c["open_delay_s"].is<float>())   s.openDelayS   = (uint32_t)c["open_delay_s"].as<float>();
  if (c["close_delay_s"].is<float>())  s.closeDelayS  = (uint32_t)c["close_delay_s"].as<float>();
  if (c["max_open_s"].is<float>())     s.maxOpenS     = (uint32_t)c["max_open_s"].as<float>();
  if (c["clean_voltage"].is<float>())  s.cleanVoltage = c["clean_voltage"].as<float>();
  tv::parseMode(c["mode"].as<const char*>(), s.mode);
  tv::sanitize(s);

  portENTER_CRITICAL(&gLock); gSet = s; portEXIT_CRITICAL(&gLock);

  if (old.mode != s.mode) Serial.printf("[ctrl] mode=%s\n", tv::modeName(s.mode));
  if (old.thresholdNtu != s.thresholdNtu || old.openDelayS != s.openDelayS ||
      old.closeDelayS != s.closeDelayS || old.maxOpenS != s.maxOpenS ||
      old.cleanVoltage != s.cleanVoltage) {
    saveSettings(s);
    Serial.printf("[ctrl] thr=%.1f open=%us close=%us max=%us clean=%.2fV (saved)\n",
                  s.thresholdNtu, (unsigned)s.openDelayS, (unsigned)s.closeDelayS,
                  (unsigned)s.maxOpenS, s.cleanVoltage);
  }
  if (c["cal_req"].is<double>()) handleCalibration(c["cal_req"].as<double>());

  // ตัวเลือก LINE จากหน้าเว็บ
  gLine.onOpen      = c["alert_on_open"]  | true;
  gLine.onClose     = c["alert_on_close"] | true;
  gLine.onOffline   = c["alert_offline"]  | true;
  gLine.summaryHour = c["daily_summary_hour"] | 18;
  gLine.toN = 0;
  if (c["line_to"].is<JsonObject>())
    for (JsonPair kv : c["line_to"].as<JsonObject>())
      if (gLine.toN < LINE_MAX_RECIPIENTS) gLine.to[gLine.toN++] = kv.key().c_str();
  if (c["line_test_req"].is<double>()) handleLineTest(c["line_test_req"].as<double>());
}

// เขียนสถานะ + เรียนรู้เวลาจริงจากเซิร์ฟเวอร์ + สะสมสถิติรายวัน
bool pushStatus() {
  Snapshot snap; tv::Settings s;
  portENTER_CRITICAL(&gLock); snap = gSnap; s = gSet; portEXIT_CRITICAL(&gLock);

  JsonDocument doc;
  doc["ntu"]           = roundf(snap.ntu * 10) / 10.0f;
  doc["voltage"]       = roundf(snap.voltage * 1000) / 1000.0f;
  doc["valve"]         = snap.valveOpen ? 1 : 0;
  doc["sensor_fault"]  = snap.sensorFault ? 1 : 0;
  doc["max_open_lock"] = snap.maxOpenLock ? 1 : 0;
  doc["above_for_s"]   = snap.aboveForS;
  doc["normal_for_s"]  = snap.normalForS;
  doc["open_for_s"]    = snap.valveOpen ? (millis() - snap.openSinceMs) / 1000 : 0;
  doc["peak_ntu"]      = snap.valveOpen ? roundf(snap.peakNtu * 10) / 10.0f : 0.0f;
  doc["mode"]          = tv::modeName(s.mode);
  doc["threshold_ntu"] = s.thresholdNtu;
  doc["rssi"]          = WiFi.RSSI();
  doc["fw"]            = FW_VERSION;
  doc["uptime_s"]      = millis() / 1000;
  doc["boot_id"]       = gBootId;
  JsonObject ln = doc["line"].to<JsonObject>();
  ln["on"]   = line.configured();
  ln["to"]   = gLine.toN;                                   // 0 = ส่งถึงเพื่อนทุกคน (broadcast)
  ln["sent"] = gLineSent;
  if (gLineQuota != -2) { ln["quota"] = gLineQuota; ln["used"] = gLineUsed; }
  if (gLineErr.length()) ln["err"] = gLineErr;
  doc["ts"][".sv"]     = "timestamp";
  String body, resp;
  serializeJson(doc, body);

  const uint32_t t0 = millis();
  const int code = fb.put(DEV_PATH + "/status", body, &resp);
  const uint32_t t1 = millis();
  if (code != 200) {
    Serial.printf("[firebase] status failed: %d %s\n", code, fb.lastError().c_str());
    return false;
  }
  JsonDocument r;
  if (!deserializeJson(r, resp) && r["ts"].is<double>()) {
    gEpochOffsetMs = (int64_t)r["ts"].as<double>() - (int64_t)(t0 + (t1 - t0) / 2);
    if (!gTimeKnown) Serial.printf("[time] วันที่ %s (เวลาจากเซิร์ฟเวอร์ Firebase)\n", dayKey(epochMs(t1)).c_str());
    gTimeKnown = true;
  }

  // กลับมาออนไลน์หลังขาดการเชื่อมต่อนาน → แจ้ง LINE
  static uint32_t lastOk = 0;
  if (lastOk && t1 - lastOk > OFFLINE_ALERT_MS && gLine.onOffline) {
    const String gone = fmtDuration((t1 - lastOk) / 1000);
    LineCard c = ntuCard(TONE_INFO, "📶 อุปกรณ์กลับมาออนไลน์", String("ขาดการเชื่อมต่อประมาณ ") + gone, epochMs(t1),
                         snap.ntu, s.thresholdNtu, "ความขุ่นปัจจุบัน");
    if (snap.sensorFault) { c.big = "—"; c.gauge = -1; c.bigNote = "เซ็นเซอร์ผิดปกติ"; }
    c.tiles = pairLine("วาล์ว", snap.valveOpen ? "เปิด" : "ปิด") + pairLine("ขาดการเชื่อมต่อ", gone);
    c.note = "ระหว่างนั้นบอร์ดควบคุมวาล์วเองตามปกติ";
    lineQueue(String("📶 อุปกรณ์กลับมาออนไลน์\nขาดการเชื่อมต่อประมาณ ") + gone +
              "\nความขุ่นปัจจุบัน " + (snap.sensorFault ? String("- (เซ็นเซอร์ผิดปกติ)") : fmt1(snap.ntu) + " NTU") +
              " · วาล์ว" + (snap.valveOpen ? "เปิด" : "ปิด") +
              "\n(ระหว่างนั้นบอร์ดควบคุมวาล์วเองตามปกติ)" + timeLine(epochMs(t1)), c, String(), false);
  }
  lastOk = t1;

  // สะสมสถิติรายวัน
  static uint32_t lastAcc = 0;
  if (gTimeKnown && ensureDay(dayKey(epochMs(t1)))) {
    if (lastAcc) {
      double dt = (t1 - lastAcc) / 1000.0;
      if (dt > 30) dt = 30;                          // ขาดช่วง (เน็ตหลุด) ไม่นับเกิน 30 วินาที
      if (snap.valveOpen) gDay.openS += dt;
      if (!snap.sensorFault) {
        if (snap.ntu > s.thresholdNtu) gDay.turbidS += dt;
        if (gDay.ntuN == 0 || snap.ntu < gDay.ntuMin) gDay.ntuMin = snap.ntu;
        if (gDay.ntuN == 0 || snap.ntu > gDay.ntuMax) gDay.ntuMax = snap.ntu;
        gDay.ntuSum += snap.ntu; gDay.ntuN++;
      }
      gDay.dirty = true;
    }
    lastAcc = t1;
  }
  return true;
}

// ส่งเหตุการณ์ในคิวทีละรายการ (เก่าสุดก่อน) — ส่งไม่ได้ก็เก็บไว้ส่งรอบหน้า
void flushEvents(const tv::Settings& s) {
  for (;;) {
    Event e;
    portENTER_CRITICAL(&gLock);
    const bool any = gEventCount > 0;
    if (any) e = gEvents[0];
    portEXIT_CRITICAL(&gLock);
    if (!any) return;

    JsonDocument d;
    d["type"]   = e.type;
    d["reason"] = e.reason;
    d["ntu"]    = roundf(e.ntu * 10) / 10.0f;
    if (gTimeKnown) d["ts"] = (double)epochMs(e.atMs);
    else            d["ts"][".sv"] = "timestamp";
    if (strcmp(e.type, "valve_close") == 0) { d["dur_s"] = e.durS; d["peak_ntu"] = roundf(e.peakNtu * 10) / 10.0f; }
    d["thr"] = s.thresholdNtu; d["od"] = s.openDelayS; d["mo"] = s.maxOpenS;
    d["seq"] = e.seq; d["boot_id"] = gBootId;
    String body, resp; serializeJson(d, body);
    if (fb.post(DEV_PATH + "/events", body, &resp) != 200) {
      Serial.printf("[firebase] event #%u failed: %s\n", (unsigned)e.seq, fb.lastError().c_str());
      return;
    }
    portENTER_CRITICAL(&gLock);
    if (gEventCount > 0 && gEvents[0].seq == e.seq) {
      memmove(&gEvents[0], &gEvents[1], sizeof(Event) * (gEventCount - 1));
      gEventCount--;
    }
    portEXIT_CRITICAL(&gLock);

    if (strcmp(e.type, "valve_open") == 0 && gTimeKnown && ensureDay(dayKey(epochMs(e.atMs)))) {
      gDay.blowdowns++; gDay.dirty = true;
      saveDaily();
    }
    JsonDocument r;
    const String key = (!deserializeJson(r, resp) && r["name"].is<const char*>()) ? String(r["name"].as<const char*>()) : String();
    lineForEvent(e, key, s);
  }
}

void pushHistory() {
  Snapshot snap;
  portENTER_CRITICAL(&gLock); snap = gSnap; portEXIT_CRITICAL(&gLock);
  JsonDocument d;
  d["ts"][".sv"] = "timestamp";
  d["ntu"]   = snap.sensorFault ? 0.0f : roundf(snap.ntu * 10) / 10.0f;
  d["valve"] = snap.valveOpen ? 1 : 0;
  if (snap.sensorFault) d["fault"] = 1;
  String body; serializeJson(d, body);
  fb.post(DEV_PATH + "/history", body);
}

// งานเครือข่าย 1 รอบ (เรียกซ้ำจาก networkTask ทุก 100 ms)
void networkStep() {
  static uint32_t lastCtrl = 0, lastStatus = 0, lastHistory = 0, lastDaily = 0;
  static bool bootLogged = false;
  ensureWifi();
  if (WiFi.status() != WL_CONNECTED) return;
  if (!fb.ensureAuth()) return;

  if (!bootLogged) {                                // แจ้งว่าบอร์ดเพิ่งบูต (วาล์วปิด โหมดอัตโนมัติ)
    bootLogged = true;
    pushEvent(nullptr, "reboot", "boot", gSnap.ntu);
  }

  const uint32_t now = millis();
  if (!gCtrlSynced || now - lastCtrl >= CTRL_POLL_MS) { lastCtrl = now; pollCtrl(); }

  if (!gTimeKnown || lastStatus == 0 || now - lastStatus >= STATUS_INTERVAL_MS) {
    lastStatus = now;
    pushStatus();
  }

  bool hasEvents;
  portENTER_CRITICAL(&gLock); hasEvents = gEventCount > 0; portEXIT_CRITICAL(&gLock);
  if (hasEvents) {
    tv::Settings s;
    portENTER_CRITICAL(&gLock); s = gSet; portEXIT_CRITICAL(&gLock);
    flushEvents(s);
    lastStatus = 0;                                 // อัปเดตสถานะทันทีให้หน้าเว็บเห็นวาล์วเปลี่ยน
  }

  if (now - lastHistory >= HISTORY_INTERVAL_MS) { lastHistory = now; pushHistory(); }
  if (now - lastDaily >= DAILY_INTERVAL_MS) { lastDaily = now; saveDaily(); checkDailySummary(); }

  if (line.configured() && gCtrlSynced) {
    if (gLineQN) flushLine();
    else if (gLineQuotaAt == 0 || millis() - gLineQuotaAt >= LINE_QUOTA_INTERVAL_MS) { gLineQuotaAt = millis(); refreshLineQuota(); }
  }
}

void networkTask(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);                             // ลดอาการหลุดเมื่อสัญญาณอ่อน
  for (;;) {
    networkStep();
    vTaskDelay(pdMS_TO_TICKS(100));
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
  Serial.println("\n=== AquaGuard (Firebase) v" FW_VERSION " ===");

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TURBIDITY, ADC_11db);  // ช่วงวัด ~0.15–3.1 V

  if (strcmp(WIFI_SSID, "YOUR_WIFI_SSID") == 0)
    Serial.println("!! ยังไม่ได้ตั้ง WIFI_SSID / WIFI_PASSWORD (secrets.h) — วาล์วยังทำงานอัตโนมัติ แต่ออนไลน์ไม่ได้");
  if (strstr(FIREBASE_API_KEY, "YOUR_") || strstr(FIREBASE_DATABASE_URL, "YOUR-PROJECT") ||
      strstr(FIREBASE_DEVICE_PASSWORD, "YOUR_"))
    Serial.println("!! ยังไม่ได้ตั้งค่า Firebase ใน secrets.h (API key / Database URL / รหัสผ่านบอร์ด) — ดู FIREBASE-GUIDE.md");
  Serial.printf("Wi-Fi: \"%s\"\nFirebase: %s  device: %s (%s)\n", WIFI_SSID, FIREBASE_DATABASE_URL, DEVICE_ID, FIREBASE_DEVICE_EMAIL);

  gBootId = esp_random() & 0x7FFFFFFF;
  loadSettings();
  Serial.printf("threshold=%.1f NTU, open after %us, close after %us, max open %us\n",
                gSet.thresholdNtu, (unsigned)gSet.openDelayS, (unsigned)gSet.closeDelayS,
                (unsigned)gSet.maxOpenS);

  fb.begin(FIREBASE_DATABASE_URL, FIREBASE_API_KEY, FIREBASE_DEVICE_EMAIL, FIREBASE_DEVICE_PASSWORD);
  line.begin(LINE_CHANNEL_ACCESS_TOKEN, LINE_API_URL);
  Serial.println(line.configured() ? "LINE OA: เปิดใช้ (token อยู่ใน secrets.h)" : "LINE OA: ปิด (ไม่ได้ใส่ LINE_CHANNEL_ACCESS_TOKEN)");
  xTaskCreatePinnedToCore(networkTask, "net", 16384, nullptr, 1, nullptr, 0);
}

void loop() {
  static uint32_t last = 0, lastLog = 0;
  if (millis() - last >= SAMPLE_INTERVAL_MS) {
    last = millis();
    controlStep();
  }
  if (millis() - lastLog >= 2000) {
    lastLog = millis();
    Snapshot s; tv::Settings st;
    portENTER_CRITICAL(&gLock); s = gSnap; st = gSet; portEXIT_CRITICAL(&gLock);
    Serial.printf("V=%.3f NTU=%.1f valve=%s mode=%s%s above=%us normal=%us %s\n",
                  s.voltage, s.ntu, s.valveOpen ? "OPEN" : "CLOSED", tv::modeName(st.mode),
                  s.sensorFault ? " [SENSOR FAULT]" : "",
                  (unsigned)s.aboveForS, (unsigned)s.normalForS,
                  fb.authed() ? "[cloud OK]" : "[cloud --]");
  }
  delay(5);
}
