#pragma once
// =====================================================================
//  ส่งข้อความ LINE Official Account จากบอร์ดโดยตรง (LINE Messaging API ผ่าน HTTPS)
//   - ไม่ต้องมีเซิร์ฟเวอร์/Cloud Functions — ใช้ Channel access token ใน secrets.h
//   - ไม่มีผู้รับที่ระบุ → broadcast ถึง "ทุกคนที่เพิ่มเพื่อน OA"
//   - มีผู้รับที่ระบุ (User ID / Group ID จากหน้าเว็บ) → push ทีละราย
//   - ส่งเป็นการ์ด infographic (Flex Message, line_flex.h) หรือข้อความตัวอักษร
//   - token อยู่บนบอร์ดเท่านั้น ไม่ถูกเขียนลง Firebase / หน้าเว็บ
// =====================================================================
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "line_root_ca.h"
#include "line_flex.h"

class LineOa {
 public:
  void begin(const char* token, const char* apiUrl) {
    token_ = token; api_ = apiUrl;
  }
  bool configured() const { return token_.length() >= 10 && !token_.startsWith("YOUR_"); }
  const String& lastError() const { return lastError_; }

  // ส่งข้อความตัวอักษร: to = รายชื่อ ID (n = 0 → broadcast)
  // คืนค่า: >0 จำนวนผู้รับที่ส่งสำเร็จ (broadcast = 1), 0 = ไม่สำเร็จ (ดู lastError / lastCode)
  int send(const String& text, const String* to, int n) {
    JsonDocument d;
    JsonObject m = d["messages"].add<JsonObject>();
    m["type"] = "text";
    m["text"] = text;
    return post(d, to, n);
  }

  // ส่งการ์ด infographic (Flex Message) · alt = ข้อความที่ขึ้นในแจ้งเตือนมือถือ
  int sendCard(const String& alt, const LineCard& card, const char* dashboardUrl, const String* to, int n) {
    JsonDocument d;
    lineFlexBuild(d["messages"].add<JsonObject>(), alt, card, dashboardUrl);
    return post(d, to, n);
  }

  int lastCode() const { return lastCode_; }

  // โควตาข้อความของเดือนนี้ (limit = -1 คือไม่จำกัด)
  bool quota(long* limit, long* used) {
    String r; JsonDocument d;
    if (call("GET", "/v2/bot/message/quota", nullptr, &r) != 200 || deserializeJson(d, r)) return false;
    *limit = (d["type"] == "limited") ? (long)(d["value"] | 0) : -1;
    if (call("GET", "/v2/bot/message/quota/consumption", nullptr, &r) != 200 || deserializeJson(d, r)) return false;
    *used = d["totalUsage"] | 0;
    return true;
  }

 private:
  int post(JsonDocument& d, const String* to, int n) {
    lastCode_ = 0;
    if (!configured()) { lastError_ = "ยังไม่ได้ใส่ LINE_CHANNEL_ACCESS_TOKEN"; return 0; }
    if (n == 0) {
      String body; serializeJson(d, body);
      return call("POST", "/v2/bot/message/broadcast", &body, nullptr) == 200 ? 1 : 0;
    }
    int ok = 0;
    for (int i = 0; i < n; i++) {
      d["to"] = to[i];
      String body; serializeJson(d, body);
      if (call("POST", "/v2/bot/message/push", &body, nullptr) == 200) ok++;
      else if (lastCode_ <= 0 || lastCode_ == 401 || lastCode_ == 429) break;   // เน็ต/token/โควตา → ไม่ต้องลองรายต่อไป
    }
    return ok;
  }

  int call(const char* method, const char* path, const String* body, String* out) {
    const String url = api_ + path;
    WiFiClientSecure tls; WiFiClient plain;
    const bool https = url.startsWith("https://");
    if (https) {
#if LINE_INSECURE_TLS
      tls.setInsecure();
#else
      tls.setCACert(LINE_ROOT_CA);
#endif
    }
    HTTPClient h;
    h.setTimeout(HTTP_TIMEOUT_MS);
    h.setConnectTimeout(HTTP_TIMEOUT_MS);
    if (!(https ? h.begin(tls, url) : h.begin(plain, url))) { lastError_ = "bad LINE url"; return lastCode_ = -1; }
    h.addHeader("Authorization", String("Bearer ") + token_);
    if (body) h.addHeader("Content-Type", "application/json");
    const int code = body ? h.POST(*body) : h.GET();
    const String resp = code > 0 ? h.getString() : String();
    h.end();
    lastCode_ = code;
    if (out) *out = resp;
    if (code == 200) { lastError_ = ""; return code; }
    JsonDocument e;
    String msg = (code > 0 && !deserializeJson(e, resp) && e["message"].is<const char*>()) ? String(e["message"].as<const char*>()) : String();
    if (code == 401) lastError_ = "LINE token ไม่ถูกต้อง (ตรวจ LINE_CHANNEL_ACCESS_TOKEN)";
    else if (code == 429) lastError_ = "เกินโควตาข้อความ LINE ของเดือนนี้ หรือส่งถี่เกินไป";
    else if (code == 400) lastError_ = String("LINE ปฏิเสธคำขอ: ") + msg;
    else if (code < 0) lastError_ = String("เชื่อมต่อ LINE ไม่ได้ (") + HTTPClient::errorToString(code) + ")";
    else lastError_ = String("LINE HTTP ") + String(code) + " " + msg;
    Serial.printf("[line] %s %s → %d %s\n", method, path, code, lastError_.c_str());
    return code;
  }

  String token_, api_, lastError_;
  int lastCode_ = 0;
};
