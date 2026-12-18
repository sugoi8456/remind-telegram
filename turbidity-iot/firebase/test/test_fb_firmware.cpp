// ทดสอบเฟิร์มแวร์รุ่น Firebase ทั้งไฟล์ (aquaguard_firebase.ino) กับ Firebase Emulator ตัวจริง
// (Auth :9099 + Realtime Database :9000 · โปรเจกต์ demo-aquaguard · กฎจาก firebase/database.rules.json)
//   เวลาเป็นเวลาจำลอง (เดินเร็วกว่าจริง) แต่ HTTP ทุกคำขอส่งจริงเข้า emulator
//   รันผ่าน: node firebase/test/run-tests.js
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

int main() {
  std::string out;
  // เริ่มจากฐานข้อมูล/บัญชีว่าง
  if (raw("DELETE", "http://127.0.0.1:9099/emulator/v1/projects/demo-aquaguard/accounts", "", out) < 0) {
    std::printf("Firebase Emulator ไม่ทำงาน (ต้องเปิด Auth :9099 + Database :9000)\n"); return 2;
  }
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

  std::printf("[11] รหัสผ่านบอร์ดผิด → แจ้งสาเหตุ ไม่ค้าง\n");
  FirebaseRtdb bad;
  bad.begin(FIREBASE_DATABASE_URL, FIREBASE_API_KEY, "esp32-turbidity-01@aquaguard.example.com", "wrong-password");
  CHECK(!bad.ensureAuth() && bad.lastError().indexOf("INVALID") >= 0, "ล็อกอินไม่ผ่านพร้อมข้อความ");
  String r; CHECK(bad.get("/devices/esp32-turbidity-01/ctrl", &r) < 0, "ยังไม่ล็อกอินไม่ส่งคำขอ");

  std::printf("[12] Root CA สำหรับ HTTPS จริง\n");
  CHECK(std::string(FIREBASE_ROOT_CA).find("BEGIN CERTIFICATE") != std::string::npos, "มีใบรับรองราก");
  size_t n = 0; for (size_t p = 0; (p = std::string(FIREBASE_ROOT_CA).find("BEGIN CERTIFICATE", p)) != std::string::npos; p++) n++;
  CHECK(n == 3, "GTS Root R1/R3/R4");
  CHECK(FIREBASE_INSECURE_TLS == 0, "ค่าเริ่มต้นตรวจใบรับรอง");
  CHECK(dayKey(1765990800000LL) == "2025-12-18", "วันที่ตามเวลาไทย (เที่ยงคืน UTC+7)");
  CHECK(dayKey(1765990799000LL) == "2025-12-17", "ก่อนเที่ยงคืนไทย 1 วินาที");

  std::printf("\nHTTP requests to emulator: %d\n", (int)sim::http_requests);
  std::printf("%d/%d checks passed\n", checks - fails, checks);
  return fails ? 1 : 0;
}
