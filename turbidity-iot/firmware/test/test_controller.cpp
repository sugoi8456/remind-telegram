// ทดสอบตรรกะควบคุมวาล์ว (controller.h) บนคอมพิวเตอร์ — ไม่ต้องมีบอร์ด
//   g++ -std=c++17 -Wall -Wextra -I../turbidity_valve test_controller.cpp -o test_controller && ./test_controller
#include <cstdio>
#include <string>
#include <vector>
#include "controller.h"

using namespace tv;

static int fails = 0, checks = 0;
#define CHECK(cond, msg) do { checks++; if (!(cond)) { fails++; std::printf("  FAIL: %s (line %d)\n", msg, __LINE__); } } while (0)

struct Ev { std::string type, reason; uint32_t at; };
static std::vector<Ev> events;
static uint32_t gNow = 0;
static void onEvent(void*, const char* t, const char* r, float) { events.push_back({t, r, gNow}); }

static Settings defaults() { return Settings{100.0f, 10, 10, 30, 4.2f, Mode::Auto}; }

// หาแรงดันที่ให้ค่า NTU ตามต้องการ (cleanV = 4.2)
static float voltFor(float ntu) {
  float lo = 2.5f, hi = 4.2f;
  for (int i = 0; i < 60; i++) { float m = (lo + hi) / 2; if (voltageToNtu(m, 4.2f) > ntu) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// เดินเวลาทีละ 500 ms (เหมือนบอร์ด) เป็นเวลา seconds วินาที
static void run(Controller& c, const Settings& s, float volt, double seconds) {
  int steps = (int)(seconds * 2 + 0.5);
  for (int i = 0; i < steps; i++) { gNow += 500; c.step(gNow, volt, s); }
}

static int count(const char* type) { int n = 0; for (auto& e : events) n += e.type == type; return n; }

static void reset() { events.clear(); gNow = 1000; }

int main() {
  const float CLEAR = voltFor(40), TURBID = voltFor(250);

  std::printf("[1] สมการแปลงค่า\n");
  CHECK(voltageToNtu(4.2f, 4.2f) == 0.0f, "น้ำสะอาด = 0 NTU");
  CHECK(voltageToNtu(2.5f, 4.2f) == 3000.0f, "2.5V = 3000 NTU");
  CHECK(voltageToNtu(4.0f, 4.0f) == 0.0f, "คาลิเบรตน้ำสะอาด 4.0V → 0 NTU");
  CHECK(voltageToNtu(3.5f, 4.2f) > 0 && voltageToNtu(3.5f, 4.2f) < 3000, "ค่ากลางอยู่ในช่วง");
  CHECK(voltageToNtu(3.6f, 4.2f) < voltageToNtu(3.4f, 4.2f), "แรงดันต่ำ = ขุ่นกว่า");

  std::printf("[2] น้ำขุ่น (> มาตรฐาน) ต่อเนื่อง 10 วินาที → เปิด\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, CLEAR, 5);
    CHECK(!c.valveOpen(), "น้ำใสไม่เปิด");
    run(c, s, TURBID, 9);
    CHECK(!c.valveOpen(), "ขุ่น 9 วินาทียังไม่เปิด");
    run(c, s, TURBID, 3.5);
    CHECK(c.valveOpen(), "ขุ่นเกิน 10 วินาที (+ ตัวกรอง) ต้องเปิด");
    CHECK(count("valve_open") == 1 && events.back().reason == "auto", "มีเหตุการณ์ valve_open/auto 1 ครั้ง"); }

  std::printf("[3] ขุ่นเป็นช่วงสั้น ๆ ไม่ต่อเนื่อง → ไม่เปิด\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, CLEAR, 5);
    for (int k = 0; k < 6; k++) { run(c, s, TURBID, 7); run(c, s, CLEAR, 3); }
    CHECK(!c.valveOpen(), "ขุ่น 7 วิ สลับใส 3 วิ ต้องไม่เปิด");
    CHECK(count("valve_open") == 0, "ไม่มีเหตุการณ์เปิด"); }

  std::printf("[4] ค่ากระโดดจุดเดียว (สัญญาณรบกวน) ถูกตัดด้วย median filter\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, CLEAR, 5);
    for (int k = 0; k < 40; k++) { gNow += 500; c.step(gNow, k % 5 == 0 ? TURBID : CLEAR, s); }
    CHECK(!c.valveOpen(), "ค่ากระโดด 1 ใน 5 ไม่ทำให้เปิด");
    CHECK(c.aboveForS(gNow) == 0, "ไม่นับเวลาขุ่น"); }

  std::printf("[5] น้ำใส (≤ มาตรฐาน) ต่อเนื่อง 10 วินาที → ปิด\n");
  { reset(); Controller c(onEvent); Settings s = defaults(); s.maxOpenS = 0;
    run(c, s, TURBID, 12);
    CHECK(c.valveOpen(), "เปิดแล้ว");
    run(c, s, CLEAR, 9);
    CHECK(c.valveOpen(), "ใส 9 วินาทียังไม่ปิด");
    run(c, s, CLEAR, 3);
    CHECK(!c.valveOpen(), "ใสครบ 10 วินาทีต้องปิด");
    CHECK(count("valve_close") == 1 && events.back().reason == "auto", "มีเหตุการณ์ปิด/auto 1 ครั้ง"); }

  std::printf("[6] ระหว่างรอปิด ถ้ากลับมาขุ่นอีก → นับใหม่\n");
  { reset(); Controller c(onEvent); Settings s = defaults(); s.maxOpenS = 0;
    run(c, s, TURBID, 12);
    run(c, s, CLEAR, 7);
    run(c, s, TURBID, 3);
    run(c, s, CLEAR, 7);
    CHECK(c.valveOpen(), "ยังไม่ใสครบ 10 วิต่อเนื่อง ต้องยังเปิด");
    run(c, s, CLEAR, 5);
    CHECK(!c.valveOpen(), "ใสครบ 10 วิต่อเนื่องแล้วปิด"); }

  std::printf("[7] เปิดครบ max_open 30 วิ → ปิด แล้ววัดความขุ่นใหม่ตามหลักการเดิม\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, TURBID, 12);
    CHECK(c.valveOpen(), "เปิดแล้ว");
    run(c, s, TURBID, 28);
    CHECK(c.valveOpen(), "เปิด 29.5 วิ ยังไม่ครบ 30");
    run(c, s, TURBID, 3);
    CHECK(!c.valveOpen() && c.maxOpenLock(), "ครบ 30 วิ ปิด และเข้าสถานะวัดใหม่");
    CHECK(count("max_open") == 1 && count("valve_close") == 1, "แจ้ง max_open + valve_close");
    CHECK(c.aboveForS(gNow) <= 3, "ตัวนับเวลาขุ่นเริ่มนับใหม่หลังปิด");
    run(c, s, TURBID, 7);
    CHECK(!c.valveOpen() && count("valve_open") == 1, "วัดใหม่ยังไม่ครบ 10 วิ ยังไม่เปิด");
    run(c, s, TURBID, 4);
    CHECK(c.valveOpen() && count("valve_open") == 2 && !c.maxOpenLock(), "ยังขุ่นครบ 10 วิ → เปิดรอบใหม่");
    run(c, s, TURBID, 31);
    CHECK(!c.valveOpen() && count("max_open") == 2, "รอบที่ 2 เปิดครบ 30 วิ ปิดอีกครั้ง");
    run(c, s, CLEAR, 12);
    CHECK(!c.valveOpen() && !c.maxOpenLock() && count("valve_open") == 2, "วัดใหม่แล้วน้ำใส → ปิดค้าง จบรอบ");
    run(c, s, CLEAR, 60);
    CHECK(!c.valveOpen(), "น้ำใสต่อไป วาล์วยังปิด"); }

  std::printf("[7b] หลังครบเวลาเปิด ขุ่นสลับใสสั้น ๆ → ไม่เปิดซ้ำ\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, TURBID, 12); run(c, s, TURBID, 31);
    CHECK(!c.valveOpen() && count("max_open") == 1, "ปิดเพราะครบ 30 วิ");
    run(c, s, CLEAR, 3); run(c, s, TURBID, 7); run(c, s, CLEAR, 3); run(c, s, TURBID, 7);
    CHECK(!c.valveOpen() && count("valve_open") == 1, "ขุ่นไม่ต่อเนื่องครบ 10 วิ ไม่เปิด");
    run(c, s, TURBID, 5);                                // + ~1.5 วิ ของ median filter หลังเปลี่ยนจากใส
    CHECK(c.valveOpen(), "ขุ่นต่อเนื่องครบ 10 วิ เปิด"); }

  std::printf("[8] เซ็นเซอร์หลุด → ปิดวาล์ว, กลับมาปกติ → แจ้ง\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, TURBID, 12);
    CHECK(c.valveOpen(), "เปิดอยู่");
    gNow += 500; c.step(gNow, 0.05f, s);
    CHECK(!c.sensorFault() && c.valveOpen(), "ผิดปกติแค่ 1 รอบยังไม่ถือว่าเสีย (debounce)");
    run(c, s, 0.05f, 3);
    CHECK(c.sensorFault() && !c.valveOpen(), "เซ็นเซอร์เสีย → ปิดวาล์ว");
    CHECK(count("sensor_fault") == 1 && count("valve_close") == 1, "แจ้ง sensor_fault + valve_close");
    CHECK(!c.valveOpen(), "ไม่เปิดระหว่างเซ็นเซอร์เสีย");
    run(c, s, CLEAR, 3);
    CHECK(!c.sensorFault() && count("sensor_ok") == 1, "กลับมาปกติ แจ้ง sensor_ok");
    run(c, s, CLEAR, 5);
    CHECK(c.ntu() < 100, "ค่า NTU กลับมาถูกต้อง ไม่ค้างค่าเก่า"); }

  std::printf("[9] โหมดสั่งงานจากเว็บ\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    run(c, s, CLEAR, 5);
    s.mode = Mode::Open; run(c, s, CLEAR, 1);
    CHECK(c.valveOpen() && events.back().reason == "manual", "บังคับเปิดแม้น้ำใส");
    run(c, s, CLEAR, 2000);
    CHECK(c.valveOpen(), "บังคับเปิดไม่โดน max_open / ไม่ปิดเอง");
    s.mode = Mode::Close; run(c, s, TURBID, 60);
    CHECK(!c.valveOpen(), "บังคับปิดแม้น้ำขุ่น");
    s.mode = Mode::Auto; run(c, s, TURBID, 12);
    CHECK(c.valveOpen(), "กลับอัตโนมัติ แล้วทำงานตามค่าความขุ่น"); }

  std::printf("[10] เปลี่ยนค่ามาตรฐาน/เวลา ระหว่างทำงาน\n");
  { reset(); Controller c(onEvent); Settings s = defaults();
    s.thresholdNtu = 300; run(c, s, TURBID, 30);
    CHECK(!c.valveOpen(), "250 NTU ไม่เกินมาตรฐาน 300 (ถือว่าใส) ไม่เปิด");
    s.thresholdNtu = 200; s.openDelayS = 3; run(c, s, TURBID, 5);
    CHECK(c.valveOpen(), "ลดมาตรฐานเป็น 200 (250 ถือว่าขุ่น) และ delay 3 วิ → เปิด"); }

  std::printf("[11] sanitize ค่าตั้งผิดรูป\n");
  { Settings s{-5.0f, 0, 999999, 999999, 9.0f, Mode::Auto}; sanitize(s);
    CHECK(s.thresholdNtu == 0 && s.openDelayS == 1 && s.closeDelayS == 3600 && s.maxOpenS == 86400 && s.cleanVoltage == 5.0f, "ค่าถูกจำกัดช่วง");
    Mode m = Mode::Close; CHECK(!parseMode("xyz", m) && m == Mode::Close, "โหมดผิดไม่เปลี่ยนค่า");
    CHECK(parseMode("open", m) && m == Mode::Open, "อ่านโหมด open"); }

  std::printf("[12] millis() วนรอบ (หลังเปิดเครื่อง ~49.7 วัน)\n");
  { reset(); gNow = 0xFFFFFFFFu - 4000; Controller c(onEvent); Settings s = defaults();
    run(c, s, TURBID, 12);
    CHECK(c.valveOpen(), "เปิดได้ถูกต้องแม้เวลาข้ามจุดวนรอบ");
    run(c, s, CLEAR, 12);
    CHECK(!c.valveOpen(), "ปิดได้ถูกต้อง"); }

  std::printf("[13] ค่ามาตรฐาน 5.0 NTU (ค่าเริ่มต้นใหม่)\n");
  { reset(); Controller c(onEvent); Settings s = defaults(); s.thresholdNtu = 5.0f;
    run(c, s, 4.2f, 15);
    CHECK(!c.valveOpen(), "น้ำสะอาด 0 NTU (≤ 5) → วาล์วปิด");
    run(c, s, voltFor(4.0f), 15);
    CHECK(!c.valveOpen(), "4 NTU ยังอยู่ในมาตรฐาน → ไม่เปิด");
    run(c, s, voltFor(20.0f), 12);
    CHECK(c.valveOpen(), "20 NTU ต่อเนื่อง 10 วิ → เปิด");
    run(c, s, voltFor(2.0f), 12);
    CHECK(!c.valveOpen(), "กลับมาใส 2 NTU ต่อเนื่อง 10 วิ → ปิด"); }

  std::printf("\n%d/%d checks passed\n", checks - fails, checks);
  return fails ? 1 : 0;
}
