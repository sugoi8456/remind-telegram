// ===== โหมดเดโม: จำลองเซิร์ฟเวอร์และบอร์ด ESP32 ในเบราว์เซอร์ (ไม่ต้องรันเซิร์ฟเวอร์) =====
(function () {
  sessionStorage.setItem('adminPw', 'demo');   // เดโม: ไม่ต้องใส่รหัสผู้ดูแล
  const STATS = {"daily":[{"day":"2026-11-09","blowdowns":0,"open_min":0,"avg_ntu":46.7,"max_ntu":69.3,"turbid_min":0},{"day":"2026-11-10","blowdowns":1,"open_min":3.8,"avg_ntu":44.2,"max_ntu":208.2,"turbid_min":3},{"day":"2026-11-11","blowdowns":0,"open_min":0,"avg_ntu":44.6,"max_ntu":69.5,"turbid_min":0},{"day":"2026-11-12","blowdowns":0,"open_min":0,"avg_ntu":45.3,"max_ntu":64.6,"turbid_min":0},{"day":"2026-11-13","blowdowns":2,"open_min":5.7,"avg_ntu":45.5,"max_ntu":326.8,"turbid_min":4.6},{"day":"2026-11-14","blowdowns":0,"open_min":0,"avg_ntu":44.4,"max_ntu":64.2,"turbid_min":0},{"day":"2026-11-15","blowdowns":0,"open_min":0,"avg_ntu":46.1,"max_ntu":65.1,"turbid_min":0},{"day":"2026-11-16","blowdowns":3,"open_min":12.5,"avg_ntu":45.7,"max_ntu":244.5,"turbid_min":10},{"day":"2026-11-17","blowdowns":0,"open_min":0,"avg_ntu":44.1,"max_ntu":62,"turbid_min":0},{"day":"2026-11-18","blowdowns":3,"open_min":7.8,"avg_ntu":44.4,"max_ntu":325.5,"turbid_min":6.3},{"day":"2026-11-19","blowdowns":1,"open_min":4.2,"avg_ntu":43.3,"max_ntu":209.4,"turbid_min":3.4},{"day":"2026-11-20","blowdowns":0,"open_min":0,"avg_ntu":45.4,"max_ntu":64.8,"turbid_min":0},{"day":"2026-11-21","blowdowns":0,"open_min":0,"avg_ntu":44.7,"max_ntu":66.3,"turbid_min":0},{"day":"2026-11-22","blowdowns":4,"open_min":14.8,"avg_ntu":46.3,"max_ntu":279.6,"turbid_min":11.8},{"day":"2026-11-23","blowdowns":2,"open_min":9.5,"avg_ntu":45.4,"max_ntu":281.2,"turbid_min":7.6},{"day":"2026-11-24","blowdowns":2,"open_min":7.6,"avg_ntu":45.8,"max_ntu":295.5,"turbid_min":6.1},{"day":"2026-11-25","blowdowns":1,"open_min":2.1,"avg_ntu":45.9,"max_ntu":194.3,"turbid_min":1.7},{"day":"2026-11-26","blowdowns":1,"open_min":3,"avg_ntu":46.1,"max_ntu":273.3,"turbid_min":2.4},{"day":"2026-11-27","blowdowns":3,"open_min":9.2,"avg_ntu":45.4,"max_ntu":276.7,"turbid_min":7.4},{"day":"2026-11-28","blowdowns":1,"open_min":1.6,"avg_ntu":43.7,"max_ntu":269,"turbid_min":1.3},{"day":"2026-11-29","blowdowns":1,"open_min":5.8,"avg_ntu":47.6,"max_ntu":303.4,"turbid_min":4.7},{"day":"2026-11-30","blowdowns":1,"open_min":1.6,"avg_ntu":46,"max_ntu":310.6,"turbid_min":1.3},{"day":"2026-12-01","blowdowns":5,"open_min":14.3,"avg_ntu":45.5,"max_ntu":313.8,"turbid_min":11.5},{"day":"2026-12-02","blowdowns":1,"open_min":5.1,"avg_ntu":46.2,"max_ntu":322.6,"turbid_min":4.1},{"day":"2026-12-03","blowdowns":0,"open_min":0,"avg_ntu":43.6,"max_ntu":68.6,"turbid_min":0},{"day":"2026-12-04","blowdowns":0,"open_min":0,"avg_ntu":45.1,"max_ntu":61,"turbid_min":0},{"day":"2026-12-05","blowdowns":0,"open_min":0,"avg_ntu":45.9,"max_ntu":66.8,"turbid_min":0},{"day":"2026-12-06","blowdowns":1,"open_min":2,"avg_ntu":46.5,"max_ntu":225.2,"turbid_min":1.6},{"day":"2026-12-07","blowdowns":1,"open_min":3.5,"avg_ntu":42.8,"max_ntu":283.6,"turbid_min":2.8},{"day":"2026-12-08","blowdowns":0,"open_min":0,"avg_ntu":44.8,"max_ntu":67.5,"turbid_min":0}],"monthly":{"2025":[{"month":"2025-01","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-02","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-03","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-04","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-05","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-06","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-07","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-08","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-09","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-10","blowdowns":0,"open_min":0,"avg_ntu":null,"min_ntu":null,"max_ntu":null,"turbid_hours":0},{"month":"2025-11","blowdowns":21,"open_min":75.4,"avg_ntu":44.7,"min_ntu":20,"max_ntu":319.7,"turbid_hours":1.01},{"month":"2025-12","blowdowns":15,"open_min":56.7,"avg_ntu":44.8,"min_ntu":20,"max_ntu":319.9,"turbid_hours":0.76}],"2026":[{"month":"2026-01","blowdowns":22,"open_min":58.3,"avg_ntu":44.6,"min_ntu":20,"max_ntu":326.7,"turbid_hours":0.78},{"month":"2026-02","blowdowns":28,"open_min":101.3,"avg_ntu":44.7,"min_ntu":20,"max_ntu":324.7,"turbid_hours":1.35},{"month":"2026-03","blowdowns":33,"open_min":100.8,"avg_ntu":44.8,"min_ntu":20,"max_ntu":328.5,"turbid_hours":1.34},{"month":"2026-04","blowdowns":31,"open_min":108.1,"avg_ntu":45.2,"min_ntu":20,"max_ntu":329.4,"turbid_hours":1.44},{"month":"2026-05","blowdowns":21,"open_min":80.7,"avg_ntu":44.8,"min_ntu":20.1,"max_ntu":327.5,"turbid_hours":1.08},{"month":"2026-06","blowdowns":58,"open_min":202.9,"avg_ntu":69.9,"min_ntu":45,"max_ntu":329.9,"turbid_hours":2.71},{"month":"2026-07","blowdowns":55,"open_min":200,"avg_ntu":69.9,"min_ntu":45,"max_ntu":326.9,"turbid_hours":2.67},{"month":"2026-08","blowdowns":76,"open_min":299.3,"avg_ntu":70.1,"min_ntu":45,"max_ntu":327.6,"turbid_hours":3.99},{"month":"2026-09","blowdowns":53,"open_min":179.1,"avg_ntu":69.8,"min_ntu":45.1,"max_ntu":329.7,"turbid_hours":2.39},{"month":"2026-10","blowdowns":47,"open_min":158.2,"avg_ntu":69.7,"min_ntu":45,"max_ntu":317.6,"turbid_hours":2.11},{"month":"2026-11","blowdowns":30,"open_min":107.1,"avg_ntu":45.3,"min_ntu":20,"max_ntu":326.8,"turbid_hours":1.43},{"month":"2026-12","blowdowns":8,"open_min":24.9,"avg_ntu":45.1,"min_ntu":20.2,"max_ntu":322.6,"turbid_hours":0.33}]},"yearly":[{"year":"2026","blowdowns":462,"open_hours":27.01,"avg_ntu":56.1,"max_ntu":329.9,"turbid_hours":21.61},{"year":"2025","blowdowns":36,"open_hours":2.2,"avg_ntu":44.8,"max_ntu":319.9,"turbid_hours":1.76}]};
  const cfg = { threshold_ntu: 100, open_delay_s: 10, close_delay_s: 10, max_open_s: 30, clean_voltage: 4.2,
    mode: 'auto', alert_on_open: 1, alert_on_close: 1, alert_offline: 1, daily_summary_hour: 18 };
  const fmt = (ts) => new Date(ts).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  const readings = [], events = [];
  let ntu = 40, spikeUntil = 0, valve = 0, aboveSince = 0, normalSince = 0, lock = false, blow = null, nextSpike = Date.now() + 8000;
  const counts = { today: { count: 3, open_s: 640 }, month: { count: 8, open_s: 1497 }, year: { count: 462, open_s: 97247 }, total: 498 };
  function ev(type, level, message, ts = Date.now()) { events.unshift({ id: events.length + 1, ts, type, level, message }); }

  function target(now) {
    if (now >= nextSpike && now > spikeUntil) { spikeUntil = now + 25000 + Math.random() * 20000; nextSpike = spikeUntil + 60000 + Math.random() * 40000; }
    return now < spikeUntil ? 180 + Math.random() * 100 : 35 + Math.random() * 20;
  }
  function step(now, quiet) {
    const t = quiet ? 38 + Math.random() * 18 : target(now);
    ntu = Math.max(0, ntu + (t - ntu) * 0.25 + (Math.random() - 0.5) * 6);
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
    const v = burst ? +(170 + Math.random() * 90).toFixed(1) : step(ts, true);
    readings.push({ ts, ntu: v, valve: k === 100 || k === 235 ? 1 : 0 });     // เปิดระบายต้นช่วงน้ำขุ่น (ไม่เกิน 30 วิ)
  }
  ntu = 42;
  ev('valve_open', 'warning', '🚰 เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน\nความขุ่น 214.1 NTU (มาตรฐาน 100 NTU)', t0 - 235 * 60000);
  ev('valve_close', 'warning', '⏱ ปิดวาล์ว — เปิดครบเวลาสูงสุด\nความขุ่น 188.0 NTU · เปิดนาน 30 วินาที', t0 - 235 * 60000 + 30000);
  ev('valve_open', 'warning', '🚰 เปิดวาล์ว — น้ำขุ่นเกินมาตรฐาน\nความขุ่น 176.3 NTU (มาตรฐาน 100 NTU)', t0 - 100 * 60000);
  ev('valve_close', 'good', '✅ ปิดวาล์ว — น้ำใสกลับสู่มาตรฐาน\nความขุ่น 41.7 NTU · เปิดนาน 22 วินาที', t0 - 100 * 60000 + 22000);
  ev('online', 'good', '📶 อุปกรณ์กลับมาออนไลน์ (โหมดเดโม)', t0);

  let cur = 42, lastRec = 0;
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
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, opts);
    const data = route((opts.method || 'GET').toUpperCase(), url, opts.body ? JSON.parse(opts.body) : null);
    await new Promise((r) => setTimeout(r, 60));
    return new Response(JSON.stringify(data ?? { error: 'not found' }), { status: data ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
  };
})();
