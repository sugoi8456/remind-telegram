#pragma once
// =====================================================================
//  ตัวเชื่อม Firebase Realtime Database แบบ REST (HTTPS) — ไม่ต้องลงไลบรารี Firebase เพิ่ม
//   - ล็อกอินบัญชีของบอร์ดด้วย Firebase Authentication (อีเมล/รหัสผ่าน) → ได้ ID token อายุ 1 ชม.
//   - อ่าน/เขียนฐานข้อมูลด้วย GET / PUT / PATCH / POST + ?auth=<token>
//   - ต่ออายุ token อัตโนมัติก่อนหมดอายุ และเมื่อฐานข้อมูลตอบ 401
//   - ใช้การเชื่อมต่อเดิมซ้ำ (keep-alive) ลดเวลาจับมือ TLS
// =====================================================================
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "root_ca.h"

class FirebaseRtdb {
 public:
  void begin(const char* dbUrl, const char* apiKey, const char* email, const char* password) {
    dbUrl_ = dbUrl; apiKey_ = apiKey; email_ = email; password_ = password;
    while (dbUrl_.length() && dbUrl_[dbUrl_.length() - 1] == '/') dbUrl_ = substr(dbUrl_, dbUrl_.length() - 1);
    secureDb_ = dbUrl_.startsWith("https://");
    configureTls(tls_);
    http_.setReuse(true);
  }

  bool authed() const { return token_.length() > 0; }
  const String& uid() const { return uid_; }
  const String& lastError() const { return lastError_; }

  // ล็อกอิน/ต่ออายุ token เมื่อจำเป็น
  //   ล้มเหลวจากเครือข่าย → ลองใหม่ทุก 30 วินาที
  //   รหัสผ่าน/อีเมลผิด → เว้นนานขึ้นเรื่อยๆ 1, 2, 4 … สูงสุด 30 นาที (กัน Firebase ล็อก TOO_MANY_ATTEMPTS)
  //   Firebase ล็อกแล้ว (TOO_MANY_ATTEMPTS_TRY_LATER) → รอ 30 นาที
  bool ensureAuth() {
    const uint32_t now = millis();
    if (authed() && now - tokenAt_ < tokenLifeMs_) return true;
    if (lastTry_ && now - lastTry_ < retryMs_ && !authed()) return false;
    lastTry_ = now;
    const bool ok = signIn();
    if (ok) { retryMs_ = 30000; credFails_ = 0; }
    else if (lastError_.startsWith("TOO_MANY_ATTEMPTS")) retryMs_ = 1800000;
    else if (credentialError()) {
      credFails_++;
      retryMs_ = 60000UL << (credFails_ > 5 ? 5 : credFails_ - 1);   // 1,2,4,8,16,32 นาที
      if (retryMs_ > 1800000) retryMs_ = 1800000;
    } else retryMs_ = 30000;
    if (!ok) Serial.printf("  → จะลองล็อกอินใหม่ใน %lu วินาที\n", (unsigned long)(retryMs_ / 1000));
    return ok;
  }

  bool credentialError() const {
    return lastError_.startsWith("INVALID_LOGIN") || lastError_.startsWith("EMAIL_NOT_FOUND") ||
           lastError_.startsWith("INVALID_PASSWORD") || lastError_.startsWith("INVALID_EMAIL") ||
           lastError_.startsWith("USER_DISABLED");
  }
  uint32_t retryMs() const { return retryMs_; }

  // ปิดการเชื่อมต่อที่ค้างไว้ (คืนหน่วยความจำ TLS ก่อนเชื่อมต่อบริการอื่น เช่น LINE)
  void disconnect() { http_.end(); tls_.stop(); plain_.stop(); }

  int get(const String& path, String* out) { return request("GET", path, nullptr, out); }
  int put(const String& path, const String& body, String* out = nullptr) { return request("PUT", path, &body, out); }
  int patch(const String& path, const String& body, String* out = nullptr) { return request("PATCH", path, &body, out); }
  int post(const String& path, const String& body, String* out = nullptr) { return request("POST", path, &body, out); }

 private:
  static String substr(const String& s, unsigned n) {
    String r; r.reserve(n);
    for (unsigned i = 0; i < n; i++) r += s[i];
    return r;
  }

  static void configureTls(WiFiClientSecure& c) {
#if FIREBASE_INSECURE_TLS
    c.setInsecure();
#else
    c.setCACert(FIREBASE_ROOT_CA);
#endif
  }

  bool signIn() {
    const String url = String(FIREBASE_AUTH_URL) + "/v1/accounts:signInWithPassword?key=" + apiKey_;
    JsonDocument req;
    req["email"] = email_;
    req["password"] = password_;
    req["returnSecureToken"] = true;
    String body; serializeJson(req, body);

    WiFiClientSecure tls; WiFiClient plain;
    const bool https = url.startsWith("https://");
    if (https) configureTls(tls);
    HTTPClient h;
    h.setTimeout(HTTP_TIMEOUT_MS);
    h.setConnectTimeout(HTTP_TIMEOUT_MS);
    if (!(https ? h.begin(tls, url) : h.begin(plain, url))) { lastError_ = "bad auth url"; return false; }
    h.addHeader("Content-Type", "application/json");
    const int code = h.POST(body);
    const String resp = code > 0 ? h.getString() : String();
    h.end();

    JsonDocument res;
    if (code == 200 && !deserializeJson(res, resp) && res["idToken"].is<const char*>()) {
      token_ = res["idToken"].as<const char*>();
      uid_ = res["localId"] | "";
      const long life = atol(res["expiresIn"] | "3600");
      tokenLifeMs_ = (uint32_t)((life > 600 ? life - 300 : life / 2) * 1000);   // ต่ออายุก่อนหมด 5 นาที
      tokenAt_ = millis();
      lastError_ = "";
      Serial.printf("[firebase] signed in as %s (uid %s)\n", email_.c_str(), uid_.c_str());
      return true;
    }
    token_ = "";
    if (code > 0 && !deserializeJson(res, resp) && res["error"]["message"].is<const char*>())
      lastError_ = res["error"]["message"].as<const char*>();
    else
      lastError_ = String("HTTP ") + String(code).c_str();
    Serial.printf("[firebase] sign-in failed: %s\n", lastError_.c_str());
    if (credentialError())
      Serial.println("  → อีเมล/รหัสผ่านของบอร์ดใน secrets.h ไม่ตรงกับบัญชีใน Firebase Authentication");
    else if (lastError_.startsWith("TOO_MANY_ATTEMPTS"))
      Serial.println("  → Firebase ล็อกชั่วคราวเพราะล็อกอินผิดหลายครั้ง: แก้รหัสใน secrets.h แล้วรอประมาณ 30–60 นาที");
    else if (lastError_.startsWith("API key") || lastError_.indexOf("API_KEY") >= 0)
      Serial.println("  → FIREBASE_API_KEY ใน secrets.h ไม่ถูกต้อง");
    return false;
  }

  int request(const char* method, const String& path, const String* body, String* out) {
    if (!authed()) return -100;
    for (int attempt = 0; attempt < 2; attempt++) {
      const String url = dbUrl_ + path + ".json?auth=" + token_ + FIREBASE_DB_QUERY_EXTRA;
      http_.setTimeout(HTTP_TIMEOUT_MS);
      http_.setConnectTimeout(HTTP_TIMEOUT_MS);
      if (!(secureDb_ ? http_.begin(tls_, url) : http_.begin(plain_, url))) { lastError_ = "bad database url"; return -101; }
      if (body) http_.addHeader("Content-Type", "application/json");
      int code;
      if (strcmp(method, "GET") == 0) code = http_.GET();
      else if (strcmp(method, "POST") == 0) code = http_.POST(*body);
      else if (strcmp(method, "PUT") == 0) code = http_.PUT(*body);
      else code = http_.sendRequest(method, *body);
      if (out) *out = code > 0 ? http_.getString() : String();
      else if (code > 0) http_.getString();                 // อ่านทิ้งให้หมด เพื่อใช้การเชื่อมต่อซ้ำได้
      http_.end();
      if (code == 401 && attempt == 0) {                   // token หมดอายุ/ถูกยกเลิก → ล็อกอินใหม่แล้วลองอีกครั้ง
        token_ = "";
        if (!signIn()) return 401;
        continue;
      }
      if (code == 401 || code == 403) lastError_ = "permission denied (ตรวจกฎฐานข้อมูล/อีเมลบอร์ด)";
      else if (code < 0) lastError_ = HTTPClient::errorToString(code);
      return code;
    }
    return 401;
  }

  String dbUrl_, apiKey_, email_, password_, token_, uid_, lastError_;
  bool secureDb_ = true;
  uint32_t tokenAt_ = 0, lastTry_ = 0, tokenLifeMs_ = 3300000, retryMs_ = 30000, credFails_ = 0;
  WiFiClientSecure tls_;
  WiFiClient plain_;
  HTTPClient http_;
};
