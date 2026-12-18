// บอร์ด ESP32 จำลองแบบเวลาจริง (รันเฟิร์มแวร์รุ่น Firebase ทั้งไฟล์ 2 thread เหมือน core 0/1)
// ใช้ทดสอบหน้าเว็บ + Firebase Emulator แบบครบวงจร
//   แรงดันเซ็นเซอร์อ่านจากไฟล์ SENSOR_FILE (ตัวเลขโวลต์) · พิมพ์ "RELAY ON/OFF" เมื่อรีเลย์เปลี่ยน
#define ARDUINOJSON_ENABLE_ARDUINO_STRING 1
#define SIM_REALTIME 1
#include <Arduino.h>
#include <fstream>

namespace sim {
std::atomic<uint32_t> now_ms{1};
std::map<int, int> pin_level;
std::atomic<uint32_t> adc_mv{0};
bool quiet = false;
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

int main() {
  const char* f = std::getenv("SENSOR_FILE");
  auto readSensor = [f]() {
    std::ifstream in(f ? f : "sensor.txt"); double v = 4.2; if (in >> v) sim::adc_mv = (uint32_t)(v / DIVIDER_RATIO * 1000 + 0.5);
    std::ifstream n(std::string(f ? f : "sensor.txt") + ".net"); std::string s; sim::net_down = (n >> s) && s == "down";
  };
  readSensor();
  setup();
  std::thread([&] { for (;;) { readSensor(); std::this_thread::sleep_for(std::chrono::milliseconds(200)); } }).detach();
  std::thread([] {
    int last = -1;
    for (;;) {
      int on; { std::lock_guard<std::recursive_mutex> g(sim::lock); on = sim::pin_level[PIN_RELAY] == (RELAY_ACTIVE_HIGH ? HIGH : LOW); }
      if (on != last) { std::printf("RELAY %s\n", on ? "ON" : "OFF"); std::fflush(stdout); last = on; }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
  }).detach();
  for (;;) loop();
}
