#pragma once
// =====================================================================
//  ตรรกะควบคุมวาล์ว (ไม่ผูกกับฮาร์ดแวร์) — ใช้ทั้งในบอร์ดและในชุดทดสอบบนคอมพิวเตอร์
//    firmware/test/test_controller.cpp
//  ห้าม include ไลบรารีของ Arduino ในไฟล์นี้
// =====================================================================
#include <stdint.h>
#include <string.h>

namespace tv {

enum class Mode : uint8_t { Auto, Open, Close };

struct Settings {
  float    thresholdNtu;   // ค่ามาตรฐานความขุ่น (NTU)
  uint32_t openDelayS;     // NTU > มาตรฐาน (น้ำขุ่น) ต่อเนื่องกี่วินาที → เปิดวาล์ว
  uint32_t closeDelayS;    // NTU ≤ มาตรฐาน (น้ำใส) ต่อเนื่องกี่วินาที → ปิดวาล์ว
  uint32_t maxOpenS;       // เปิดนานสุด (0 = ไม่จำกัด) เฉพาะโหมดอัตโนมัติ
  float    cleanVoltage;   // แรงดันเซ็นเซอร์ในน้ำสะอาด (คาลิเบรต)
  Mode     mode;
};

inline const char* modeName(Mode m) {
  return m == Mode::Open ? "open" : m == Mode::Close ? "close" : "auto";
}

// คืน false ถ้าข้อความไม่ใช่โหมดที่รู้จัก (ไม่เปลี่ยนค่า out)
inline bool parseMode(const char* s, Mode& out) {
  if (!s) return false;
  if (strcmp(s, "auto") == 0)  { out = Mode::Auto;  return true; }
  if (strcmp(s, "open") == 0)  { out = Mode::Open;  return true; }
  if (strcmp(s, "close") == 0) { out = Mode::Close; return true; }
  return false;
}

template <typename T> inline T clampv(T v, T lo, T hi) { return v < lo ? lo : (v > hi ? hi : v); }

// ป้องกันค่าตั้งผิดพลาด (เช่น ค่าเสียจากหน่วยความจำ หรือส่งมาผิดรูปแบบ)
inline void sanitize(Settings& s) {
  if (!(s.thresholdNtu == s.thresholdNtu)) s.thresholdNtu = 100.0f;      // NaN → ค่าเริ่มต้น
  s.thresholdNtu = clampv(s.thresholdNtu, 0.0f, 3000.0f);
  s.openDelayS   = clampv<uint32_t>(s.openDelayS, 1, 3600);
  s.closeDelayS  = clampv<uint32_t>(s.closeDelayS, 1, 3600);
  s.maxOpenS     = clampv<uint32_t>(s.maxOpenS, 0, 86400);
  if (!(s.cleanVoltage == s.cleanVoltage)) s.cleanVoltage = 4.2f;
  s.cleanVoltage = clampv(s.cleanVoltage, 2.5f, 5.0f);
}

// สมการเซ็นเซอร์ความขุ่นแบบ analog (DFRobot SEN0189 และรุ่นเทียบเท่า)
//   NTU = -1120.4·V² + 5742.3·V − 4352.9   (ช่วง 2.5–4.2 V)
// ชดเชยด้วยแรงดันน้ำสะอาด (cleanV) ให้น้ำสะอาด ≈ 0 NTU
inline float voltageToNtu(float v, float cleanV) {
  if (cleanV > 1.0f) v = v * (4.2f / cleanV);
  if (v >= 4.2f) return 0.0f;
  if (v <= 2.5f) return 3000.0f;
  float ntu = -1120.4f * v * v + 5742.3f * v - 4352.9f;
  return clampv(ntu, 0.0f, 3000.0f);
}

// แรงดันต่ำกว่านี้ถือว่าเซ็นเซอร์หลุด/เสีย (ปกติในน้ำขุ่นมากยังได้ ~2.5 V)
constexpr float    kFaultVoltage = 0.30f;
// ต้องผิดปกติ/กลับมาปกติต่อเนื่องกี่รอบจึงเปลี่ยนสถานะ (กันสัญญาณรบกวนชั่วขณะ)
constexpr uint8_t  kFaultDebounce = 4;

class Controller {
 public:
  // type: valve_open | valve_close | sensor_fault | sensor_ok | max_open
  // reason: auto | manual | fault | max_open
  typedef void (*EventFn)(void* ctx, const char* type, const char* reason, float ntu);

  Controller(EventFn fn = nullptr, void* ctx = nullptr) : onEvent_(fn), ctx_(ctx) {}

  // เรียกทุกครั้งที่อ่านค่าเซ็นเซอร์ (เช่น ทุก 0.5 วินาที)
  void step(uint32_t now, float sensorV, const Settings& s) {
    voltage_ = sensorV;

    // --- ตรวจเซ็นเซอร์เสีย (มี debounce) ---
    bool rawFault = sensorV < kFaultVoltage;
    if (rawFault != sensorFault_) {
      if (++faultCount_ >= kFaultDebounce) {
        sensorFault_ = rawFault; faultCount_ = 0;
        emit(sensorFault_ ? "sensor_fault" : "sensor_ok", "fault", 0.0f);
        hasAbove_ = hasNormal_ = false;
        filled_ = 0;                                   // ล้างตัวกรองเพื่อไม่ให้ค่าเก่าค้าง
      }
    } else {
      faultCount_ = 0;
    }

    // --- แปลงเป็น NTU + median filter 5 ค่า ---
    if (!sensorFault_ && !rawFault) {
      window_[idx_] = voltageToNtu(sensorV, s.cleanVoltage);
      idx_ = (idx_ + 1) % 5;
      if (filled_ < 5) filled_++;
    }
    ntu_ = filled_ ? median() : 0.0f;

    // --- เปลี่ยนโหมดจากเว็บ → เริ่มนับเวลาใหม่ ---
    if (s.mode != lastMode_) {
      lastMode_ = s.mode;
      hasAbove_ = hasNormal_ = false;
      maxOpenLock_ = false;
    }

    if (s.mode == Mode::Open) {
      open(now, "manual");
    } else if (s.mode == Mode::Close) {
      close("manual");
    } else if (sensorFault_) {
      close("fault");                                  // ไม่เชื่อค่าเซ็นเซอร์ที่เสีย → ปิดวาล์วไว้ก่อน
    } else if (filled_ > 0) {
      // --- โหมดอัตโนมัติ: นับเวลาต่อเนื่อง ---
      //   NTU > มาตรฐาน (น้ำขุ่น) ต่อเนื่อง openDelayS  → เปิดวาล์ว
      //   NTU ≤ มาตรฐาน (น้ำใส)  ต่อเนื่อง closeDelayS → ปิดวาล์ว
      bool above = ntu_ > s.thresholdNtu;
      if (above) { hasNormal_ = false; if (!hasAbove_)  { hasAbove_ = true;  aboveSince_ = now; } }
      else       { hasAbove_  = false; if (!hasNormal_) { hasNormal_ = true; normalSince_ = now; } }

      if (!valveOpen_ && above && now - aboveSince_ >= s.openDelayS * 1000UL) {
        open(now, "auto");
      }
      if (!above && now - normalSince_ >= s.closeDelayS * 1000UL) {
        if (valveOpen_) close("auto");
        maxOpenLock_ = false;                          // น้ำใสครบเวลาปิด → จบรอบวัดใหม่
      }
      // --- เปิดครบเวลาสูงสุด → ปิด แล้วเริ่มวัดความขุ่นใหม่ตามหลักการเดิม ---
      //   ยังขุ่นต่อเนื่องอีก openDelayS → เปิดรอบใหม่ · ใสต่อเนื่อง closeDelayS → ปิดค้าง
      if (valveOpen_ && s.maxOpenS > 0 && now - openedAt_ >= s.maxOpenS * 1000UL) {
        maxOpenLock_ = true;                           // = กำลังวัดใหม่หลังครบเวลาเปิด (แสดงบนเว็บ)
        close("max_open");
        emit("max_open", "max_open", ntu_);
        hasAbove_ = hasNormal_ = false;                // ล้างตัวนับ เริ่มนับเวลาใหม่จากค่าถัดไป
      }
    }
  }

  bool     valveOpen()   const { return valveOpen_; }
  bool     sensorFault() const { return sensorFault_; }
  bool     maxOpenLock() const { return maxOpenLock_; }
  float    ntu()         const { return ntu_; }
  float    voltage()     const { return voltage_; }
  uint32_t aboveForS(uint32_t now)  const { return hasAbove_  ? (now - aboveSince_) / 1000UL  : 0; }
  uint32_t normalForS(uint32_t now) const { return hasNormal_ ? (now - normalSince_) / 1000UL : 0; }

 private:
  void emit(const char* type, const char* reason, float ntu) { if (onEvent_) onEvent_(ctx_, type, reason, ntu); }
  void open(uint32_t now, const char* reason) {
    if (valveOpen_) return;
    valveOpen_ = true; openedAt_ = now; maxOpenLock_ = false;
    emit("valve_open", reason, ntu_);
  }
  void close(const char* reason) {
    if (!valveOpen_) return;
    valveOpen_ = false;
    emit("valve_close", reason, ntu_);
  }
  float median() const {
    float t[5];
    for (uint8_t i = 0; i < filled_; i++) t[i] = window_[i];
    for (uint8_t i = 1; i < filled_; i++) {
      float k = t[i]; int j = i - 1;
      while (j >= 0 && t[j] > k) { t[j + 1] = t[j]; j--; }
      t[j + 1] = k;
    }
    return t[filled_ / 2];
  }

  EventFn  onEvent_;
  void*    ctx_;
  float    window_[5] = {0, 0, 0, 0, 0};
  uint8_t  idx_ = 0, filled_ = 0, faultCount_ = 0;
  bool     hasAbove_ = false, hasNormal_ = false;
  uint32_t aboveSince_ = 0, normalSince_ = 0, openedAt_ = 0;
  bool     valveOpen_ = false, sensorFault_ = false, maxOpenLock_ = false;
  float    ntu_ = 0, voltage_ = 0;
  Mode     lastMode_ = Mode::Auto;
};

}  // namespace tv
