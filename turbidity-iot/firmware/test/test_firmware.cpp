// คอมไพล์ turbidity_valve.ino ทั้งไฟล์กับ API จำลองของ ESP32 + ArduinoJson ตัวจริง
// แล้วเดินระบบจำลอง: เซ็นเซอร์ → รีเลย์ → ส่งข้อมูลเข้าเซิร์ฟเวอร์จำลอง → รับค่าตั้ง/ack
//   g++ -std=c++17 -Wall -Wextra -Istubs -Ivendor -I../turbidity_valve test_firmware.cpp -o test_firmware && ./test_firmware
#define ARDUINOJSON_ENABLE_ARDUINO_STRING 1
#include <Arduino.h>
#include <functional>

namespace sim {
uint32_t now_ms = 1;
std::map<int, int> pin_level, pin_mode;
std::vector<std::pair<int, int>> writes;
uint32_t adc_mv = 0;
bool quiet = true;
std::map<std::string, double> nvs;
bool last_secure = false;
std::function<int(const std::string&, const std::string&, const std::string&, std::string&)> server;
}
HardwareSerial Serial;
#include <WiFi.h>
WiFiClass WiFi;
#include <WiFiUdp.h>
namespace sim {
std::function<void(const IPAddress&, uint16_t, const std::string&, std::deque<UdpReply>&)> udp_responder;
int udp_sent = 0;
}

#include "../turbidity_valve/turbidity_valve.ino"

static int fails = 0, checks = 0;
#define CHECK(cond, msg) do { checks++; if (!(cond)) { fails++; std::printf("  FAIL: %s (line %d)\n", msg, __LINE__); } } while (0)

// แรงดันที่ขาเซ็นเซอร์ → มิลลิโวลต์ที่ขา ADC (ผ่านวงจรแบ่งแรงดัน)
static uint32_t mvFor(float sensorV) { return (uint32_t)(sensorV / DIVIDER_RATIO * 1000.0f + 0.5f); }
static void runSeconds(double sec) {
  uint32_t end = sim::now_ms + (uint32_t)(sec * 1000);
  while ((int32_t)(sim::now_ms - end) < 0) loop();     // loop() มี delay(5) → เวลาเดิน
}
static bool relayOn() { return sim::pin_level[PIN_RELAY] == (RELAY_ACTIVE_HIGH ? HIGH : LOW); }

struct Server {
  int code = 200;
  double threshold = 100; int openDelay = 10, closeDelay = 10, maxOpen = 30; double clean = 4.2;
  std::string mode = "auto";
  uint32_t ack = 0;
  std::vector<std::string> eventTypes;
  JsonDocument last;
  int calls = 0;
  std::string lastKey, lastUrl;
};
static Server srv;

int main() {
  sim::server = [](const std::string& url, const std::string& key, const std::string& body, std::string& resp) {
    srv.calls++; srv.lastKey = key; srv.lastUrl = url;
    if (srv.code != 200) return srv.code;
    srv.last.clear();
    if (deserializeJson(srv.last, body)) return 400;
    for (JsonObject e : srv.last["events"].as<JsonArray>()) {
      uint32_t seq = e["seq"];
      if (seq > srv.ack) { srv.ack = seq; srv.eventTypes.push_back(e["type"].as<std::string>()); }
    }
    JsonDocument r;
    r["ack_seq"] = srv.ack;
    JsonObject c = r["config"].to<JsonObject>();
    c["threshold_ntu"] = srv.threshold; c["open_delay_s"] = srv.openDelay; c["close_delay_s"] = srv.closeDelay;
    c["max_open_s"] = srv.maxOpen; c["clean_voltage"] = srv.clean; c["mode"] = srv.mode;
    serializeJson(r, resp);
    return 200;
  };

  std::printf("[1] บูต: รีเลย์ต้องไม่ทำงาน\n");
  sim::adc_mv = mvFor(3.0f);                               // น้ำขุ่น ~1500 NTU
  setup();
  CHECK(sim::pin_mode[PIN_RELAY] == OUTPUT, "ขารีเลย์เป็น OUTPUT");
  CHECK(!relayOn(), "บูตแล้ววาล์วปิด");
  CHECK(gSet.thresholdNtu == DEFAULT_THRESHOLD_NTU && gSet.mode == tv::Mode::Auto, "โหลดค่าเริ่มต้น");
  CHECK(DEFAULT_THRESHOLD_NTU == 100.0f, "ค่ามาตรฐานเริ่มต้น 100 NTU");
  CHECK(DEFAULT_OPEN_DELAY_S == 10 && DEFAULT_CLOSE_DELAY_S == 10 && DEFAULT_MAX_OPEN_S == 30, "เวลาเริ่มต้น เปิด 10 / ปิด 10 / เปิดนานสุด 30 วิ");

  std::printf("[2] น้ำขุ่น 20 วินาที\n");
  runSeconds(20);
  CHECK(!relayOn(), "น้ำขุ่น วาล์วปิด");
  CHECK(gSnap.ntu > 100 && !gSnap.sensorFault, "น้ำขุ่น NTU เกินมาตรฐาน ไม่มี fault");

  std::printf("[2b] HMAC-SHA256 ตรงกับมาตรฐาน (RFC 4231) และกับ Node.js crypto\n");
  {
    uint8_t h[32]; char hex[65];
    aqd::hmacSha256("Jefe", "what do ya want for nothing?", h); aqd::toHex(h, 32, hex);
    CHECK(strcmp(hex, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843") == 0, "RFC 4231 test case 2");
    std::string longKey(100, 'k');
    aqd::hmacSha256(longKey.c_str(), "AQG1|x|1", h); aqd::toHex(h, 32, hex);
    CHECK(strcmp(hex, "7d4ff7aa6efa318db9f2c0b91fa5427768e4a31ae7c0be7caaff973df90bae82") == 0, "คีย์ยาวกว่า 64 ไบต์");
    const char* nonce = "00112233445566778899aabbccddeeff";
    const char* good = "AQG1 SERVER 3000 9dda7e9368419bb3120241207e0260de983986a4cbbf64c76d6580e4109abe0f";
    CHECK(aqd::parseReply(good, nonce, "test-key-for-vector") == 3000, "รับคำตอบที่เซิร์ฟเวอร์ Node เซ็นไว้");
    CHECK(aqd::parseReply(good, nonce, "other-key") == 0, "DEVICE_KEY ต่าง → ปฏิเสธ");
    CHECK(aqd::parseReply(good, "ffffffffffffffffffffffffffffffff", "test-key-for-vector") == 0, "nonce เก่า (replay) → ปฏิเสธ");
    CHECK(aqd::parseReply("AQG1 SERVER 3001 9dda7e9368419bb3120241207e0260de983986a4cbbf64c76d6580e4109abe0f", nonce, "test-key-for-vector") == 0, "แก้พอร์ต → ปฏิเสธ");
    CHECK(aqd::parseReply("AQG1 SERVER 99999 x", nonce, "k") == 0 && aqd::parseReply("hello", nonce, "k") == 0, "ข้อความผิดรูป → ปฏิเสธ");
    CHECK(aqd::isAuto("auto") && aqd::isAuto("AUTO") && aqd::isAuto("") && !aqd::isAuto("http://x") && !aqd::isAuto("autox"), "isAuto");
  }

  std::printf("[2c] ค้นหาเซิร์ฟเวอร์อัตโนมัติ (SERVER_URL \"auto\")\n");
  CHECK(kAutoServer && gServerUrl.length() == 0, "ค่าเริ่มต้นเป็น auto ยังไม่มี URL");
  std::string seenReq; uint16_t seenPort = 0; bool seenBroadcast = false;
  auto responder = [&](const char* key, uint8_t lastOctet) {
    return [&, key, lastOctet](const IPAddress& dst, uint16_t port, const std::string& req, std::deque<sim::UdpReply>& q) {
      seenReq = req; seenPort = port; seenBroadcast = dst.b[0] == 255 && dst.b[3] == 255;
      if (req.rfind("AQG1 DISCOVER ", 0) != 0) return;
      std::string nonce = req.substr(14);
      char msg[80]; std::snprintf(msg, sizeof(msg), "AQG1|%s|3000", nonce.c_str());
      uint8_t h[32]; char hex[65]; aqd::hmacSha256(key, msg, h); aqd::toHex(h, 32, hex);
      q.push_back({"AQG1 SERVER 3000 " + std::string(hex), IPAddress(192, 168, 1, lastOctet)});
    };
  };
  sim::udp_responder = responder("wrong-key-from-another-server", 66);
  CHECK(!discoverServer() && gServerUrl.length() == 0, "เซิร์ฟเวอร์ที่ DEVICE_KEY ไม่ตรง → ไม่ใช้");
  CHECK(sim::udp_sent == 3, "ลอง broadcast 3 ครั้ง");
  CHECK(seenBroadcast && seenPort == DISCOVERY_PORT && seenReq.size() == 14 + 32, "broadcast พอร์ต 41234 พร้อม nonce 32 hex");
  sim::udp_responder = responder(DEVICE_KEY, 20);
  CHECK(discoverServer(), "พบเซิร์ฟเวอร์");
  CHECK(std::string(gServerUrl.c_str()) == "http://192.168.1.20:3000", "ตั้ง URL จาก IP ผู้ตอบ + พอร์ต");

  std::printf("[3] ส่งข้อมูลเข้าเซิร์ฟเวอร์\n");
  sendTelemetry();
  CHECK(srv.calls == 1, "ส่ง 1 ครั้ง");
  CHECK(srv.lastKey == DEVICE_KEY, "ส่ง X-Device-Key");
  CHECK(srv.lastUrl == "http://192.168.1.20:3000/api/device/telemetry", "URL ถูกต้อง (จากการค้นหา)");
  CHECK(!sim::last_secure, "http:// ใช้การเชื่อมต่อธรรมดา");
  CHECK(srv.last["valve"] == 0 && srv.last["mode"] == "auto" && srv.last["fw"] == FW_VERSION, "ข้อมูลสถานะครบ");
  CHECK(srv.last["boot_id"].is<uint32_t>() && srv.last["events"].size() == 0, "boot_id และไม่มีเหตุการณ์");

  std::printf("[4] น้ำใส → รีเลย์ทำงานหลัง 10 วินาที\n");
  sim::adc_mv = mvFor(4.20f);                             // น้ำใส
  runSeconds(9);
  CHECK(!relayOn(), "9 วินาทียังไม่เปิด");
  runSeconds(3);
  CHECK(relayOn(), "เปิดวาล์ว");
  CHECK(gEventCount == 1 && strcmp(gEvents[0].type, "valve_open") == 0, "มีเหตุการณ์ valve_open ในคิว");

  std::printf("[5] เหตุการณ์ถูก ack แล้วออกจากคิว\n");
  sendTelemetry();
  CHECK(srv.eventTypes.size() == 1 && srv.eventTypes[0] == "valve_open", "เซิร์ฟเวอร์ได้รับ valve_open");
  CHECK(gEventCount == 0, "คิวว่างหลัง ack");
  CHECK(srv.last["valve"] == 1, "รายงานวาล์วเปิด");

  std::printf("[6] เซิร์ฟเวอร์ล่ม → เก็บเหตุการณ์ไว้ แล้วส่งซ้ำ\n");
  srv.code = -1;
  sim::adc_mv = mvFor(3.0f);                               // กลับมาขุ่น
  runSeconds(13);
  CHECK(!relayOn(), "น้ำขุ่น 10 วิ ปิดวาล์วเองได้แม้เซิร์ฟเวอร์ล่ม");
  sendTelemetry();
  CHECK(gEventCount == 1, "valve_close ยังค้างในคิว");
  srv.code = 200;
  sendTelemetry();
  CHECK(gEventCount == 0 && srv.eventTypes.back() == "valve_close", "ส่งซ้ำสำเร็จ");
  CHECK(srv.last["events"][0]["ms_ago"].as<uint32_t>() > 0, "มี ms_ago ให้เซิร์ฟเวอร์คำนวณเวลาจริง");

  std::printf("[7] รับค่าตั้งจากเว็บ + บันทึกลง NVS\n");
  srv.threshold = 250; srv.openDelay = 5; srv.closeDelay = 20;
  sendTelemetry();
  CHECK(gSet.thresholdNtu == 250 && gSet.openDelayS == 5 && gSet.closeDelayS == 20, "ค่าตั้งใหม่มีผล");
  CHECK(sim::nvs["thr"] == 250 && sim::nvs["od"] == 5, "บันทึกค่าลง NVS");

  std::printf("[8] สั่งเปิด/ปิดจากเว็บ\n");
  srv.mode = "open"; sendTelemetry(); runSeconds(1);
  CHECK(relayOn(), "บังคับเปิด");
  srv.mode = "close"; sendTelemetry(); runSeconds(1);
  CHECK(!relayOn(), "บังคับปิด");
  srv.mode = "bogus"; sendTelemetry();
  CHECK(gSet.mode == tv::Mode::Close, "โหมดผิดรูปแบบถูกละไว้");
  srv.mode = "auto"; sendTelemetry();

  std::printf("[9] ค่าตั้งผิดรูปถูกจำกัดช่วง\n");
  srv.openDelay = 0; srv.threshold = -10; sendTelemetry();
  CHECK(gSet.openDelayS == 1 && gSet.thresholdNtu == 0, "sanitize ค่าจากเซิร์ฟเวอร์");
  srv.openDelay = 10; srv.threshold = 100; sendTelemetry();

  std::printf("[10] เซ็นเซอร์หลุดระหว่างวาล์วเปิด\n");
  sim::adc_mv = mvFor(4.20f); runSeconds(13);
  CHECK(relayOn(), "เปิดอยู่");
  sim::adc_mv = 20; runSeconds(3);
  CHECK(!relayOn() && gSnap.sensorFault, "เซ็นเซอร์เสีย → ปิดวาล์ว");
  sendTelemetry();
  CHECK(srv.last["sensor_fault"] == true, "รายงาน sensor_fault");

  std::printf("[11] รีบูต: ค่าตั้งจาก NVS ยังอยู่ และกลับเป็นอัตโนมัติ\n");
  CHECK(sim::nvs["ver"] == 4, "บันทึกเวอร์ชันค่าตั้ง");
  gSet.mode = tv::Mode::Open;
  loadSettings();
  CHECK(gSet.thresholdNtu == 100 && gSet.mode == tv::Mode::Auto, "โหลด NVS + โหมดอัตโนมัติ");

  std::printf("[12] อัปเฟิร์มแวร์ใหม่ทับค่าตั้งเวอร์ชันเก่า → ล้างเป็นค่าเริ่มต้น\n");
  sim::nvs.clear(); sim::nvs["ver"] = 3; sim::nvs["thr"] = 4; sim::nvs["cd"] = 30; sim::nvs["mo"] = 900;
  loadSettings();
  CHECK(gSet.thresholdNtu == 100.0f && gSet.closeDelayS == 10 && gSet.maxOpenS == 30, "ค่าเก่า (ปิด 30 / เปิดนานสุด 900) ถูกล้าง ใช้ 10 / 30");
  CHECK(sim::nvs.count("thr") == 0 && sim::nvs["ver"] == 4, "NVS เหลือแค่เลขเวอร์ชัน");

  std::printf("[13] DEVICE_KEY ผิด (401) ไม่ทำให้ระบบค้าง\n");
  srv.code = 401; sendTelemetry(); srv.code = 200;
  CHECK(true, "ผ่าน");

  std::printf("[14] คอมปิด/IP เปลี่ยน: ต่อไม่ได้ 3 ครั้ง → ล้าง URL เพื่อค้นหาใหม่\n");
  srv.code = -1;
  sendTelemetry(); sendTelemetry();
  CHECK(gServerUrl.length() > 0, "2 ครั้งยังใช้ URL เดิม");
  sendTelemetry();
  CHECK(gServerUrl.length() == 0, "ครั้งที่ 3 ล้าง URL");
  srv.code = 200;
  sim::udp_responder = responder(DEVICE_KEY, 35);
  CHECK(discoverServer() && std::string(gServerUrl.c_str()) == "http://192.168.1.35:3000", "พบเซิร์ฟเวอร์ที่ IP ใหม่");
  sendTelemetry();
  CHECK(srv.lastUrl == "http://192.168.1.35:3000/api/device/telemetry", "ส่งข้อมูลไป IP ใหม่");

  std::printf("\n%d/%d checks passed\n", checks - fails, checks);
  return fails ? 1 : 0;
}
