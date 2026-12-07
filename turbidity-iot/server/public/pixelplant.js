/* =====================================================================
 *  PixelPlant — แผนผังการไหลของน้ำแบบพิกเซลอาร์ต (canvas 256×104 พิกเซล)
 *  ขยายเต็มการ์ดด้วย CSS image-rendering: pixelated → ภาพคม เป็นบล็อกพิกเซล
 *  เดินภาพทีละเฟรมที่ 12 fps แบบแอนิเมชันเกมย้อนยุค
 *
 *  ใช้งาน:  PixelPlant.init(canvas)
 *           PixelPlant.set({ t, water:[r,g,b], valve, fault, online })
 *             t     = ระดับความขุ่น 0..1 (คุมปริมาณตะกอน)
 *             water = สีน้ำ (คำนวณจากค่า NTU ใน app.js)
 * ===================================================================== */
(function () {
  const W = 256, H = 104, FPS = 12;

  // ---------- จานสี (เข้ากับธีมกรมท่า) ----------
  const C = {
    bg: '#18223a', dot: '#1e2b48', outline: '#0b1222',
    metalHi: '#8aa2c6', metal: '#56709a', metalLo: '#3a4f74',
    inner: '#0f1729',
    fitting: '#3f5679', fittingHi: '#6b84aa',
    brassHi: '#f6dc96', brass: '#d2a347', brassLo: '#8e6a26',
    probe: '#1b2433', probeHi: '#3a4a66', band: '#2fd3c5',
    coil: '#222e45', coilHi: '#43587e',
    beam: '#ff5d7a', arrow: '#98a8c8', glass: '#cfe9ff',
    sediment: ['#7a5326', '#9b6a33', '#b9874b'],
    red: '#ff4b4b', green: '#3dff7a', amber: '#ffb547', grate: '#8aa0bd',
  };

  // ---------- เรขาคณิต (หน่วย = พิกเซลศิลป์) ----------
  const PIPE = { x0: 4, x1: 251, top: 36, bot: 43 };          // แถวน้ำ 36..43 (8 แถว)
  const TEE = { x0: 165, x1: 182 };
  const BR = { vx0: 170, vx1: 177, hy0: 69, hy1: 76, hx1: 225, v2x0: 218, v2x1: 225, yEnd: 95 };
  const VALVE = { x0: 190, x1: 205 };
  const CELL = { x0: 78, x1: 113, y0: 29, y1: 50 };

  // เส้นกลางท่อแยก (ใช้วิ่งสายน้ำ/ตะกอน)
  const BPATH = [];
  for (let y = 47; y <= 72; y++) BPATH.push([173, y]);
  for (let x = 174; x <= 221; x++) BPATH.push([x, 72]);
  for (let y = 73; y <= BR.yEnd; y++) BPATH.push([221, y]);
  const VALVE_IDX = BPATH.findIndex(([x, y]) => y === 72 && x >= VALVE.x0);

  let ctx, frame = 0, last = 0, acc = 0, running = false;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let st = { t: 0.1, water: [63, 183, 232], valve: false, fault: false, online: true };

  // ---------- เครื่องมือวาด ----------
  const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const P = (x, y, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1); };
  const hex = (rgb) => `rgb(${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(',')})`;
  const shade = (rgb, k) => hex(rgb.map((v) => (k > 0 ? v + (255 - v) * k : v * (1 + k))));
  // สุ่มแบบกำหนดค่าได้ (ภาพเดิมทุกครั้งที่โหลด)
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  // ---------- ตะกอน / หยดน้ำ ----------
  const MAIN_N = 44, BR_N = 16;
  const mainParts = Array.from({ length: MAIN_N }, (_, i) => ({
    x: PIPE.x0 + rnd() * (PIPE.x1 - PIPE.x0), row: PIPE.top + 1 + Math.floor(rnd() * 7),
    v: 0.8 + rnd() * 0.9, big: rnd() < 0.3, c: C.sediment[i % 3], rank: (i * 17) % MAIN_N,
  }));
  const brParts = Array.from({ length: BR_N }, (_, i) => ({
    i: rnd() * BPATH.length, off: Math.floor(rnd() * 5) - 2, v: 1 + rnd() * 0.8, c: C.sediment[i % 3], rank: (i * 7) % BR_N,
  }));
  let drops = [];

  // ---------- ส่วนประกอบ ----------
  function background() {
    R(0, 0, W, H, C.bg);
    for (let y = 4; y < H; y += 8) for (let x = 4; x < W; x += 8) P(x, y, C.dot);
  }

  function pipeShell(x, y, w, h) {            // ผนังท่อเหล็ก 3 พิกเซลรอบช่องน้ำ
    R(x - 3, y - 3, w + 6, h + 6, C.outline);
    R(x - 2, y - 2, w + 4, h + 4, C.metal);
    R(x - 2, y - 2, w + 4, 1, C.metalHi);
    R(x - 2, y + h + 1, w + 4, 1, C.metalLo);
    R(x, y, w, h, C.inner);
  }

  function waterRows(x, y, w, h, flowOff, moving) {
    const base = st.water;
    R(x, y, w, h, hex(base));
    R(x, y, w, 1, shade(base, 0.35));                          // แสงสะท้อนผิวน้ำ
    R(x, y + h - 2, w, 2, shade(base, -0.22));                 // เงาท้องท่อ
    if (!moving) return;
    for (let i = 0; i < w; i++) {
      const px = x + i;
      if (((px - flowOff) % 20 + 20) % 20 < 5) P(px, y + 2, shade(base, 0.55));        // สายน้ำ
      if (((px - flowOff - 9) % 28 + 28) % 28 < 3) P(px, y + 5, shade(base, 0.4));
      if (((px - flowOff * 2) % 9 + 9) % 9 === 0) P(px, y, shade(base, 0.7));          // ประกายผิวน้ำ
    }
  }

  function mainPipe() {
    pipeShell(PIPE.x0, PIPE.top, PIPE.x1 - PIPE.x0 + 1, 8);
    waterRows(PIPE.x0, PIPE.top, PIPE.x1 - PIPE.x0 + 1, 8, frame, st.online);
    // หน้าแปลนปลายท่อ
    for (const fx of [PIPE.x0 - 4, PIPE.x1 - 1]) {
      R(fx, PIPE.top - 6, 6, 20, C.outline);
      R(fx + 1, PIPE.top - 5, 4, 18, C.metal);
      R(fx + 1, PIPE.top - 5, 1, 18, C.metalHi);
    }
  }

  function branch() {
    // เปลือกท่อ (วาดก่อน แล้วค่อยใส่น้ำ)
    pipeShell(BR.vx0, PIPE.bot + 1, 8, BR.hy1 - PIPE.bot);
    pipeShell(BR.vx0, BR.hy0, BR.hx1 - BR.vx0 + 1, 8);
    pipeShell(BR.v2x0, BR.hy0, 8, BR.yEnd - BR.hy0 + 1);
    R(BR.vx0, PIPE.bot + 1, 8, BR.hy1 - PIPE.bot, C.inner);
    R(BR.vx0, BR.hy0, BR.hx1 - BR.vx0 + 1, 8, C.inner);
    R(BR.v2x0, BR.hy0, 8, BR.yEnd - BR.hy0 + 1, C.inner);
    R(BR.v2x0 - 3, BR.yEnd + 1, 14, 3, C.bg);                  // ปากท่อเปิดด้านล่าง

    const base = st.water, open = st.valve;
    // น้ำก่อนวาล์ว: มีน้ำเสมอ (นิ่งถ้าวาล์วปิด)
    R(BR.vx0, PIPE.bot + 1, 8, BR.hy1 - PIPE.bot, hex(base));
    R(BR.vx0, BR.hy0, VALVE.x0 - BR.vx0, 8, hex(base));
    R(BR.vx0, PIPE.bot + 1, 1, BR.hy1 - PIPE.bot, shade(base, 0.35));
    R(BR.vx0, BR.hy1 - 1, VALVE.x0 - BR.vx0, 2, shade(base, -0.22));
    // น้ำหลังวาล์ว: เฉพาะตอนเปิด
    if (open) {
      R(VALVE.x1 + 1, BR.hy0, BR.hx1 - VALVE.x1, 8, hex(base));
      R(BR.v2x0, BR.hy0, 8, BR.yEnd - BR.hy0 + 1, hex(base));
      R(BR.v2x0 + 7, BR.hy0, 1, BR.yEnd - BR.hy0 + 1, shade(base, -0.22));
      // สายน้ำวิ่งตามเส้นทางท่อแยก
      if (st.online) {
        BPATH.forEach(([x, y], i) => {
          if (((i - frame * 2) % 14 + 14) % 14 < 3) {
            P(x, y, shade(base, 0.55));
            P(x + (y === 72 ? 0 : 1), y + (y === 72 ? -1 : 0), shade(base, 0.4));
          }
        });
      }
    } else {
      // ระดับน้ำนิ่ง: ประกายเบา ๆ ช้า ๆ
      if (((frame >> 3) % 2) === 0) P(BR.vx0 + 3, BR.hy0 - 6, shade(base, 0.6));
    }
  }

  function tee() {
    R(TEE.x0, PIPE.top - 6, TEE.x1 - TEE.x0 + 1, 20, C.outline);
    R(TEE.x0 + 1, PIPE.top - 5, TEE.x1 - TEE.x0 - 1, 18, C.fitting);
    R(TEE.x0 + 1, PIPE.top - 5, TEE.x1 - TEE.x0 - 1, 1, C.fittingHi);
    R(TEE.x0 + 1, PIPE.top - 5, 1, 18, C.fittingHi);
    for (const [bx, by] of [[TEE.x0 + 3, PIPE.top - 3], [TEE.x1 - 3, PIPE.top - 3], [TEE.x0 + 3, PIPE.bot + 3], [TEE.x1 - 3, PIPE.bot + 3]]) P(bx, by, C.metalHi);
  }

  function particles() {
    if (st.fault) return;
    const vis = Math.round(MAIN_N * (0.1 + 0.9 * st.t));
    for (const p of mainParts) {
      if (st.online && !reduce) { p.x += p.v; if (p.x > PIPE.x1) { p.x = PIPE.x0; p.row = PIPE.top + 1 + Math.floor(rnd() * 7); } }
      if (p.rank >= vis) continue;
      const x = Math.floor(p.x);
      if (x >= TEE.x0 && x <= TEE.x1) continue;                // ซ่อนหลังข้อต่อ
      P(x, p.row, p.c);
      if (p.big) { P(x + 1, p.row, p.c); P(x, p.row - 1, C.sediment[2]); }
    }
    if (!st.valve) return;
    const bvis = Math.round(BR_N * (0.15 + 0.85 * st.t));
    for (const p of brParts) {
      if (st.online && !reduce) { p.i += p.v; if (p.i >= BPATH.length) p.i = 0; }
      if (p.rank >= bvis) continue;
      const idx = Math.floor(p.i);
      if (idx >= VALVE_IDX - 1 && idx <= VALVE_IDX + 16) continue; // ซ่อนในตัววาล์ว
      const [x, y] = BPATH[idx];
      if (y === 72) P(x, y + p.off, p.c); else P(x + p.off, y, p.c);
    }
  }

  function sensor() {
    // เซลล์แก้ว (โปร่งแสง)
    ctx.globalAlpha = 0.22; R(CELL.x0, CELL.y0, CELL.x1 - CELL.x0 + 1, CELL.y1 - CELL.y0 + 1, C.glass); ctx.globalAlpha = 1;
    const ow = CELL.x1 - CELL.x0 + 1, oh = CELL.y1 - CELL.y0 + 1;
    R(CELL.x0 + 2, CELL.y0, ow - 4, 1, C.glass); R(CELL.x0 + 2, CELL.y1, ow - 4, 1, C.glass);
    R(CELL.x0, CELL.y0 + 2, 1, oh - 4, C.glass); R(CELL.x1, CELL.y0 + 2, 1, oh - 4, C.glass);
    P(CELL.x0 + 1, CELL.y0 + 1, C.glass); P(CELL.x1 - 1, CELL.y0 + 1, C.glass);
    P(CELL.x0 + 1, CELL.y1 - 1, C.glass); P(CELL.x1 - 1, CELL.y1 - 1, C.glass);
    R(CELL.x0 + 3, CELL.y0 + 2, 6, 1, '#ffffff'); P(CELL.x0 + 2, CELL.y0 + 3, '#ffffff'); // ประกายกระจก

    // ลำแสงอินฟราเรดของเซ็นเซอร์
    if (!st.fault) {
      const flick = ((frame >> 1) % 4);
      for (let y = CELL.y0 + 1; y <= PIPE.bot; y++) {
        ctx.globalAlpha = Math.max(0.15, 0.95 - (y - CELL.y0) * 0.05) * (flick === 0 ? 0.6 : 1);
        R(94, y, 4, 1, C.beam);
        if ((y + frame) % 3 === 0) R(93, y, 1, 1, C.beam), R(98, y, 1, 1, C.beam);
      }
      ctx.globalAlpha = 1;
    }

    // หัวโพรบ
    R(90, 11, 12, 19, C.outline);
    R(91, 12, 10, 17, C.probe);
    R(91, 12, 1, 17, C.probeHi);
    R(91, 26, 10, 3, st.fault ? C.red : C.band);
    const blink = st.fault ? (frame % 4 < 2) : (frame % 16 < 11);
    R(95, 16, 2, 2, blink ? (st.fault ? C.red : C.green) : '#14301f');
    // สายเคเบิล (บันได)
    const cable = [[95, 10], [95, 9], [95, 8], [96, 7], [97, 7], [98, 7], [99, 6], [100, 6], [101, 5], [102, 5], [103, 5], [104, 4], [105, 4], [106, 3], [107, 3], [108, 2], [109, 2], [110, 1], [111, 1]];
    for (const [x, y] of cable) { P(x, y, C.outline); P(x, y + 1, C.probe); }
  }

  function valve() {
    const y0 = BR.hy0 - 4, y1 = BR.hy1 + 4;
    R(VALVE.x0 - 1, y0 - 1, VALVE.x1 - VALVE.x0 + 3, y1 - y0 + 3, C.outline);
    R(VALVE.x0, y0, VALVE.x1 - VALVE.x0 + 1, y1 - y0 + 1, C.brass);
    R(VALVE.x0, y0, VALVE.x1 - VALVE.x0 + 1, 2, C.brassHi);
    R(VALVE.x0, y0, 1, y1 - y0 + 1, C.brassHi);
    R(VALVE.x0, y1 - 1, VALVE.x1 - VALVE.x0 + 1, 2, C.brassLo);
    R(VALVE.x1, y0, 1, y1 - y0 + 1, C.brassLo);
    for (const [bx, by] of [[VALVE.x0 + 2, y0 + 3], [VALVE.x1 - 2, y0 + 3], [VALVE.x0 + 2, y1 - 3], [VALVE.x1 - 2, y1 - 3]]) P(bx, by, C.brassLo);
    // คอยล์โซลินอยด์
    R(192, 50, 12, 15, C.outline);
    R(193, 51, 10, 13, C.coil);
    R(193, 51, 1, 13, C.coilHi);
    R(195, 47, 6, 3, C.outline); R(196, 48, 4, 2, C.coilHi);
    const ledOn = st.valve ? (frame % 12 < 9) : true;
    R(197, 55, 2, 2, st.valve ? (ledOn ? C.green : '#14301f') : C.red);
    // ลูกศรสถานะบนตัววาล์ว
    if (st.valve) { R(196, 59, 4, 1, C.amber); P(199, 58, C.amber); P(199, 60, C.amber); }
    else { R(196, 59, 4, 1, '#5b6b8a'); }
  }

  function drain() {
    for (let x = BR.v2x0 - 6; x <= BR.v2x1 + 6; x += 2) R(x, 99, 1, 2, C.grate);
    R(BR.v2x0 - 6, 101, BR.v2x1 - BR.v2x0 + 13, 1, C.grate);
    if (!st.valve) { drops = []; return; }
    if (st.online && !reduce && frame % 2 === 0) drops.push({ x: BR.v2x0 + 1 + Math.floor(rnd() * 6), y: BR.yEnd + 1, v: 0.6 });
    const base = st.water;
    for (const d of drops) {
      if (st.online && !reduce) { d.y += d.v; d.v += 0.35; }
      P(d.x, Math.floor(d.y), shade(base, 0.2));
      P(d.x, Math.floor(d.y) - 1, shade(base, 0.45));
    }
    drops = drops.filter((d) => d.y < H);
    // กระเซ็นที่ตะแกรง
    if (frame % 3 === 0) { P(BR.v2x0 - 1, 98, shade(base, 0.5)); P(BR.v2x1 + 1, 97, shade(base, 0.5)); }
  }

  function arrows() {
    const draw = (x0, y) => {
      R(x0, y, 18, 2, C.arrow);                                  // ด้ามลูกศรหนา 2 พิกเซล
      for (let k = 0; k < 4; k++) R(x0 + 15 + k, y - 3 + k, 1, 8 - 2 * k, C.arrow);  // หัวลูกศรขั้นบันได
    };
    const shift = st.online && !reduce ? (frame >> 1) % 4 : 0;   // ลูกศรขยับไปข้างหน้า
    draw(8 + shift, 25);
    draw(224 + shift, 25);
  }

  function draw() {
    background();
    arrows();
    branch();
    mainPipe();
    particles();
    tee();
    sensor();
    valve();
    drain();
  }

  function loop(ts) {
    if (!running) return;
    const dt = ts - (last || ts); last = ts; acc += dt;
    if (acc >= 1000 / FPS) {
      acc %= 1000 / FPS;
      if (st.online && !reduce) frame++;
      draw();
    }
    requestAnimationFrame(loop);
  }

  window.PixelPlant = {
    init(canvas) {
      ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      draw();
      running = true;
      requestAnimationFrame(loop);
    },
    set(next) {
      st = { ...st, ...next };
      if (ctx) draw();
    },
  };
})();
