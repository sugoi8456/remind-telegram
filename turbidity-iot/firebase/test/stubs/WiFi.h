#pragma once
#include "Arduino.h"
#define WL_CONNECTED 3
#define WL_DISCONNECTED 6
#define WIFI_STA 1
struct IPAddress { String toString() const { return String("192.168.1.77"); } };
class WiFiClient { public: virtual ~WiFiClient() {} void stop() {} };
struct WiFiClass {
  std::atomic<int> st{WL_CONNECTED};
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
