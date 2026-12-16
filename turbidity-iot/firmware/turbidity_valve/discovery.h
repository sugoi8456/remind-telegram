#pragma once
// =====================================================================
//  ค้นหาเซิร์ฟเวอร์อัตโนมัติในวง Wi-Fi เดียวกัน (SERVER_URL "auto")
//  ไม่ผูกกับฮาร์ดแวร์ — ทดสอบบนคอมพิวเตอร์ได้
//
//  บอร์ด → broadcast UDP พอร์ต 41234 : "AQG1 DISCOVER <nonce 32 hex>"
//  เซิร์ฟเวอร์ → ตอบกลับ               : "AQG1 SERVER <http port> <hmac 64 hex>"
//    hmac = HMAC-SHA256(DEVICE_KEY, "AQG1|<nonce>|<port>")
//  บอร์ดยอมรับเฉพาะเซิร์ฟเวอร์ที่รู้ DEVICE_KEY เดียวกัน → เครื่องอื่นในวงเดียวกัน
//  ปลอมเป็นเซิร์ฟเวอร์เพื่อขโมย DEVICE_KEY ไม่ได้ (บอร์ดไม่ส่งรหัสออกไปก่อนตรวจ)
// =====================================================================
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef DISCOVERY_PORT
#define DISCOVERY_PORT 41234
#endif

namespace aqd {

// ---------- SHA-256 / HMAC-SHA256 (FIPS 180-4, RFC 2104) ----------
struct Sha256 {
  uint32_t h[8];
  uint8_t  buf[64];
  uint64_t len = 0;
  size_t   n = 0;

  Sha256() {
    static const uint32_t iv[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                                   0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    memcpy(h, iv, sizeof(h));
  }
  static uint32_t ror(uint32_t x, int r) { return (x >> r) | (x << (32 - r)); }
  void block(const uint8_t* p) {
    static const uint32_t k[64] = {
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
    uint32_t w[64];
    for (int i = 0; i < 16; i++)
      w[i] = (uint32_t)p[4 * i] << 24 | (uint32_t)p[4 * i + 1] << 16 | (uint32_t)p[4 * i + 2] << 8 | p[4 * i + 3];
    for (int i = 16; i < 64; i++) {
      uint32_t s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >> 3);
      uint32_t s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; i++) {
      uint32_t t1 = hh + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
      uint32_t t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  void update(const void* data, size_t l) {
    const uint8_t* p = (const uint8_t*)data;
    len += l;
    while (l--) { buf[n++] = *p++; if (n == 64) { block(buf); n = 0; } }
  }
  void final(uint8_t out[32]) {
    uint64_t bits = len * 8;
    uint8_t pad = 0x80;
    update(&pad, 1);
    pad = 0;
    while (n != 56) update(&pad, 1);
    uint8_t l8[8];
    for (int i = 0; i < 8; i++) l8[i] = (uint8_t)(bits >> (56 - 8 * i));
    update(l8, 8);
    for (int i = 0; i < 8; i++) {
      out[4 * i] = h[i] >> 24; out[4 * i + 1] = h[i] >> 16; out[4 * i + 2] = h[i] >> 8; out[4 * i + 3] = h[i];
    }
  }
};

inline void hmacSha256(const char* key, const char* msg, uint8_t out[32]) {
  uint8_t k[64] = {0};
  size_t kl = strlen(key);
  if (kl > 64) { Sha256 s; s.update(key, kl); s.final(k); } else memcpy(k, key, kl);
  uint8_t ip[64], op[64];
  for (int i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
  uint8_t inner[32];
  Sha256 a; a.update(ip, 64); a.update(msg, strlen(msg)); a.final(inner);
  Sha256 b; b.update(op, 64); b.update(inner, 32); b.final(out);
}

inline void toHex(const uint8_t* d, size_t n, char* out) {
  static const char* hx = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) { out[2 * i] = hx[d[i] >> 4]; out[2 * i + 1] = hx[d[i] & 15]; }
  out[2 * n] = 0;
}

// ---------- โปรโตคอล ----------
// nonce = 16 ไบต์สุ่ม → 32 hex ; out ต้องยาว ≥ 64 ไบต์
inline void buildRequest(const uint8_t nonce[16], char* nonceHex /*33*/, char* out, size_t outLen) {
  toHex(nonce, 16, nonceHex);
  snprintf(out, outLen, "AQG1 DISCOVER %s", nonceHex);
}

// ตรวจคำตอบ คืนพอร์ต HTTP (1–65535) ถ้าถูกต้อง, 0 ถ้าไม่ใช่/ลายเซ็นผิด
inline uint16_t parseReply(const char* reply, const char* nonceHex, const char* key) {
  char port[8], mac[65];
  if (sscanf(reply, "AQG1 SERVER %7s %64s", port, mac) != 2) return 0;
  if (strlen(mac) != 64) return 0;
  char* end = nullptr;
  long p = strtol(port, &end, 10);
  if (*end || p < 1 || p > 65535) return 0;
  char msg[64];
  snprintf(msg, sizeof(msg), "AQG1|%s|%ld", nonceHex, p);
  uint8_t h[32];
  char hex[65];
  hmacSha256(key, msg, h);
  toHex(h, 32, hex);
  uint8_t diff = 0;                                  // เทียบแบบเวลาคงที่
  for (int i = 0; i < 64; i++) diff |= (uint8_t)(hex[i] ^ mac[i]);
  return diff ? 0 : (uint16_t)p;
}

inline bool isAuto(const char* url) {
  if (!url || !*url) return true;
  return (url[0] == 'a' || url[0] == 'A') && (url[1] == 'u' || url[1] == 'U') &&
         (url[2] == 't' || url[2] == 'T') && (url[3] == 'o' || url[3] == 'O') && url[4] == 0;
}

}  // namespace aqd
