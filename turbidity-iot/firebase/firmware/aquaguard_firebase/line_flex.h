#pragma once
// =====================================================================
//  การ์ดแจ้งเตือน LINE แบบ Flex Message (infographic)
//   - LINE วาดการ์ดเองจาก JSON: แถบสีตามสถานะ · ตัวเลขใหญ่ · เกจเทียบมาตรฐาน · ช่องสรุป
//   - ไม่ต้องสร้าง/อัปโหลดรูป ใช้โควตา 1 ข้อความเท่าข้อความปกติ
//   - altText = ข้อความที่ขึ้นในแจ้งเตือนมือถือ / รายการแชต (ใช้ข้อความแบบเดิม)
//   - บอร์ดเก็บแค่ข้อมูลการ์ด (LineCard) แล้วค่อยแปลงเป็น JSON ตอนส่ง → ประหยัด RAM
// =====================================================================
#include <ArduinoJson.h>

enum LineTone : uint8_t { TONE_INFO, TONE_TURBID, TONE_CLEAR, TONE_FAULT, TONE_MUTED, TONE_SUMMARY };

struct LineCard {
  uint8_t tone = TONE_INFO;
  String  title, sub, when;     // หัวการ์ด: หัวเรื่อง / บรรทัดรอง / เวลา
  String  big, unit, bigNote;   // ตัวเลขใหญ่ + หน่วย + คำอธิบายใต้ตัวเลข
  int     gauge = -1;           // เกจ 0..100 (%) · ขีดมาตรฐานอยู่กลางเกจ (50%) · -1 = ไม่แสดง
  String  gMid, gMax;           // ป้ายใต้เกจ (กลาง = มาตรฐาน, ขวา = ค่าเต็มสเกล)
  String  tiles;                // ช่องสรุป "ชื่อ\tค่า\n…" (2 ช่องต่อแถว)
  String  rows;                 // รายการ "ชื่อ\tค่า\n…"
  String  note;                 // หมายเหตุท้ายการ์ด
  bool    valid() const { return title.length() > 0; }
};

// ความขุ่น → ความยาวเกจ (สเกล 0 … 2×มาตรฐาน · มาตรฐานอยู่กึ่งกลาง)
inline int lineGaugePct(float v, float thr) {
  if (!(thr > 0) || !(v >= 0)) return 0;
  const float p = v / (2 * thr) * 100.0f;
  return p > 100 ? 100 : (int)(p + 0.5f);
}

// ตัดข้อความ UTF-8 ไม่เกิน maxChars ตัวอักษร (LINE นับเป็นตัวอักษร ไม่ใช่ไบต์)
inline String lineClip(const String& s, unsigned maxChars) {
  unsigned chars = 0;
  for (unsigned i = 0; i < s.length(); i++) {
    if (((uint8_t)s[i] & 0xC0) == 0x80) continue;   // ไบต์ต่อเนื่องของตัวอักษรเดิม
    if (++chars > maxChars) return s.substring(0, i) + "…";
  }
  return s;
}

namespace lineflex {

inline const char* toneColor(uint8_t t) {
  switch (t) {
    case TONE_TURBID:  return "#B45309";   // อำพัน: น้ำขุ่น
    case TONE_CLEAR:   return "#047857";   // เขียว: น้ำใส/ปกติ
    case TONE_FAULT:   return "#B91C1C";   // แดง: ผิดปกติ
    case TONE_MUTED:   return "#475569";   // เทา: ระบบ
    case TONE_SUMMARY: return "#4338CA";   // คราม: สรุป
    default:           return "#1D4ED8";   // ฟ้า: ข้อมูล
  }
}
inline const char* toneSoft(uint8_t t) {
  switch (t) {
    case TONE_TURBID:  return "#FEF3C7";
    case TONE_CLEAR:   return "#D1FAE5";
    case TONE_FAULT:   return "#FEE2E2";
    case TONE_MUTED:   return "#F1F5F9";
    case TONE_SUMMARY: return "#E0E7FF";
    default:           return "#DBEAFE";
  }
}

const char* const INK = "#0F172A";
const char* const DIM = "#64748B";

inline JsonObject box(JsonArray parent, const char* layout) {
  JsonObject b = parent.add<JsonObject>();
  b["type"] = "box"; b["layout"] = layout;
  b["contents"].to<JsonArray>();
  return b;
}
inline JsonObject text(JsonArray parent, const String& s, const char* size, const char* color) {
  JsonObject t = parent.add<JsonObject>();
  t["type"] = "text"; t["text"] = s.length() ? s : String(" ");
  t["size"] = size; t["color"] = color; t["wrap"] = true;
  return t;
}

// วนรายการ "ชื่อ\tค่า\n…"
template <typename F> void eachPair(const String& list, F fn) {
  int start = 0;
  while (start < (int)list.length()) {
    int end = list.indexOf('\n', start);
    if (end < 0) end = list.length();
    const String line = list.substring(start, end);
    const int tab = line.indexOf('\t');
    if (line.length()) fn(tab < 0 ? line : line.substring(0, tab), tab < 0 ? String() : line.substring(tab + 1));
    start = end + 1;
  }
}

}  // namespace lineflex

// สร้างข้อความ Flex 1 ข้อความลงใน msg (เป็นสมาชิกของ "messages")
inline void lineFlexBuild(JsonObject msg, const String& alt, const LineCard& c, const char* dashboardUrl) {
  using namespace lineflex;
  const char* tone = toneColor(c.tone);
  msg["type"] = "flex";
  msg["altText"] = lineClip(alt.length() ? alt : c.title, 380);
  JsonObject b = msg["contents"].to<JsonObject>();
  b["type"] = "bubble"; b["size"] = "mega";

  // ---------- หัวการ์ด: แถบสีตามสถานะ ----------
  JsonObject h = b["header"].to<JsonObject>();
  h["type"] = "box"; h["layout"] = "vertical";
  h["backgroundColor"] = tone; h["paddingAll"] = "18px"; h["spacing"] = "xs";
  JsonArray hc = h["contents"].to<JsonArray>();
  JsonObject brand = box(hc, "horizontal");
  JsonArray bc = brand["contents"];
  JsonObject bn = text(bc, "AquaGuard", "xs", "#FFFFFFCC"); bn["weight"] = "bold"; bn["flex"] = 0;
  if (c.when.length()) { JsonObject w = text(bc, c.when, "xs", "#FFFFFFCC"); w["align"] = "end"; }
  JsonObject ti = text(hc, c.title, "xl", "#FFFFFF"); ti["weight"] = "bold"; ti["margin"] = "sm";
  if (c.sub.length()) text(hc, c.sub, "sm", "#FFFFFFE6");

  // ---------- เนื้อหา ----------
  JsonObject body = b["body"].to<JsonObject>();
  body["type"] = "box"; body["layout"] = "vertical";
  body["paddingAll"] = "18px"; body["spacing"] = "lg";
  JsonArray bd = body["contents"].to<JsonArray>();

  if (c.big.length()) {                                    // ตัวเลขใหญ่
    JsonObject hero = box(bd, "vertical");
    JsonObject line = box(hero["contents"], "baseline");
    JsonArray lc = line["contents"];
    JsonObject v = text(lc, c.big, "4xl", tone); v["weight"] = "bold"; v["flex"] = 0; v["wrap"] = false;
    if (c.unit.length()) { JsonObject u = text(lc, c.unit, "md", DIM); u["flex"] = 0; u["margin"] = "sm"; }
    if (c.bigNote.length()) text(hero["contents"], c.bigNote, "xs", DIM);
  }

  if (c.gauge >= 0) {                                      // เกจเทียบมาตรฐาน
    const int pct = c.gauge < 3 ? 3 : c.gauge;
    const bool over = c.gauge > 50;
    JsonObject g = box(bd, "vertical"); g["spacing"] = "xs";
    JsonObject track = box(g["contents"], "vertical");
    track["height"] = "12px"; track["cornerRadius"] = "6px"; track["backgroundColor"] = "#E2E8F0";
    JsonObject fill = box(track["contents"], "vertical");
    fill["width"] = String(pct) + "%"; fill["height"] = "12px"; fill["cornerRadius"] = "6px";
    fill["backgroundColor"] = over ? "#D97706" : "#10B981";
    JsonObject mark = box(track["contents"], "vertical");
    mark["position"] = "absolute"; mark["offsetStart"] = "50%"; mark["offsetTop"] = "0px";
    mark["width"] = "3px"; mark["height"] = "12px"; mark["backgroundColor"] = INK;
    JsonObject lab = box(g["contents"], "horizontal");
    JsonArray la = lab["contents"];
    JsonObject l0 = text(la, "0", "xxs", DIM); l0["flex"] = 1;
    JsonObject l1 = text(la, c.gMid, "xxs", INK); l1["flex"] = 3; l1["align"] = "center"; l1["weight"] = "bold";
    JsonObject l2 = text(la, c.gMax, "xxs", DIM); l2["flex"] = 1; l2["align"] = "end";
  }

  if (c.tiles.length()) {                                  // ช่องสรุป 2 ช่องต่อแถว
    JsonObject grid = box(bd, "vertical"); grid["spacing"] = "sm";
    JsonObject row; int n = 0;
    eachPair(c.tiles, [&](const String& k, const String& val) {
      if (n % 2 == 0) { row = box(grid["contents"], "horizontal"); row["spacing"] = "sm"; }
      JsonObject t = box(row["contents"], "vertical");
      t["flex"] = 1; t["paddingAll"] = "12px"; t["cornerRadius"] = "12px"; t["backgroundColor"] = toneSoft(c.tone);
      text(t["contents"], k, "xxs", DIM);
      JsonObject tv = text(t["contents"], val, "md", INK); tv["weight"] = "bold";
      n++;
    });
    if (n % 2) { JsonObject pad = box(row["contents"], "vertical"); pad["flex"] = 1; }
  }

  if (c.rows.length()) {                                   // รายการรายละเอียด
    JsonObject sep = bd.add<JsonObject>(); sep["type"] = "separator"; sep["color"] = "#E2E8F0";
    JsonObject list = box(bd, "vertical"); list["spacing"] = "sm";
    eachPair(c.rows, [&](const String& k, const String& val) {
      JsonObject r = box(list["contents"], "baseline"); r["spacing"] = "md";
      JsonObject kk = text(r["contents"], k, "sm", DIM); kk["flex"] = 2;
      JsonObject vv = text(r["contents"], val, "sm", INK); vv["flex"] = 4;
    });
  }

  if (c.note.length()) {                                   // หมายเหตุ
    JsonObject nb = box(bd, "vertical");
    nb["paddingAll"] = "10px"; nb["cornerRadius"] = "10px"; nb["backgroundColor"] = "#F8FAFC";
    text(nb["contents"], c.note, "xs", DIM);
  }

  // ---------- ปุ่มเปิดแดชบอร์ด (ถ้าตั้ง LINE_DASHBOARD_URL) ----------
  if (dashboardUrl && !strncmp(dashboardUrl, "https://", 8)) {
    JsonObject f = b["footer"].to<JsonObject>();
    f["type"] = "box"; f["layout"] = "vertical"; f["paddingAll"] = "12px";
    JsonObject btn = f["contents"].to<JsonArray>().add<JsonObject>();
    btn["type"] = "button"; btn["style"] = "primary"; btn["height"] = "sm"; btn["color"] = tone;
    JsonObject a = btn["action"].to<JsonObject>();
    a["type"] = "uri"; a["label"] = "เปิดแดชบอร์ด"; a["uri"] = dashboardUrl;
  }
}
