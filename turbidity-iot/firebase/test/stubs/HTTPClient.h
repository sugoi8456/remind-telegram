// HTTPClient จำลองที่ "ส่งจริง" ผ่าน socket ไปยัง http://127.0.0.1 (Firebase Emulator)
// ใช้ทดสอบเฟิร์มแวร์รุ่น Firebase บนคอมพิวเตอร์ — รองรับเฉพาะ http:// (ของจริงบนบอร์ดใช้ https + Root CA)
#pragma once
#include "WiFiClientSecure.h"
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <netdb.h>
#include <unistd.h>
#include <sys/time.h>

namespace sim {
extern std::atomic<bool> net_down;          // จำลองอินเทอร์เน็ตล่ม
extern std::atomic<int> http_requests;
extern std::string last_secure_cert;        // CA ที่เฟิร์มแวร์ตั้งไว้ล่าสุด (ตรวจว่าใช้ Root CA)

// ส่ง HTTP/1.1 แบบง่าย คืน status code (<0 = เชื่อมต่อไม่ได้)
inline int http_raw(const std::string& method, const std::string& url, const std::vector<std::pair<std::string, std::string>>& headers,
                    const std::string& body, std::string& resp) {
  resp.clear();
  if (net_down) return -1;
  http_requests++;
  if (url.rfind("http://", 0) != 0) return -1;
  std::string rest = url.substr(7);
  size_t slash = rest.find('/');
  std::string hostport = rest.substr(0, slash), target = slash == std::string::npos ? "/" : rest.substr(slash);
  std::string host = hostport; int port = 80;
  size_t colon = hostport.find(':');
  if (colon != std::string::npos) { host = hostport.substr(0, colon); port = std::atoi(hostport.c_str() + colon + 1); }
  int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) return -1;
  timeval tv{10, 0};
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons(port);
  if (inet_pton(AF_INET, host == "localhost" ? "127.0.0.1" : host.c_str(), &a.sin_addr) != 1 ||
      ::connect(fd, (sockaddr*)&a, sizeof a) != 0) { ::close(fd); return -1; }
  std::string req = method + " " + target + " HTTP/1.1\r\nHost: " + hostport + "\r\nConnection: close\r\n";
  for (auto& h : headers) req += h.first + ": " + h.second + "\r\n";
  if (method != "GET") req += "Content-Length: " + std::to_string(body.size()) + "\r\n";
  req += "\r\n" + body;
  size_t off = 0;
  while (off < req.size()) { ssize_t n = ::send(fd, req.data() + off, req.size() - off, 0); if (n <= 0) { ::close(fd); return -1; } off += n; }
  std::string raw; char buf[8192];
  for (;;) { ssize_t n = ::recv(fd, buf, sizeof buf, 0); if (n <= 0) break; raw.append(buf, n); }
  ::close(fd);
  size_t he = raw.find("\r\n\r\n");
  if (raw.size() < 12 || he == std::string::npos) return -1;
  int code = std::atoi(raw.c_str() + 9);
  std::string head = raw.substr(0, he), data = raw.substr(he + 4);
  std::string lower = head; for (auto& c : lower) c = (char)std::tolower(c);
  if (lower.find("transfer-encoding: chunked") != std::string::npos) {
    std::string out; size_t p = 0;
    for (;;) {
      size_t e = data.find("\r\n", p); if (e == std::string::npos) break;
      size_t len = std::strtoul(data.substr(p, e - p).c_str(), nullptr, 16);
      if (len == 0) break;
      out += data.substr(e + 2, len); p = e + 2 + len + 2;
    }
    data = out;
  }
  resp = data;
  return code;
}
}

class HTTPClient {
 public:
  bool begin(WiFiClient& c, const String& url) {
    url_ = url.c_str(); headers_.clear();
    if (auto* s = dynamic_cast<WiFiClientSecure*>(&c)) sim::last_secure_cert = s->cert ? s->cert : (s->insecure ? "INSECURE" : "");
    return url.startsWith("http://") || url.startsWith("https://");
  }
  void setTimeout(uint16_t) {}
  void setConnectTimeout(int32_t) {}
  void setReuse(bool) {}
  void addHeader(const String& k, const String& v) { headers_.push_back({k.c_str(), v.c_str()}); }
  int GET() { return send("GET", ""); }
  int POST(const String& body) { return send("POST", body.c_str()); }
  int PUT(const String& body) { return send("PUT", body.c_str()); }
  int sendRequest(const char* m, const String& body) { return send(m, body.c_str()); }
  String getString() { return String(resp_); }
  void end() {}
  static String errorToString(int) { return String("connection refused"); }
 private:
  int send(const std::string& m, const std::string& body) { return sim::http_raw(m, url_, headers_, body, resp_); }
  std::string url_, resp_;
  std::vector<std::pair<std::string, std::string>> headers_;
};
