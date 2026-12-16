// สตับ WiFiUDP: ส่งแพ็กเก็ตไปให้ sim::udp_responder แล้วคืนคำตอบให้ parsePacket/read
#pragma once
#include "WiFi.h"
#include <deque>
#include <functional>
namespace sim {
struct UdpReply { std::string data; IPAddress from; };
// รับ (ปลายทาง, พอร์ต, ข้อมูล) → เติมคำตอบลงคิว
extern std::function<void(const IPAddress&, uint16_t, const std::string&, std::deque<UdpReply>&)> udp_responder;
extern int udp_sent;
}
class WiFiUDP {
 public:
  uint8_t begin(uint16_t) { open_ = true; return 1; }
  void stop() { open_ = false; q_.clear(); }
  int beginPacket(IPAddress ip, uint16_t port) { dst_ = ip; port_ = port; out_.clear(); return 1; }
  size_t write(const uint8_t* d, size_t n) { out_.append((const char*)d, n); return n; }
  int endPacket() {
    sim::udp_sent++;
    if (sim::udp_responder) sim::udp_responder(dst_, port_, out_, q_);
    return 1;
  }
  int parsePacket() {
    if (cur_.empty() && !q_.empty()) { cur_ = q_.front().data; from_ = q_.front().from; q_.pop_front(); return (int)cur_.size(); }
    return 0;
  }
  int read(uint8_t* buf, size_t n) { size_t c = cur_.size() < n ? cur_.size() : n; std::memcpy(buf, cur_.data(), c); cur_.clear(); return (int)c; }
  IPAddress remoteIP() { return from_; }
 private:
  bool open_ = false; IPAddress dst_, from_; uint16_t port_ = 0; std::string out_, cur_; std::deque<sim::UdpReply> q_;
};
