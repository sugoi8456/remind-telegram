// ทดสอบเฟิร์มแวร์รุ่น Firebase ทั้งไฟล์ (aquaguard_firebase.ino) กับ Firebase Emulator ตัวจริง
// (Auth :9099 + Realtime Database :9000 · โปรเจกต์ demo-aquaguard · กฎจาก firebase/database.rules.json)
//   เวลาเป็นเวลาจำลอง (เดินเร็วกว่าจริง) แต่ HTTP ทุกคำขอส่งจริงเข้า emulator
//   LINE OA ส่งเข้าตัวจำลอง line-mock.js (:9110)
//   รันผ่าน: sh firebase/test/run_tests.sh
#define ARDUINOJSON_ENABLE_ARDUINO_STRING 1
#include <Arduino.h>

namespace sim {
std::atomic<uint32_t> now_ms{1};
std::map<int, int> pin_level;
std::atomic<uint32_t> adc_mv{0};
bool quiet = true;
std::recursive_mutex lock;
std::map<std::string, double> nvs;
std::atomic<bool> net_down{false};
std::atomic<int> http_requests{0};
std::string last_secure_cert;
}
HardwareSerial Serial;
#include <WiFi.h>
WiFiClass WiFi;

#define FIREBASE_API_KEY         "fake-api-key"
#define FIREBASE_DATABASE_URL    "http://127.0.0.1:9000"
#define FIREBASE_DB_QUERY_EXTRA  "&ns=demo-aquaguard-default-rtdb"
#define FIREBASE_AUTH_URL        "http://127.0.0.1:9099/identitytoolkit.googleapis.com"
#define FIREBASE_DEVICE_PASSWORD "device-pass-123"
#define LINE_CHANNEL_ACCESS_TOKEN "test-line-token"
#define LINE_API_URL             "http://127.0.0.1:9110"   // line-mock.js
#include "../firmware/aquaguard_firebase/aquaguard_firebase.ino"

static int fails = 0, checks = 0;
#define CHECK(cond, msg) do { checks++; if (!(cond)) { fails++; std::printf("  FAIL: %s (line %d)\n", msg, __LINE__); } } while (0)

static const std::string DB = "http://127.0.0.1:9000", NS = "ns=demo-aquaguard-default-rtdb";
static const std::string AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:";

// เรียก emulator ตรง (ข้าม sim::net_down) — token "owner" = สิทธิ์ผู้ดูแลระบบ emulator (ข้ามกฎ)
static int raw(const std::string& m, const std::string& url, const std::string& body, std::string& out, const std::string& bearer = "") {
  bool down = sim::net_down; sim::net_down = false;
  std::vector<std::pair<std::string, std::string>> h = {{"Content-Type", "application/json"}};
  if (!bearer.empty()) h.push_back({"Authorization", "Bearer " + bearer});
  int c = sim::http_raw(m, url, h, body, out);
  sim::net_down = down;
  return c;
}
static int dbReq(const std::string& m, const std::string& p, const std::string& body, std::string& out, const std::string& token = "owner") {
  if (token == "owner") return raw(m, DB + p + ".json?" + NS, body, out, "owner");
  return raw(m, DB + p + ".json?" + NS + (token.empty() ? "" : "&auth=" + token), body, out);
}
static JsonDocument dbGet(const std::string& p) {
  std::string out; JsonDocument d; dbReq("GET", p, "", out); deserializeJson(d, out); return d;
}
static std::string signUp(const std::string& email, const std::string& pw, std::string* uid = nullptr) {
  std::string out; raw("POST", AUTH + "signUp?key=fake", "{\"email\":\"" + email + "\",\"password\":\"" + pw + "\",\"returnSecureToken\":true}", out);
  JsonDocument d; deserializeJson(d, out);
  if (uid) *uid = d["localId"] | "";
  return d["idToken"] | "";
}

static uint32_t mvFor(float sensorV) { return (uint32_t)(sensorV / DIVIDER_RATIO * 1000.0f + 0.5f); }
static void run(double sec) {
  uint32_t end = sim::now_ms + (uint32_t)(sec * 1000), lastNet = 0;
  while ((int32_t)(sim::now_ms - end) < 0) {
    loop();
    if (sim::now_ms - lastNet >= 100) { lastNet = sim::now_ms; networkStep(); }
  }
}
static bool relayOn() { return sim::pin_level[PIN_RELAY] == (RELAY_ACTIVE_HIGH ? HIGH : LOW); }
static std::vector<JsonDocument> eventsOf(const char* type) {
  std::vector<JsonDocument> v;
  JsonDocument all = dbGet("/devices/esp32-turbidity-01/events");
  for (JsonPair kv : all.as<JsonObject>()) if (kv.value()["type"] == type) { JsonDocument d; d.set(kv.value()); v.push_back(d); }
  return v;
}
static void ownerPatch(const std::string& body) { std::string o; dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", body, o); }
static const std::string LINE_MOCK = "http://127.0.0.1:9110";
static JsonDocument lineLog() { std::string o; JsonDocument d; raw("GET", LINE_MOCK + "/__log", "", o); deserializeJson(d, o, DeserializationOption::NestingLimit(40)); return d; }
static void lineReset() { std::string o; raw("POST", LINE_MOCK + "/__reset", "{}", o); }
// การ์ด Flex ของข้อความแรกที่ altText มีคำว่า needle → JSON (ว่าง = ไม่ใช่การ์ด)
static std::string lineFlex(const JsonDocument& log, const char* needle) {
  for (JsonVariantConst m : log.as<JsonArrayConst>())
    if (std::string(m["text"] | "").find(needle) != std::string::npos && m["flex"].is<JsonObjectConst>()) {
      std::string o; serializeJson(m["flex"], o); return o;
    }
  return std::string();
}
static bool has(const std::string& hay, const char* needle) { return hay.find(needle) != std::string::npos; }
static int lineCount(const JsonDocument& log, const char* needle, const char* kind = nullptr) {
  int n = 0;
  for (JsonVariantConst m : log.as<JsonArrayConst>())
    if (std::string(m["text"] | "").find(needle) != std::string::npos && (!kind || m["kind"] == kind)) n++;
  return n;
}
static JsonDocument lastEvent(const char* type) { auto v = eventsOf(type); return v.empty() ? JsonDocument() : v.back(); }

int main() {
  std::string out;
  // เริ่มจากฐานข้อมูล/บัญชีว่าง
  if (raw("DELETE", "http://127.0.0.1:9099/emulator/v1/projects/demo-aquaguard/accounts", "", out) < 0) {
    std::printf("Firebase Emulator ไม่ทำงาน (ต้องเปิด Auth :9099 + Database :9000)\n"); return 2;
  }
  if (raw("POST", LINE_MOCK + "/__reset", "{}", out) != 200) { std::printf("ตัวจำลอง LINE ไม่ทำงาน (node firebase/test/line-mock.js)\n"); return 2; }
  dbReq("PUT", "/", "null", out);
  std::string adminUid, devUid;
  const std::string adminTok = signUp("owner@example.org", "admin-pass-123", &adminUid);
  signUp("esp32-turbidity-01@aquaguard.example.com", "device-pass-123", &devUid);

  std::printf("[1] บูต → ล็อกอิน Firebase, สร้างค่าตั้งเริ่มต้น, ส่งสถานะ\n");
  sim::adc_mv = mvFor(4.2f);                                  // น้ำสะอาด
  setup();
  CHECK(!relayOn(), "บูตแล้วรีเลย์ไม่ทำงาน");
  run(3);
  CHECK(fb.authed() && fb.uid().std() == devUid.c_str(), "บอร์ดล็อกอินด้วยบัญชีของบอร์ด");
  JsonDocument ctrl = dbGet("/devices/esp32-turbidity-01/ctrl");
  CHECK(ctrl["threshold_ntu"] == 5 && ctrl["open_delay_s"] == 10 && ctrl["close_delay_s"] == 10 && ctrl["max_open_s"] == 30, "ctrl เริ่มต้น 5 NTU / 10 / 10 / 30");
  CHECK(ctrl["mode"] == "auto", "ctrl.mode = auto");
  JsonDocument st = dbGet("/devices/esp32-turbidity-01/status");
  CHECK(st["ts"].is<double>() && st["ts"].as<double>() > 1.7e12, "status มีเวลาจากเซิร์ฟเวอร์");
  CHECK(st["ntu"].as<float>() <= 5 && st["valve"] == 0 && st["fw"] == FW_VERSION, "status: น้ำใส วาล์วปิด");
  CHECK(gTimeKnown, "บอร์ดรู้เวลาจริงจาก Firebase");
  CHECK(eventsOf("reboot").size() == 1, "บันทึกเหตุการณ์บูต");
  CHECK(ctrl["alert_on_open"] == true && ctrl["alert_on_close"] == true && ctrl["alert_offline"] == true && ctrl["daily_summary_hour"] == 18, "ctrl มีค่าเริ่มต้นการแจ้งเตือน LINE");
  run(1);
  CHECK(lineCount(lineLog(), "อุปกรณ์เริ่มทำงาน", "broadcast") == 1, "LINE: แจ้งบอร์ดเริ่มทำงาน (broadcast ถึงเพื่อนทุกคน)");

  std::printf("[2] สั่งเปิดวาล์วจากมือถือ (ctrl.mode = open) → รีเลย์ทำงานภายใน ~2 วินาที\n");
  ownerPatch("{\"mode\":\"open\"}");
  run(2.6);
  CHECK(relayOn(), "รีเลย์ทำงาน");
  CHECK(dbGet("/devices/esp32-turbidity-01/status")["valve"] == 1, "status.valve = 1");
  auto opens = eventsOf("valve_open");
  CHECK(opens.size() == 1 && opens[0]["reason"] == "manual", "เหตุการณ์ valve_open (manual)");

  std::printf("[3] สั่งปิดวาล์ว\n");
  run(3);
  ownerPatch("{\"mode\":\"close\"}");
  run(2.6);
  CHECK(!relayOn(), "รีเลย์หยุด");
  auto closes = eventsOf("valve_close");
  CHECK(closes.size() == 1 && closes[0]["reason"] == "manual" && closes[0]["dur_s"].as<int>() >= 3, "valve_close (manual) พร้อมเวลาเปิด");

  std::printf("[4] กลับโหมดอัตโนมัติ: น้ำขุ่น 10 วิ → เปิด, น้ำใส 10 วิ → ปิด\n");
  ownerPatch("{\"mode\":\"auto\"}");
  run(3);
  sim::adc_mv = mvFor(3.0f);                                  // น้ำขุ่นมาก
  run(9);
  CHECK(!relayOn(), "ขุ่นยังไม่ครบ 10 วิ → ยังปิด");
  run(4);
  CHECK(relayOn(), "ขุ่นครบ 10 วิ → เปิด");
  sim::adc_mv = mvFor(4.2f);
  run(13.5);
  CHECK(!relayOn(), "ใสครบ 10 วิ → ปิด");
  run(1);
  opens = eventsOf("valve_open"); closes = eventsOf("valve_close");
  CHECK(opens.size() == 2 && opens[1]["reason"] == "auto", "valve_open (auto)");
  bool autoClose = false;
  for (auto& c : closes) if (c["reason"] == "auto" && c["peak_ntu"].as<float>() > 5 && c["dur_s"].as<int>() >= 9) autoClose = true;
  CHECK(autoClose, "valve_close (auto) มีเวลาเปิดและความขุ่นสูงสุด");

  std::printf("[5] สถิติรายวัน\n");
  run(61);
  JsonDocument daily = dbGet("/devices/esp32-turbidity-01/daily");
  JsonObject today; for (JsonPair kv : daily.as<JsonObject>()) today = kv.value();
  CHECK(!today.isNull() && today["blowdowns"] == 2, "นับเปิดวาล์ววันนี้ 2 ครั้ง");
  CHECK(today["open_s"].as<float>() >= 10 && today["ntu_n"].as<int>() > 5 && today["ntu_max"].as<float>() > 5, "เวลาเปิดรวม + ค่า NTU");
  CHECK(today["turbid_s"].as<float>() >= 5, "เวลาที่น้ำขุ่นรวม");

  std::printf("[6] เปลี่ยนค่าตั้งจากเว็บ\n");
  ownerPatch("{\"threshold_ntu\":50,\"open_delay_s\":5}");
  run(2.6);
  CHECK(gSet.thresholdNtu == 50 && gSet.openDelayS == 5, "บอร์ดใช้ค่าใหม่");
  CHECK(sim::nvs["thr"] == 50 && sim::nvs["od"] == 5, "บันทึกลง NVS");
  ownerPatch("{\"threshold_ntu\":5,\"open_delay_s\":10}");
  run(2.6);

  std::printf("[7] คาลิเบรตจากเว็บ (ctrl.cal_req)\n");
  sim::adc_mv = mvFor(4.0f);
  run(3);
  ownerPatch("{\"cal_req\":1234,\"cal_result\":\"wait\"}");
  run(2.6);
  ctrl = dbGet("/devices/esp32-turbidity-01/ctrl");
  CHECK(ctrl["cal_req"].isNull() && ctrl["cal_result"] == "ok", "คำขอคาลิเบรตเสร็จ");
  CHECK(std::fabs(ctrl["clean_voltage"].as<float>() - 4.0f) < 0.02f && std::fabs(gSet.cleanVoltage - 4.0f) < 0.02f, "แรงดันน้ำสะอาด = 4.0 V");
  CHECK(std::fabs(sim::nvs["cv"] - 4.0) < 0.02, "บันทึกค่าคาลิเบรตลง NVS");
  run(3);
  CHECK(gCtl.ntu() < 0.5f, "หลังคาลิเบรต น้ำนี้อ่านได้ ≈ 0 NTU");
  sim::adc_mv = 0;                                             // เซ็นเซอร์หลุด
  run(3);
  ownerPatch("{\"cal_req\":5678,\"cal_result\":\"wait\"}");
  run(2.6);
  ctrl = dbGet("/devices/esp32-turbidity-01/ctrl");
  CHECK(ctrl["cal_result"] == "fail" && std::fabs(ctrl["clean_voltage"].as<float>() - 4.0f) < 0.02f, "เซ็นเซอร์เสีย → คาลิเบรตไม่สำเร็จ ค่าเดิมไม่เปลี่ยน");
  CHECK(eventsOf("sensor_fault").size() == 1, "เหตุการณ์ sensor_fault");
  sim::adc_mv = mvFor(4.0f);
  run(4);

  std::printf("[8] อินเทอร์เน็ตล่ม: วาล์วยังทำงานเอง, เหตุการณ์เก็บคิวแล้วส่งเมื่อกลับมา\n");
  sim::net_down = true;
  sim::adc_mv = mvFor(3.0f);
  run(13);
  CHECK(relayOn(), "เน็ตล่ม น้ำขุ่น → วาล์วเปิดเอง");
  CHECK(eventsOf("valve_open").size() == 2, "ยังส่งเหตุการณ์ไม่ได้");
  sim::net_down = false;
  run(3);
  opens = eventsOf("valve_open");
  CHECK(opens.size() == 3, "เน็ตกลับมา → ส่งเหตุการณ์ที่ค้าง");
  CHECK(opens.size() == 3 && opens[2]["ts"].as<double>() > 1.7e12, "เหตุการณ์ที่ค้างมีเวลาจริง");
  sim::adc_mv = mvFor(4.0f);
  run(14);
  CHECK(!relayOn(), "น้ำใส → ปิด");

  std::printf("[9] บูตใหม่ขณะ ctrl.mode = open → บอร์ดตั้งกลับเป็นอัตโนมัติ (ไม่เปิดค้างหลังไฟดับ)\n");
  ownerPatch("{\"mode\":\"open\"}");
  gCtrlSynced = false;                                          // จำลองการบูตใหม่: ซิงก์ ctrl ครั้งแรก
  run(3);
  CHECK(dbGet("/devices/esp32-turbidity-01/ctrl")["mode"] == "auto" && gSet.mode == tv::Mode::Auto && !relayOn(), "mode กลับเป็น auto วาล์วปิด");

  std::printf("[10] กฎความปลอดภัยของฐานข้อมูล\n");
  int code = dbReq("GET", "/devices/esp32-turbidity-01/status", "", out, "");
  CHECK(code == 401 || code == 403, "ไม่ล็อกอิน → อ่านไม่ได้");
  CHECK(dbReq("PUT", "/admins/" + adminUid, "true", out, adminTok) == 200, "ผู้ใช้คนแรกตั้งตัวเองเป็นผู้ดูแลได้");
  std::string otherUid; const std::string other = signUp("stranger@example.org", "pass-123456", &otherUid);
  code = dbReq("PUT", "/admins/" + otherUid, "true", out, other);
  CHECK(code == 401 || code == 403, "คนที่สองตั้งตัวเองเป็นผู้ดูแลไม่ได้");
  code = dbReq("GET", "/devices/esp32-turbidity-01/status", "", out, other);
  CHECK(code == 401 || code == 403, "บัญชีที่ไม่ใช่ผู้ดูแล → อ่านสถานะไม่ได้");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"mode\":\"open\"}", out, other);
  CHECK(code == 401 || code == 403, "บัญชีที่ไม่ใช่ผู้ดูแล → สั่งวาล์วไม่ได้");
  CHECK(dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"mode\":\"close\"}", out, adminTok) == 200, "ผู้ดูแลสั่งวาล์วได้");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"mode\":\"hack\"}", out, adminTok);
  CHECK(code == 400 || code == 401 || code == 403, "ค่าโหมดผิดรูปแบบถูกปฏิเสธ");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"threshold_ntu\":99999}", out, adminTok);
  CHECK(code == 400 || code == 401 || code == 403, "ค่ามาตรฐานเกินช่วงถูกปฏิเสธ");
  std::string dOut; raw("POST", AUTH + "signInWithPassword?key=fake", "{\"email\":\"esp32-turbidity-01@aquaguard.example.com\",\"password\":\"device-pass-123\",\"returnSecureToken\":true}", dOut);
  JsonDocument dd; deserializeJson(dd, dOut); const std::string dTok = dd["idToken"] | "";
  code = dbReq("PUT", "/admins/" + devUid, "true", out, dTok);
  CHECK(code == 401 || code == 403, "บัญชีบอร์ดตั้งตัวเองเป็นผู้ดูแลไม่ได้");
  code = dbReq("GET", "/devices/another-device/status", "", out, dTok);
  CHECK(code == 401 || code == 403, "บอร์ดอ่านข้อมูลอุปกรณ์อื่นไม่ได้");
  code = dbReq("PUT", "/devices/esp32-turbidity-01/status", "{\"ntu\":1,\"valve\":0,\"ts\":1}", out, adminTok);
  CHECK(code == 401 || code == 403, "ผู้ดูแลปลอมสถานะบอร์ดไม่ได้ (เขียนได้เฉพาะบอร์ด)");
  run(3);
  CHECK(gSet.mode == tv::Mode::Close, "บอร์ดรับคำสั่งจากผู้ดูแล (close)");
  ownerPatch("{\"mode\":\"auto\"}");
  run(2.6);

  std::printf("[11] LINE OA: ส่งจากบอร์ดตรง (broadcast / ระบุผู้รับ / ตัวเลือก / ทดสอบ / สรุปรายวัน / กลับมาออนไลน์ / โควตา)\n");
  {
    CHECK(lineGaugePct(5, 5) == 50 && lineGaugePct(2.5f, 5) == 25 && lineGaugePct(40, 5) == 100 && lineGaugePct(-1, 5) == 0 && lineGaugePct(3, 0) == 0, "เกจ: มาตรฐานอยู่กลาง (50%), เกิน 2 เท่า = เต็ม, ค่าผิดปกติ = 0");
    String th; for (int i = 0; i < 500; i++) th += "ก";
    const String cl = lineClip(th, 380);
    CHECK(cl.length() == 380 * 3 + 3 && cl.endsWith("…") && lineClip("สั้น", 380) == "สั้น", "altText ตัดที่ 380 ตัวอักษร (นับแบบ UTF-8 ไม่ตัดกลางตัวอักษร)");
  }
  const std::string U1 = "U0123456789abcdef0123456789abcdef", G1 = "C0123456789abcdef0123456789abcdef";
  lineReset(); gLineHourStart = 0; gLineSkipped = 0;
  ownerPatch("{\"mode\":\"open\"}");
  run(3);
  JsonDocument lg = lineLog();
  CHECK(lineCount(lg, "🚰 เปิดวาล์ว", "broadcast") == 1 && lineCount(lg, "สั่งงานจากเว็บ") == 1, "เปิดวาล์ว → broadcast ข้อความภาษาไทย");
  CHECK(lineCount(lg, "เวลา: ") == 1 && lineCount(lg, "วันนี้เปิดวาล์วแล้ว") == 1, "ข้อความมีเวลาและจำนวนครั้งวันนี้");
  CHECK(lastEvent("valve_open")["line_sent"] == "all", "เหตุการณ์บันทึก line_sent = all");
  {
    const std::string f = lineFlex(lg, "🚰 เปิดวาล์ว");
    CHECK(!f.empty() && has(f, "\"type\":\"bubble\"") && has(f, "\"backgroundColor\":\"#1D4ED8\""), "ส่งเป็นการ์ด Flex (สั่งจากเว็บ → แถบสีฟ้า) และ LINE mock ตรวจโครงสร้างผ่าน");
    CHECK(has(f, "เปิดวาล์วระบายน้ำ") && has(f, "\"text\":\"NTU\"") && has(f, "มาตรฐาน 5.0") && has(f, "วันนี้เปิดแล้ว"), "การ์ดเปิดวาล์ว: ตัวเลข NTU + เกจมาตรฐาน + จำนวนครั้งวันนี้");
    CHECK(has(f, "\"width\":\"") && has(f, "\"offsetStart\":\"50%\"") && !has(f, "footer"), "เกจมีแถบ + ขีดมาตรฐานกลางเกจ · ไม่มี LINE_DASHBOARD_URL → ไม่มีปุ่ม");
  }
  CHECK(dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"line_to\":{\"" + U1 + "\":\"สมชาย\",\"" + G1 + "\":\"กลุ่มฟาร์ม\"}}", out, adminTok) == 200, "ผู้ดูแลเพิ่มผู้รับ (User ID + Group ID)");
  run(2.6);
  CHECK(gLine.toN == 2, "บอร์ดรับรายชื่อผู้รับ 2 ราย");
  ownerPatch("{\"mode\":\"close\"}");
  run(3);
  lg = lineLog();
  int toU = 0, toG = 0;
  for (JsonVariantConst m : lg.as<JsonArrayConst>())
    if (std::string(m["text"] | "").find("ปิดวาล์ว") != std::string::npos) { if (m["to"] == U1) toU++; if (m["to"] == G1) toG++; }
  CHECK(toU == 1 && toG == 1, "ปิดวาล์ว → push ถึงผู้รับทั้ง 2 ราย");
  CHECK(lineCount(lg, "เปิดนาน: ") == 2, "ข้อความปิดวาล์วมีระยะเวลาที่เปิด");
  { const std::string f = lineFlex(lg, "✅ ปิดวาล์ว");
    CHECK(has(f, "ปิดวาล์วแล้ว") && has(f, "\"text\":\"เปิดนาน\"") && has(f, "ขุ่นสูงสุดระหว่างเปิด"), "การ์ดปิดวาล์ว: ช่องสรุปเวลาเปิด + ค่าสูงสุด"); }
  CHECK(lastEvent("valve_close")["line_sent"] == 2, "เหตุการณ์บันทึก line_sent = 2");
  JsonDocument stl = dbGet("/devices/esp32-turbidity-01/status");
  CHECK(stl["line"]["on"] == true && stl["line"]["to"] == 2 && stl["line"]["quota"] == 300 && stl["line"]["used"].as<int>() > 0, "status.line: เปิดใช้, ผู้รับ 2, โควตา 300 + ยอดใช้");

  lineReset();
  ownerPatch("{\"alert_on_open\":false,\"alert_on_close\":false,\"mode\":\"open\"}");
  run(3);
  ownerPatch("{\"mode\":\"close\"}");
  run(3);
  CHECK(!relayOn() && lineLog().as<JsonArrayConst>().size() == 0, "ปิดการแจ้งเปิด/ปิดวาล์ว → ไม่ส่ง LINE");
  sim::adc_mv = 0;
  run(3);
  sim::adc_mv = mvFor(4.0f);
  run(3);
  lg = lineLog();
  CHECK(lineCount(lg, "เซ็นเซอร์ความขุ่นผิดปกติ") == 2 && lineCount(lg, "กลับมาทำงานปกติ") == 2, "เซ็นเซอร์เสีย/กลับมาปกติ → แจ้งเสมอ (2 ผู้รับ)");
  CHECK(has(lineFlex(lg, "เซ็นเซอร์ความขุ่นผิดปกติ"), "#B91C1C") && has(lineFlex(lg, "กลับมาทำงานปกติ"), "#047857"), "การ์ดเซ็นเซอร์เสีย = แถบแดง · กลับมาปกติ = แถบเขียว");
  ownerPatch("{\"alert_on_open\":true,\"alert_on_close\":true,\"mode\":\"auto\"}");
  run(2.6);

  lineReset();
  ownerPatch("{\"line_test_req\":4321,\"line_test_result\":\"wait\"}");
  run(2.6);
  ctrl = dbGet("/devices/esp32-turbidity-01/ctrl");
  CHECK(ctrl["line_test_req"].isNull() && ctrl["line_test_result"] == "ok:2/2", "ปุ่มทดสอบ → ok:2/2");
  CHECK(lineCount(lineLog(), "ทดสอบการแจ้งเตือน") == 2, "ข้อความทดสอบถึงผู้รับ 2 ราย");
  CHECK(has(lineFlex(lineLog(), "ทดสอบการแจ้งเตือน"), "2 ราย"), "การ์ดทดสอบแสดงจำนวนผู้รับ");

  std::printf("     สรุปประจำวัน\n");
  lineReset();
  const int thaiHour = (int)(((std::time(nullptr) + 7 * 3600) / 3600) % 24);
  ownerPatch("{\"daily_summary_hour\":" + std::to_string(thaiHour) + "}");
  run(62);
  CHECK(lineCount(lineLog(), "📊 สรุปประจำวัน") == 2 && lineCount(lineLog(), "เปิดวาล์ววันนี้") == 2, "ถึงเวลาที่ตั้ง → ส่งสรุปประจำวัน");
  { const std::string f = lineFlex(lineLog(), "📊 สรุปประจำวัน");
    CHECK(has(f, "#4338CA") && has(f, "เวลาเปิดรวม") && has(f, "ต่ำสุด – สูงสุด") && has(f, "ความขุ่นเฉลี่ยวันนี้"), "การ์ดสรุปประจำวัน: ค่าเฉลี่ย + เกจ + ช่องสรุป 4 ช่อง"); }
  run(62);
  CHECK(lineCount(lineLog(), "📊 สรุปประจำวัน") == 2, "สรุปประจำวันส่งวันละครั้ง");
  ownerPatch("{\"daily_summary_hour\":18}");

  std::printf("     อินเทอร์เน็ตหลุด 70 วินาที แล้วกลับมา\n");
  lineReset();
  sim::net_down = true;
  run(70);
  sim::net_down = false;
  run(6);
  CHECK(lineCount(lineLog(), "📶 อุปกรณ์กลับมาออนไลน์") == 2 && lineCount(lineLog(), "ขาดการเชื่อมต่อประมาณ 1 นาที") == 2, "กลับมาออนไลน์ → แจ้งพร้อมระยะเวลาที่หลุด");
  CHECK(has(lineFlex(lineLog(), "📶 อุปกรณ์กลับมาออนไลน์"), "บอร์ดควบคุมวาล์วเองตามปกติ"), "การ์ดกลับมาออนไลน์มีหมายเหตุ");

  std::printf("     โควตาหมด / token ผิด / เพดานต่อชั่วโมง\n");
  raw("POST", LINE_MOCK + "/__mode", "{\"quota_exceeded\":true}", out);
  ownerPatch("{\"line_test_req\":4322,\"line_test_result\":\"wait\"}");
  run(2.6);
  ctrl = dbGet("/devices/esp32-turbidity-01/ctrl");
  CHECK(std::string(ctrl["line_test_result"] | "").find("fail:") == 0 && std::string(ctrl["line_test_result"] | "").find("โควตา") != std::string::npos, "โควตาหมด → ผลทดสอบแจ้งสาเหตุ");
  run(6);
  CHECK(std::string(dbGet("/devices/esp32-turbidity-01/status")["line"]["err"] | "").find("โควตา") != std::string::npos, "status.line.err แจ้งโควตาหมด");
  lineReset();
  ownerPatch("{\"line_test_req\":4323,\"line_test_result\":\"wait\"}");
  run(6);
  CHECK(dbGet("/devices/esp32-turbidity-01/status")["line"]["err"].isNull(), "ส่งได้อีกครั้ง → ล้างข้อความผิดพลาด");

  LineOa badLine;
  badLine.begin("wrong-token-0123456789abcdef", LINE_API_URL);
  CHECK(badLine.send("x", nullptr, 0) == 0 && badLine.lastError().indexOf("token") >= 0, "token ผิด → แจ้ง \"LINE token ไม่ถูกต้อง\"");
  LineOa noLine; noLine.begin("", LINE_API_URL);
  CHECK(!noLine.configured() && noLine.send("x", nullptr, 0) == 0, "ไม่ใส่ token → ไม่ส่ง LINE");

  dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"line_to\":null}", out, adminTok);
  run(2.6);
  CHECK(gLine.toN == 0, "ลบผู้รับหมด → กลับเป็น broadcast");
  lineReset(); gLineCap = 2; gLineHourStart = 0; gLineSkipped = 0;
  for (int i = 0; i < 3; i++) { ownerPatch("{\"mode\":\"open\"}"); run(2.6); ownerPatch("{\"mode\":\"close\"}"); run(2.6); }
  CHECK(lineLog().as<JsonArrayConst>().size() == 2 && gLineSkipped == 4, "เพดานชั่วโมงละ 2 ข้อความ → งดส่ง 4 ข้อความ");
  gLineHourStart = millis() - 3600001UL;
  ownerPatch("{\"mode\":\"open\"}"); run(3);
  CHECK(lineCount(lineLog(), "งดแจ้งเปิด/ปิดวาล์วไป 4 ครั้ง") == 1, "ชั่วโมงใหม่ → ข้อความถัดไปบอกจำนวนที่งดส่ง");
  ownerPatch("{\"mode\":\"auto\"}"); run(2.6);
  gLineCap = LINE_MAX_VALVE_MSG_PER_HOUR;

  std::printf("     กฎฐานข้อมูลสำหรับ LINE\n");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"line_to\":{\"not-an-id\":\"x\"}}", out, adminTok);
  CHECK(code == 400 || code == 401 || code == 403, "ID ผู้รับผิดรูปแบบถูกปฏิเสธ");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"line_to\":{\"" + U1 + "\":\"x\"}}", out, other);
  CHECK(code == 401 || code == 403, "บัญชีที่ไม่ใช่ผู้ดูแลเพิ่มผู้รับไม่ได้");
  code = dbReq("PATCH", "/devices/esp32-turbidity-01/ctrl", "{\"daily_summary_hour\":30}", out, adminTok);
  CHECK(code == 400 || code == 401 || code == 403, "ชั่วโมงสรุปเกินช่วงถูกปฏิเสธ");
  {
    JsonDocument all = dbGet("/devices/esp32-turbidity-01/events"); std::string k;
    for (JsonPair kv : all.as<JsonObject>()) k = kv.key().c_str();
    code = dbReq("PUT", "/devices/esp32-turbidity-01/events/" + k + "/line_sent", "5", out, adminTok);
    CHECK(code == 401 || code == 403, "ผู้ดูแลแก้ line_sent ของเหตุการณ์ไม่ได้ (เขียนได้เฉพาะบอร์ด)");
    code = dbReq("PUT", "/devices/esp32-turbidity-01/events/" + k + "/type", "\"x\"", out, dTok);
    CHECK(code == 401 || code == 403, "บอร์ดแก้เนื้อหาเหตุการณ์ย้อนหลังไม่ได้");
  }

  std::printf("[12] รหัสผ่านบอร์ดผิด → แจ้งสาเหตุ ไม่ค้าง\n");
  FirebaseRtdb bad;
  bad.begin(FIREBASE_DATABASE_URL, FIREBASE_API_KEY, "esp32-turbidity-01@aquaguard.example.com", "wrong-password");
  CHECK(!bad.ensureAuth() && bad.lastError().indexOf("INVALID") >= 0, "ล็อกอินไม่ผ่านพร้อมข้อความ");
  String r; CHECK(bad.get("/devices/esp32-turbidity-01/ctrl", &r) < 0, "ยังไม่ล็อกอินไม่ส่งคำขอ");
  CHECK(bad.credentialError() && bad.retryMs() == 60000, "รหัสผิดครั้งแรก → รอ 1 นาทีก่อนลองใหม่ (ไม่ใช่ทุก 30 วินาที)");
  {
    const int before = sim::http_requests;
    for (int i = 0; i < 20; i++) bad.ensureAuth();
    CHECK(sim::http_requests == before, "ระหว่างรอ ไม่ยิงล็อกอินซ้ำ (กัน TOO_MANY_ATTEMPTS)");
  }

  std::printf("[13] Root CA สำหรับ HTTPS จริง\n");
  CHECK(std::string(FIREBASE_ROOT_CA).find("BEGIN CERTIFICATE") != std::string::npos, "มีใบรับรองราก");
  size_t n = 0; for (size_t p = 0; (p = std::string(FIREBASE_ROOT_CA).find("BEGIN CERTIFICATE", p)) != std::string::npos; p++) n++;
  CHECK(n == 3, "GTS Root R1/R3/R4");
  CHECK(FIREBASE_INSECURE_TLS == 0, "ค่าเริ่มต้นตรวจใบรับรอง");
  CHECK(dayKey(1765990800000LL) == "2025-12-18", "วันที่ตามเวลาไทย (เที่ยงคืน UTC+7)");
  CHECK(dayKey(1765990799000LL) == "2025-12-17", "ก่อนเที่ยงคืนไทย 1 วินาที");
  CHECK(fmtThai(1765990800000LL) == "18/12/2568 00:00 น.", "เวลาไทยในข้อความ LINE (พ.ศ.)");
  CHECK(fmtDuration(75) == "1 นาที 15 วินาที" && fmtDuration(3720) == "1 ชม. 2 นาที", "รูปแบบระยะเวลา");
  {
    size_t m = 0; for (size_t p = 0; (p = std::string(LINE_ROOT_CA).find("BEGIN CERTIFICATE", p)) != std::string::npos; p++) m++;
    CHECK(m == 8 && LINE_INSECURE_TLS == 0, "Root CA สำหรับ api.line.me (8 ราย) + ตรวจใบรับรอง");
  }

  std::printf("\nHTTP requests to emulator: %d\n", (int)sim::http_requests);
  std::printf("%d/%d checks passed\n", checks - fails, checks);
  return fails ? 1 : 0;
}
