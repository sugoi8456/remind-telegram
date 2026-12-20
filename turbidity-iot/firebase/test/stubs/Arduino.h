// สตับ (จำลอง) API ของ Arduino-ESP32 สำหรับคอมไพล์/ทดสอบเฟิร์มแวร์รุ่น Firebase บนคอมพิวเตอร์
//   ปกติเวลาเป็นเวลาจำลอง (sim::now_ms) · คอมไพล์ด้วย -DSIM_REALTIME ให้ใช้เวลาจริง + thread จริง
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>
#include <cmath>
#include <string>
#include <vector>
#include <map>
#include <atomic>
#include <mutex>
#include <thread>
#include <chrono>

#define ESP_ARDUINO_VERSION_MAJOR 3
#define HIGH 1
#define LOW 0
#define OUTPUT 0x03
#define INPUT 0x01
typedef enum { ADC_0db, ADC_2_5db, ADC_6db, ADC_11db } adc_attenuation_t;

namespace sim {
extern std::atomic<uint32_t> now_ms;
extern std::map<int, int> pin_level;
extern std::atomic<uint32_t> adc_mv;     // ค่าที่ขา ADC "อ่านได้" (มิลลิโวลต์)
extern bool quiet;
extern std::recursive_mutex lock;
#ifdef SIM_REALTIME
inline uint32_t real_ms() {
  static const auto t0 = std::chrono::steady_clock::now();
  return (uint32_t)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count() + 1;
}
#endif
}

#ifdef SIM_REALTIME
inline uint32_t millis() { return sim::real_ms(); }
inline void delay(uint32_t ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }
#else
inline uint32_t millis() { return sim::now_ms; }
inline void delay(uint32_t ms) { sim::now_ms += ms; }
#endif
inline void delayMicroseconds(uint32_t) {}
inline void pinMode(int, int) {}
inline void digitalWrite(int pin, int v) { std::lock_guard<std::recursive_mutex> g(sim::lock); sim::pin_level[pin] = v; }
inline uint32_t analogReadMilliVolts(int) { return sim::adc_mv; }
inline void analogReadResolution(int) {}
inline void analogSetPinAttenuation(int, adc_attenuation_t) {}
inline uint32_t esp_random() { return (uint32_t)std::rand() * 2654435761u; }

inline size_t strlcpy(char* d, const char* s, size_t n) {
  size_t l = std::strlen(s); if (n) { size_t c = l < n - 1 ? l : n - 1; std::memcpy(d, s, c); d[c] = 0; } return l;
}

class String {
 public:
  String() {}
  String(const char* s) : s_(s ? s : "") {}
  String(const std::string& s) : s_(s) {}
  explicit String(int v) : s_(std::to_string(v)) {}
  explicit String(unsigned v) : s_(std::to_string(v)) {}
  const char* c_str() const { return s_.c_str(); }
  unsigned int length() const { return (unsigned)s_.size(); }
  bool concat(const char* s) { s_ += s; return true; }
  bool concat(const char* s, unsigned int n) { s_.append(s, n); return true; }
  bool concat(char c) { s_ += c; return true; }
  String& operator+=(const char* s) { s_ += s; return *this; }
  String& operator+=(const String& s) { s_ += s.s_; return *this; }
  String& operator+=(char c) { s_ += c; return *this; }
  bool startsWith(const char* p) const { return s_.rfind(p, 0) == 0; }
  bool startsWith(const String& p) const { return startsWith(p.c_str()); }
  bool endsWith(const char* p) const { size_t n = std::strlen(p); return s_.size() >= n && s_.compare(s_.size() - n, n, p) == 0; }
  int indexOf(const char* p) const { size_t i = s_.find(p); return i == std::string::npos ? -1 : (int)i; }
  int indexOf(char c, unsigned from = 0) const { size_t i = s_.find(c, from); return i == std::string::npos ? -1 : (int)i; }
  String substring(unsigned from) const { return from >= s_.size() ? String() : String(s_.substr(from)); }
  String substring(unsigned from, unsigned to) const { if (to > s_.size()) to = s_.size(); return from >= to ? String() : String(s_.substr(from, to - from)); }
  bool operator==(const char* o) const { return s_ == o; }
  bool operator==(const String& o) const { return s_ == o.s_; }
  bool operator!=(const String& o) const { return s_ != o.s_; }
  friend String operator+(const String& a, const char* b) { return String(a.s_ + b); }
  friend String operator+(const String& a, const String& b) { return String(a.s_ + b.s_); }
  char operator[](unsigned i) const { return s_[i]; }
  bool reserve(unsigned n) { s_.reserve(n); return true; }
  const std::string& std() const { return s_; }
 private:
  std::string s_;
};

struct HardwareSerial {
  void begin(unsigned long) {}
  int printf(const char* f, ...) __attribute__((format(printf, 2, 3))) {
    if (sim::quiet) { return 0; }
    va_list a; va_start(a, f); int r = std::vprintf(f, a); va_end(a); std::fflush(stdout); return r;
  }
  void println(const char* s = "") { if (!sim::quiet) { std::printf("%s\n", s); std::fflush(stdout); } }
  void print(const char* s) { if (!sim::quiet) std::printf("%s", s); }
};
extern HardwareSerial Serial;

// FreeRTOS: critical section = recursive mutex, task = std::thread (โหมดเวลาจริง)
typedef struct { int dummy; } portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED {0}
#define portENTER_CRITICAL(m) ((void)(m), sim::lock.lock())
#define portEXIT_CRITICAL(m) ((void)(m), sim::lock.unlock())
typedef void (*TaskFunction_t)(void*);
typedef void* TaskHandle_t;
#define pdMS_TO_TICKS(ms) (ms)
#ifdef SIM_REALTIME
inline int xTaskCreatePinnedToCore(TaskFunction_t f, const char*, uint32_t, void* a, unsigned, TaskHandle_t*, int) {
  std::thread(f, a).detach(); return 1;
}
inline void vTaskDelay(uint32_t t) { std::this_thread::sleep_for(std::chrono::milliseconds(t)); }
#else
inline int xTaskCreatePinnedToCore(TaskFunction_t, const char*, uint32_t, void*, unsigned, TaskHandle_t*, int) { return 1; }
inline void vTaskDelay(uint32_t t) { sim::now_ms += t; }
#endif
