// สตับ (จำลอง) API ของ Arduino-ESP32 สำหรับคอมไพล์/ทดสอบเฟิร์มแวร์บนคอมพิวเตอร์เท่านั้น
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cstdarg>
#include <cmath>
#include <string>
#include <vector>
#include <map>

#define ESP_ARDUINO_VERSION_MAJOR 3
#define HIGH 1
#define LOW 0
#define OUTPUT 0x03
#define INPUT 0x01
typedef enum { ADC_0db, ADC_2_5db, ADC_6db, ADC_11db } adc_attenuation_t;

namespace sim {
extern uint32_t now_ms;
extern std::map<int, int> pin_level;
extern std::map<int, int> pin_mode;
extern std::vector<std::pair<int,int>> writes;
extern uint32_t adc_mv;               // ค่าที่ขา ADC "อ่านได้" (มิลลิโวลต์)
extern bool quiet;
}

inline uint32_t millis() { return sim::now_ms; }
inline void delay(uint32_t ms) { sim::now_ms += ms; }
inline void delayMicroseconds(uint32_t) {}
inline void pinMode(int pin, int mode) { sim::pin_mode[pin] = mode; }
inline void digitalWrite(int pin, int v) { sim::pin_level[pin] = v; sim::writes.push_back({pin, v}); }
inline uint32_t analogReadMilliVolts(int) { return sim::adc_mv; }
inline void analogReadResolution(int) {}
inline void analogSetPinAttenuation(int, adc_attenuation_t) {}
inline uint32_t esp_random() { return 0x9abcdef1u; }

inline size_t strlcpy(char* d, const char* s, size_t n) {
  size_t l = std::strlen(s); if (n) { size_t c = l < n - 1 ? l : n - 1; std::memcpy(d, s, c); d[c] = 0; } return l;
}

class String {
 public:
  String() {}
  String(const char* s) : s_(s ? s : "") {}
  String(const std::string& s) : s_(s) {}
  const char* c_str() const { return s_.c_str(); }
  unsigned int length() const { return (unsigned)s_.size(); }
  bool concat(const char* s) { s_ += s; return true; }
  bool concat(const char* s, unsigned int n) { s_.append(s, n); return true; }
  bool concat(char c) { s_ += c; return true; }
  String& operator+=(const char* s) { s_ += s; return *this; }
  String& operator+=(char c) { s_ += c; return *this; }
  bool startsWith(const char* p) const { return s_.rfind(p, 0) == 0; }
  bool startsWith(const String& p) const { return startsWith(p.c_str()); }
  bool operator==(const char* o) const { return s_ == o; }
  friend String operator+(const String& a, const char* b) { return String(a.s_ + b); }
  friend String operator+(const String& a, const String& b) { return String(a.s_ + b.s_); }
  char operator[](unsigned i) const { return s_[i]; }
  bool reserve(unsigned n) { s_.reserve(n); return true; }
 private:
  std::string s_;
};

struct HardwareSerial {
  void begin(unsigned long) {}
  int printf(const char* f, ...) __attribute__((format(printf, 2, 3))) {
    if (sim::quiet) { return 0; }
    va_list a; va_start(a, f); int r = std::vprintf(f, a); va_end(a); return r;
  }
  void println(const char* s = "") { if (!sim::quiet) std::printf("%s\n", s); }
  void print(const char* s) { if (!sim::quiet) std::printf("%s", s); }
};
extern HardwareSerial Serial;

// FreeRTOS
typedef struct { int dummy; } portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED {0}
#define portENTER_CRITICAL(m) ((void)(m))
#define portEXIT_CRITICAL(m) ((void)(m))
typedef void (*TaskFunction_t)(void*);
typedef void* TaskHandle_t;
inline int xTaskCreatePinnedToCore(TaskFunction_t, const char*, uint32_t, void*, unsigned, TaskHandle_t*, int) { return 1; }
#define pdMS_TO_TICKS(ms) (ms)
inline void vTaskDelay(uint32_t t) { sim::now_ms += t; }
