#!/usr/bin/env python3
# จำลองขั้นตอนที่ Arduino IDE ทำกับไฟล์ .ino ก่อนคอมไพล์: สร้าง prototype ของทุกฟังก์ชัน
# แล้วแทรกไว้ก่อนฟังก์ชันแรก — ถ้าฟังก์ชันใช้ struct ที่ประกาศไว้ใต้ลงไป จะคอมไพล์ไม่ผ่าน
# (เช่น error: 'Civil' does not name a type) ซึ่งการคอมไพล์ด้วย g++ ตรงๆ จับไม่ได้
#   python3 arduino_prototypes.py input.ino output.cpp
import re, sys
lines = open(sys.argv[1], encoding='utf-8').read().split('\n')
pat = re.compile(r'^((?:static\s+)?[A-Za-z_][\w:<>]*\s*[&*]?\s+[A-Za-z_]\w*\([^;{]*\))\s*(?:const\s*)?\{')
first, protos = None, []
for i, l in enumerate(lines):
    m = pat.match(l)
    if m and not re.match(r'(return|else|if|struct|class|while|for|switch)\b', l):
        if first is None: first = i
        protos.append(re.sub(r'\s*=\s*[^,)]+', '', m.group(1)) + ';')
lines[first:first] = protos
open(sys.argv[2], 'w', encoding='utf-8').write('\n'.join(lines))
print(f'{len(protos)} prototypes inserted before line {first + 1}')
