#!/bin/sh
# ทดสอบรุ่น Firebase (+ Apps Script) ทั้งหมดกับ Firebase Emulator + ตัวจำลอง LINE (ไม่ต้องมีโปรเจกต์จริง/ไม่ต้องมีบอร์ด/ไม่ส่ง LINE จริง)
#   ต้องมี: Node 18+, Java 21+, g++ และ (ถ้าจะทดสอบหน้าเว็บ) Playwright + Chromium
#   ใช้:  sh firebase/test/run_tests.sh          → ทดสอบเฟิร์มแวร์ + กฎความปลอดภัย
#         WEB=1 sh firebase/test/run_tests.sh    → + ทดสอบหน้าเว็บบนมือถือจำลอง (iPhone 13)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
FB=$(dirname "$HERE")
WORK=${WORK:-$(mktemp -d)}
mkdir -p "$WORK"
cd "$WORK"
[ -f package.json ] || npm init -y >/dev/null
# firebase-tools 14 ใช้ Java 21 ได้ (รุ่น 15+ ต้องการ Java ใหม่กว่า)
[ -d node_modules/firebase-tools ] || npm i --no-audit --no-fund firebase-tools@14 firebase@13.5.1 >/dev/null
[ -d node_modules/jsqr ] || npm i --no-audit --no-fund jsqr@1.4.0 >/dev/null   # อ่านคิวอาร์โค้ดในการทดสอบหน้าเว็บ
cp "$FB/firebase.json" "$FB/database.rules.json" .

if ! curl -s -o /dev/null http://127.0.0.1:9000/.json; then
  echo "เริ่ม Firebase Emulator (auth:9099, database:9000)..."
  npx firebase emulators:start --only database,auth --project demo-aquaguard > emu.log 2>&1 &
  EMU=$!
  trap 'kill $EMU 2>/dev/null' EXIT
  i=0; until curl -s -o /dev/null http://127.0.0.1:9099/ && curl -s -o /dev/null http://127.0.0.1:9000/.json; do
    i=$((i+1)); [ $i -gt 60 ] && { cat emu.log; exit 1; }; sleep 1; done
fi

if ! curl -s -o /dev/null http://127.0.0.1:9110/__log; then
  echo "เริ่มตัวจำลอง LINE Messaging API (:9110)..."
  node "$HERE/line-mock.js" > line-mock.log 2>&1 &
  LINEMOCK=$!
  trap 'kill $LINEMOCK ${EMU:-} 2>/dev/null' EXIT
  sleep 1
fi

CXX=${CXX:-g++}
FLAGS="-std=c++17 -Wall -Wextra -Werror -pthread -I$HERE/stubs -I$FB/../firmware/test/vendor -I$FB/firmware/aquaguard_firebase"
echo "== คอมไพล์เฟิร์มแวร์ Firebase ($CXX) =="
$CXX $FLAGS "$HERE/test_fb_firmware.cpp" -o fbt
$CXX $FLAGS "$HERE/device_sim.cpp" -o devsim
echo "== ตรวจแบบ Arduino IDE (สร้าง prototype ก่อนฟังก์ชันแรก) =="
python3 "$HERE/arduino_prototypes.py" "$FB/firmware/aquaguard_firebase/aquaguard_firebase.ino" "$WORK/ino_proto.cpp"
sed "s#../firmware/aquaguard_firebase/aquaguard_firebase.ino#$WORK/ino_proto.cpp#" "$HERE/device_sim.cpp" > "$WORK/ds_proto.cpp"
$CXX $FLAGS -I"$HERE" -fsyntax-only "$WORK/ds_proto.cpp"
echo "== ทดสอบเฟิร์มแวร์ + กฎฐานข้อมูล =="
./fbt
echo "== ทดสอบ Google Apps Script (Code.gs) =="
node "$HERE/gas-test.js"

if [ -n "$WEB" ]; then
  echo "== ทดสอบหน้าเว็บ (มือถือจำลอง) =="
  node "$FB/web/build.js"
  E2E_OUT="$WORK/e2e" JSQR="$WORK/node_modules/jsqr" FIREBASE_SDK_DIR="$WORK/node_modules/firebase" DEVSIM="$WORK/devsim" node "$HERE/e2e-web.js"
  echo "ภาพหน้าจอ: $WORK/e2e"
fi
