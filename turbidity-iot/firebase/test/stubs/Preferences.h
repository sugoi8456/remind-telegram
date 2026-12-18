#pragma once
#include "Arduino.h"
namespace sim { extern std::map<std::string, double> nvs; }
class Preferences {
 public:
  bool begin(const char*, bool) { return true; }
  void end() {}
  float getFloat(const char* k, float d) { auto i = sim::nvs.find(k); return i == sim::nvs.end() ? d : (float)i->second; }
  uint32_t getUInt(const char* k, uint32_t d) { auto i = sim::nvs.find(k); return i == sim::nvs.end() ? d : (uint32_t)i->second; }
  size_t putFloat(const char* k, float v) { sim::nvs[k] = v; return 4; }
  size_t putUInt(const char* k, uint32_t v) { sim::nvs[k] = v; return 4; }
  bool clear() { sim::nvs.clear(); return true; }
};
