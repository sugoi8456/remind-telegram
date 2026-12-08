#pragma once
#include "WiFi.h"
class WiFiClientSecure : public WiFiClient {
 public:
  void setInsecure() { insecure = true; }
  void setCACert(const char* ca) { cert = ca; }
  bool insecure = false; const char* cert = nullptr;
};
