#!/usr/bin/env sh
# ทดสอบเฟิร์มแวร์บนคอมพิวเตอร์ (ต้องมี g++ หรือ clang++) — ไม่ต้องมีบอร์ด ESP32
#   cd firmware/test && sh run_tests.sh
set -e
cd "$(dirname "$0")"
CXX="${CXX:-g++}"
OUT="${TMPDIR:-/tmp}"
echo "== 1) ตรรกะควบคุมวาล์ว (controller.h) =="
$CXX -std=c++17 -Wall -Wextra -Werror -I../turbidity_valve test_controller.cpp -o "$OUT/aq_test_controller"
"$OUT/aq_test_controller"
echo
echo "== 2) เฟิร์มแวร์ทั้งไฟล์ (turbidity_valve.ino + ArduinoJson v7 + ESP32 API จำลอง) =="
$CXX -std=c++17 -Wall -Wextra -Istubs -Ivendor -I../turbidity_valve test_firmware.cpp -o "$OUT/aq_test_firmware"
"$OUT/aq_test_firmware"
