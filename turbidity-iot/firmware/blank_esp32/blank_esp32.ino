/*
 * blank_esp32 — โปรแกรมว่างสำหรับตรวจว่าบอร์ดถูกล้างหมดแล้ว
 *
 * ใช้คู่กับการล้างแฟลชทั้งหมด (ดู ARDUINO-IDE-GUIDE.md หัวข้อ 10):
 *   Tools → Erase All Flash Before Sketch Upload → Enabled → Upload โปรแกรมนี้
 *
 * โปรแกรมนี้ไม่ใช้ขาใดเลย (ขารีเลย์ปล่อยลอย = วาล์วปิด) และไม่เชื่อมต่อ Wi-Fi
 * แค่รายงานว่า:
 *   - ค่าตั้งของระบบวาล์ว (Preferences "turbidity") ถูกลบแล้วหรือยัง
 *   - Wi-Fi ที่บอร์ดจำไว้ถูกลบแล้วหรือยัง
 *   - พื้นที่ NVS ที่ยังมีข้อมูลค้างอยู่
 * พิมพ์ i ใน Serial Monitor (115200) เพื่อตรวจซ้ำ
 */
#include <WiFi.h>
#include <Preferences.h>
#include <nvs.h>
#include <nvs_flash.h>
#include <esp_wifi.h>

static void report() {
  Serial.println();
  Serial.println(F("==============================================="));
  Serial.println(F(" ESP32 — ตรวจสถานะหลังล้างบอร์ด"));
  Serial.println(F("==============================================="));
  Serial.printf("ชิป: %s rev %d | %d คอร์ | %u MHz\n", ESP.getChipModel(),
                (int)ESP.getChipRevision(), (int)ESP.getChipCores(),
                (unsigned)ESP.getCpuFreqMHz());
  Serial.printf("แฟลช: %u MB | โปรแกรมนี้ใช้ %u KB\n",
                (unsigned)(ESP.getFlashChipSize() / (1024 * 1024)),
                (unsigned)(ESP.getSketchSize() / 1024));
  Serial.printf("MAC: %s\n", WiFi.macAddress().c_str());

  bool clean = true;

  // 1) NVS ก่อนเปิด Wi-Fi (เปิด Wi-Fi แล้วระบบจะเขียนค่าคาลิเบรตวิทยุลงไปเอง)
  nvs_stats_t st;
  if (nvs_get_stats(NULL, &st) == ESP_OK) {
    Serial.printf("NVS: ใช้ %u / %u ช่อง | namespace %u\n",
                  (unsigned)st.used_entries, (unsigned)st.total_entries,
                  (unsigned)st.namespace_count);
  }

  // 2) ค่าตั้งของระบบวาล์ว
  Preferences p;
  if (p.begin("turbidity", true)) {
    Serial.println(F("[!] ยังมีค่าตั้งระบบวาล์วค้างอยู่ (namespace \"turbidity\")"));
    p.end();
    clean = false;
  } else {
    Serial.println(F("[OK] ไม่มีค่าตั้งระบบวาล์ว (NTU/เวลา/คาลิเบรต/โหมด)"));
  }

  // 3) Wi-Fi ที่จำไว้
  WiFi.mode(WIFI_STA);
  wifi_config_t c;
  memset(&c, 0, sizeof(c));
  if (esp_wifi_get_config(WIFI_IF_STA, &c) == ESP_OK && c.sta.ssid[0] != 0) {
    Serial.printf("[!] บอร์ดยังจำ Wi-Fi ไว้: \"%s\"\n", (const char *)c.sta.ssid);
    clean = false;
  } else {
    Serial.println(F("[OK] ไม่มี Wi-Fi ที่จำไว้"));
  }
  WiFi.mode(WIFI_OFF);

  Serial.println(F("-----------------------------------------------"));
  if (clean) {
    Serial.println(F("ผล: บอร์ดสะอาด — ไม่มีโปรแกรม/ค่าตั้งเดิมเหลืออยู่"));
    Serial.println(F("พร้อมอัปโหลดโปรแกรมใหม่ได้ทันที"));
  } else {
    Serial.println(F("ผล: ยังล้างไม่หมด — เปิด Tools → Erase All Flash Before"));
    Serial.println(F("Sketch Upload → Enabled แล้วอัปโหลดโปรแกรมนี้อีกครั้ง"));
  }
  Serial.println(F("(พิมพ์ i เพื่อตรวจซ้ำ)"));
}

void setup() {
  Serial.begin(115200);
  delay(1500);  // รอเปิด Serial Monitor
  report();
}

void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == 'i' || ch == 'I') report();
  }
  delay(20);
}
