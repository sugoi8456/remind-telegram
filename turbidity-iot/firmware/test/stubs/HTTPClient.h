#pragma once
#include "WiFiClientSecure.h"
#include <functional>
namespace sim {
// เซิร์ฟเวอร์จำลอง: รับ url, header, body → คืน (code, response)
extern std::function<int(const std::string& url, const std::string& key, const std::string& body, std::string& resp)> server;
extern bool last_secure;
}
class HTTPClient {
 public:
  bool begin(WiFiClient& c, const String& url) {
    url_ = url.c_str(); sim::last_secure = dynamic_cast<WiFiClientSecure*>(&c) != nullptr;
    return url.startsWith("http://") || url.startsWith("https://");
  }
  void setTimeout(uint16_t) {}
  void setConnectTimeout(int32_t) {}
  void addHeader(const String& k, const String& v) { if (std::string(k.c_str()) == "X-Device-Key") key_ = v.c_str(); }
  int POST(const String& body) { return sim::server(url_, key_, body.c_str(), resp_); }
  String getString() { return String(resp_); }
  void end() {}
  static String errorToString(int) { return String("connection refused"); }
 private:
  std::string url_, key_, resp_;
};
