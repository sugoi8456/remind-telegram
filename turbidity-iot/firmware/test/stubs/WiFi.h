#pragma once
#include "Arduino.h"
#define WL_CONNECTED 3
#define WL_DISCONNECTED 6
#define WIFI_STA 1
struct IPAddress {
  uint8_t b[4] = {192, 168, 1, 77};
  IPAddress() {}
  IPAddress(uint8_t a, uint8_t c, uint8_t d, uint8_t e) { b[0] = a; b[1] = c; b[2] = d; b[3] = e; }
  String toString() const { char t[16]; std::snprintf(t, sizeof(t), "%u.%u.%u.%u", b[0], b[1], b[2], b[3]); return String(t); }
};
class WiFiClient { public: virtual ~WiFiClient() {} };
struct WiFiClass {
  int st = WL_CONNECTED;
  int status() { return st; }
  IPAddress localIP() { return IPAddress(); }
  int RSSI() { return -58; }
  bool disconnect() { return true; }
  int begin(const char*, const char*) { return st; }
  bool mode(int) { return true; }
  bool setAutoReconnect(bool) { return true; }
  bool setSleep(bool) { return true; }
};
extern WiFiClass WiFi;
