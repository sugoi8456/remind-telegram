// ===== โหมดเดโม: จำลองเซิร์ฟเวอร์และบอร์ด ESP32 ในเบราว์เซอร์ (ไม่ต้องรันเซิร์ฟเวอร์) =====
(function () {
  sessionStorage.setItem('adminPw', 'demo');   // เดโม: ไม่ต้องใส่รหัสผู้ดูแล
  const STATS = {"daily":[{"day":"2026-11-09","blowdowns":0,"open_min":0,"avg_ntu":2.33,"max_ntu":3.46,"turbid_min":0},{"day":"2026-11-10","blowdowns":1,"open_min":3.8,"avg_ntu":2.21,"max_ntu":10.41,"turbid_min":3},{"day":"2026-11-11","blowdowns":0,"open_min":0,"avg_ntu":2.23,"max_ntu":3.48,"turbid_min":0},{"day":"2026-11-12","blowdowns":0,"open_min":0,"avg_ntu":2.26,"max_ntu":3.23,"turbid_min":0},{"day":"2026-11-13","blowdowns":2,"open_min":5.7,"avg_ntu":2.27,"max_ntu":16.34,"turbid_min":4.6},{"day":"2026-11-14","blowdowns":0,"open_min":0,"avg_ntu":2.22,"max_ntu":3.21,"turbid_min":0},{"day":"2026-11-15","blowdowns":0,"open_min":0,"avg_ntu":2.31,"max_ntu":3.25,"turbid_min":0},{"day":"2026-11-16","blowdowns":3,"open_min":12.5,"avg_ntu":2.29,"max_ntu":12.22,"turbid_min":10},{"day":"2026-11-17","blowdowns":0,"open_min":0,"avg_ntu":2.21,"max_ntu":3.1,"turbid_min":0},{"day":"2026-11-18","blowdowns":3,"open_min":7.8,"avg_ntu":2.22,"max_ntu":16.27,"turbid_min":6.3},{"day":"2026-11-19","blowdowns":1,"open_min":4.2,"avg_ntu":2.17,"max_ntu":10.47,"turbid_min":3.4},{"day":"2026-11-20","blowdowns":0,"open_min":0,"avg_ntu":2.27,"max_ntu":3.24,"turbid_min":0},{"day":"2026-11-21","blowdowns":0,"open_min":0,"avg_ntu":2.24,"max_ntu":3.31,"turbid_min":0},{"day":"2026-11-22","blowdowns":4,"open_min":14.8,"avg_ntu":2.31,"max_ntu":13.98,"turbid_min":11.8},{"day":"2026-11-23","blowdowns":2,"open_min":9.5,"avg_ntu":2.27,"max_ntu":14.06,"turbid_min":7.6},{"day":"2026-11-24","blowdowns":2,"open_min":7.6,"avg_ntu":2.29,"max_ntu":14.78,"turbid_min":6.1},{"day":"2026-11-25","blowdowns":1,"open_min":2.1,"avg_ntu":2.29,"max_ntu":9.71,"turbid_min":1.7},{"day":"2026-11-26","blowdowns":1,"open_min":3,"avg_ntu":2.31,"max_ntu":13.67,"turbid_min":2.4},{"day":"2026-11-27","blowdowns":3,"open_min":9.2,"avg_ntu":2.27,"max_ntu":13.83,"turbid_min":7.4},{"day":"2026-11-28","blowdowns":1,"open_min":1.6,"avg_ntu":2.19,"max_ntu":13.45,"turbid_min":1.3},{"day":"2026-11-29","blowdowns":1,"open_min":5.8,"avg_ntu":2.38,"max_ntu":15.17,"turbid_min":4.7},{"day":"2026-11-30","blowdowns":1,"open_min":1.6,"avg_ntu":2.3,"max_ntu":15.53,"turbid_min":1.3},{"day":"2026-12-01","blowdowns":5,"open_min":14.3,"avg_ntu":2.27,"max_ntu":15.69,"turbid_min":11.5},{"day":"2026-12-02","blowdowns":1,"open_min":5.1,"avg_ntu":2.31,"max_ntu":16.13,"turbid_min":4.1},{"day":"2026-12-03","blowdowns":0,"open_min":0,"avg_ntu":2.18,"max_ntu":3.43,"turbid_min":0},{"day":"2026-12-04","blowdowns":0,"open_min":0,"avg_ntu":2.25,"max_ntu":3.05,"turbid_min":0},{"day":"2026-12-05","blowdowns":0,"open_min":0,"avg_ntu":2.29,"max_ntu":3.34,"turbid_min":0},{"day":"2026-12-06","blowdowns":1,"open_min":2,"avg_ntu":2.33,"max_ntu":11.26,"turbid_min":1.6},{"day":"2026-12-07","blowdowns":1,"open_min":3.5,"avg_ntu":2.14,"max_ntu":14.18,"turbid_min":2.8},{"day":"2026-12-08","blowdowns":0,"open_min":0,"avg_ntu":2.24,"max_ntu":3.38,"turbid_min":0}],"monthly":{"2025":[{"month":"2025-01","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-02","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-03","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-04","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-05","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-06","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-07","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-08","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-09","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-10","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-11","blowdowns":21,"open_min":75.4,"avg_ntu":2.24,"min_ntu":1.0,"max_ntu":15.98,"turbid_hours":1.01},{"month":"2025-12","blowdowns":15,"open_min":56.7,"avg_ntu":2.24,"min_ntu":1.0,"max_ntu":15.99,"turbid_hours":0.76}],"2026":[{"month":"2026-01","blowdowns":22,"open_min":58.3,"avg_ntu":2.23,"min_ntu":1.0,"max_ntu":16.34,"turbid_hours":0.78},{"month":"2026-02","blowdowns":28,"open_min":101.3,"avg_ntu":2.24,"min_ntu":1.0,"max_ntu":16.23,"turbid_hours":1.35},{"month":"2026-03","blowdowns":33,"open_min":100.8,"avg_ntu":2.24,"min_ntu":1.0,"max_ntu":16.43,"turbid_hours":1.34},{"month":"2026-04","blowdowns":31,"open_min":108.1,"avg_ntu":2.26,"min_ntu":1.0,"max_ntu":16.47,"turbid_hours":1.44},{"month":"2026-05","blowdowns":21,"open_min":80.7,"avg_ntu":2.24,"min_ntu":1.01,"max_ntu":16.38,"turbid_hours":1.08},{"month":"2026-06","blowdowns":58,"open_min":202.9,"avg_ntu":3.5,"min_ntu":2.25,"max_ntu":16.49,"turbid_hours":2.71},{"month":"2026-07","blowdowns":55,"open_min":200,"avg_ntu":3.5,"min_ntu":2.25,"max_ntu":16.34,"turbid_hours":2.67},{"month":"2026-08","blowdowns":76,"open_min":299.3,"avg_ntu":3.5,"min_ntu":2.25,"max_ntu":16.38,"turbid_hours":3.99},{"month":"2026-09","blowdowns":53,"open_min":179.1,"avg_ntu":3.49,"min_ntu":2.25,"max_ntu":16.48,"turbid_hours":2.39},{"month":"2026-10","blowdowns":47,"open_min":158.2,"avg_ntu":3.49,"min_ntu":2.25,"max_ntu":15.88,"turbid_hours":2.11},{"month":"2026-11","blowdowns":30,"open_min":107.1,"avg_ntu":2.26,"min_ntu":1.0,"max_ntu":16.34,"turbid_hours":1.43},{"month":"2026-12","blowdowns":8,"open_min":24.9,"avg_ntu":2.25,"min_ntu":1.01,"max_ntu":16.13,"turbid_hours":0.33}]},"yearly":[{"year":"2026","blowdowns":462,"open_hours":27.01,"avg_ntu":2.81,"max_ntu":16.49,"turbid_hours":21.61},{"year":"2025","blowdowns":36,"open_hours":2.2,"avg_ntu":2.24,"max_ntu":15.99,"turbid_hours":1.76}]};
  const cfg = { threshold_ntu: 5, open_delay_s: 10, close_delay_s: 10, max_open_s: 30, clean_voltage: 4.2,
    mode: 'auto', alert_on_open: 1, alert_on_close: 1, alert_offline: 1, daily_summary_hour: 18 };
  const fmt = (ts) => new Date(ts).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  const readings = [], events = [];
  let ntu = 2, spikeUntil = 0, valve = 0, aboveSince = 0, normalSince = 0, lock = false, blow = null, nextSpike = Date.now() + 8000;
  const counts = { today: { count: 3, open_s: 640 }, month: { count: 8, open_s: 1497 }, year: { count: 462, open_s: 97247 }, total: 498 };
  function ev(type, level, message, ts = Date.now()) { events.unshift({ id: events.length + 1, ts, type, level, message }); }

  // แผงเดโม: บังคับ 'turbid' / 'clear' หรือ null = สุ่มอัตโนมัติ
  let force = null;
  function target(now) {
    if (force === 'turbid') return 7.5 + Math.random() * 1.5;
    if (force === 'clear') return 1.6 + Math.random() * 0.6;
    if (now >= nextSpike && now > spikeUntil) { spikeUntil = now + 25000 + Math.random() * 20000; nextSpike = spikeUntil + 60000 + Math.random() * 40000; }
    return now < spikeUntil ? 9 + Math.random() * 5 : 1.75 + Math.random() * 1;
  }
  function step(now, quiet) {
    const t = quiet ? 1.9 + Math.random() * 0.9 : target(now);
    ntu = Math.max(0, ntu + (t - ntu) * 0.25 + (Math.random() - 0.5) * 0.3);
    const v = +ntu.toFixed(1);
    if (!quiet) {
      if (cfg.mode !== 'auto') lock = false;
      if (cfg.mode === 'open' && !valve) open(now, v, 'manual');
      else if (cfg.mode === 'close' && valve) close(now, v, 'manual');
      else if (cfg.mode === 'auto') {
        const above = v > cfg.threshold_ntu;
        if (above) { normalSince = 0; aboveSince ||= now; } else { aboveSince = 0; normalSince ||= now; }
        // น้ำขุ่น (> มาตรฐาน) ต่อเนื่อง → เปิด · น้ำใสต่อเนื่อง → ปิด · เปิดครบ max_open → ปิดแล้ววัดใหม่
        if (!valve && above && now - aboveSince >= cfg.open_delay_s * 1000) { open(now, v, 'auto'); lock = false; }
        if (!above && now - normalSince >= cfg.close_delay_s * 1000) { if (valve) close(now, v, 'auto'); lock = false; }
        if (valve && cfg.max_open_s > 0 && now - blow.start_ts >= cfg.max_open_s * 1000) { close(now, v, 'max_open'); lock = true; aboveSince = normalSince = 0; }
      }
      if (blow) blow.peak_ntu = Math.max(blow.peak_ntu, v);
    }
    return v;
  }
  function open(now, v, why) {
    valve = 1; blow = { start_ts: now, start_ntu: v, peak_ntu: v };
    ev('valve_open', 'warning', `🚰 เปิดวาล์ว${why === 'manual' ? ' (สั่งเอง)' : ' — น้ำขุ่นเกินมาตรฐาน'}\nความขุ่น ${v} NTU (มาตรฐาน ${cfg.threshold_ntu} NTU)`, now);
  }
  function close(now, v, why) {
    const dur = (now - blow.start_ts) / 1000;
    valve = 0; counts.today.count++; counts.month.count++; counts.year.count++; counts.total++;
    counts.today.open_s += dur; counts.month.open_s += dur; counts.year.open_s += dur;
    const head = { auto: '✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน', max_open: '⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด', manual: '✅ ปิดวาล์ว (สั่งเอง)' }[why];
    ev('valve_close', why === 'max_open' ? 'warning' : 'good', `${head}\nความขุ่น ${v} NTU · เปิดนาน ${Math.round(dur)} วินาที · สูงสุด ${blow.peak_ntu} NTU`, now);
    blow = null;
  }

  // ประวัติย้อนหลัง 6 ชม. (ทุก 20 วินาที) + เหตุการณ์ตัวอย่าง
  const t0 = Date.now();
  for (let ts = t0 - 6 * 3600e3; ts < t0; ts += 20000) {
    const k = Math.floor((t0 - ts) / 60000);
    const burst = (k > 95 && k < 101) || (k > 230 && k < 236) || (k > 300 && k < 303);
    const v = burst ? +(8.5 + Math.random() * 4.5).toFixed(2) : step(ts, true);
    readings.push({ ts, ntu: v, valve: k === 100 || k === 235 ? 1 : 0 });     // เปิดระบายต้นช่วงน้ำขุ่น (ไม่เกิน 30 วิ)
  }
  ntu = 2.1;
  ev('valve_open', 'warning', '🚰 เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน\nความขุ่น 10.7 NTU (มาตรฐาน 5 NTU)', t0 - 235 * 60000);
  ev('valve_close', 'warning', '⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด\nความขุ่น 9.4 NTU · เปิดนาน 30 วินาที', t0 - 235 * 60000 + 30000);
  ev('valve_open', 'warning', '🚰 เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน\nความขุ่น 8.8 NTU (มาตรฐาน 5 NTU)', t0 - 100 * 60000);
  ev('valve_close', 'good', '✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน\nความขุ่น 2.1 NTU · เปิดนาน 22 วินาที', t0 - 100 * 60000 + 22000);
  ev('online', 'good', '📶 อุปกรณ์กลับมาออนไลน์ (โหมดเดโม)', t0);

  let cur = 2.1, lastRec = 0;
  setInterval(() => {
    const now = Date.now(); cur = step(now, false);
    if (now - lastRec >= 2000) { readings.push({ ts: now, ntu: cur, valve }); lastRec = now; }
    while (readings.length && readings[0].ts < now - 7 * 3600e3) readings.shift();
  }, 500);

  function status() {
    const now = Date.now(), above = cur > cfg.threshold_ntu;
    return { now, online: true,
      device: { device_id: 'demo', last_seen: now - 800, ntu: cur, voltage: 3.9, valve, sensor_fault: 0, max_open_lock: lock ? 1 : 0,
        above_for_s: aboveSince ? Math.round((now - aboveSince) / 1000) : 0,
        normal_for_s: normalSince ? Math.round((now - normalSince) / 1000) : 0,
        rssi: -55, uptime_s: Math.round((now - t0) / 1000) + 3600, fw: 'demo', mode: cfg.mode },
      config: { ...cfg }, open_blowdown: blow ? { ...blow } : null, counts: JSON.parse(JSON.stringify(counts)),
      line: { enabled: true, recipients: 2 } };
  }
  const recipients = [{ id: 'U1234567890demo', type: 'user', name: 'ผู้ดูแลระบบ', active: 1 }, { id: 'C0987654321demo', type: 'group', name: 'กลุ่มช่างซ่อมบำรุง', active: 1 }];

  function route(method, url, body) {
    const u = new URL(url, 'http://demo'), p = u.pathname, q = u.searchParams;
    if (p === '/api/status') return status();
    if (p === '/api/readings') { const from = Date.now() - (+q.get('minutes') || 60) * 60000; return readings.filter((r) => r.ts >= from); }
    if (p === '/api/events') return events.slice(0, +q.get('limit') || 40);
    if (p === '/api/stats/daily') return STATS.daily;
    if (p === '/api/stats/monthly') return STATS.monthly[q.get('year')] || STATS.monthly['2026'].map((m) => ({ ...m, month: q.get('year') + m.month.slice(4), blowdowns: 0, open_min: 0, avg_ntu: null, min_ntu: null, max_ntu: null, turbid_hours: 0 }));
    if (p === '/api/stats/yearly') return STATS.yearly;
    if (p === '/api/config' && method === 'PUT') {
      const prevMode = cfg.mode; Object.assign(cfg, body);
      if (body.mode && body.mode !== prevMode) ev('mode', 'info', `🛠️ เปลี่ยนโหมดวาล์วเป็น ${body.mode}`);
      return { ok: true, config: cfg };
    }
    if (p === '/api/line/recipients') return recipients;
    if (p.startsWith('/api/line/recipients/') && method === 'DELETE') { const i = recipients.findIndex((r) => p.endsWith(encodeURIComponent(r.id))); if (i >= 0) recipients.splice(i, 1); return { ok: true }; }
    if (p === '/api/line/test') return { ok: true, sent: recipients.length };
    if (p === '/api/calibrate') { cfg.clean_voltage = 3.9; return { ok: true, clean_voltage: 3.9 }; }
    return null;
  }
  window.AQ_DEMO = {
    set(m) {                                              // m: 'turbid' | 'clear' | null
      force = m; spikeUntil = 0; nextSpike = Date.now() + (m ? 1e12 : 90000);
      if (m === 'turbid') { ntu = Math.max(ntu, 7.2); cur = +ntu.toFixed(1); }
      if (m === 'clear') { ntu = Math.min(ntu, 2.2); cur = +ntu.toFixed(1); }
      if (m === 'clear' && cfg.mode === 'auto') aboveSince = 0;
    },
    get mode() { return force; }, get ntu() { return cur; }, get valve() { return valve; }, get cfg() { return cfg; },
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, opts);
    const data = route((opts.method || 'GET').toUpperCase(), url, opts.body ? JSON.parse(opts.body) : null);
    await new Promise((r) => setTimeout(r, 60));
    return new Response(JSON.stringify(data ?? { error: 'not found' }), { status: data ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
  };
})();
