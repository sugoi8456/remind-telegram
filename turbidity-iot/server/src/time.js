// Helpers สำหรับแบ่งช่วงเวลาตามเวลาท้องถิ่น (ค่าเริ่มต้นเวลาไทย UTC+7)
const OFFSET_MS = (parseInt(process.env.TZ_OFFSET_MINUTES || '420', 10)) * 60 * 1000;

function localIso(ts) {
  return new Date(ts + OFFSET_MS).toISOString(); // "YYYY-MM-DDTHH:mm:ss.sssZ" (เป็นเวลาท้องถิ่น)
}

function keys(ts) {
  const iso = localIso(ts);
  return {
    hour: iso.slice(0, 13).replace('T', ' '), // YYYY-MM-DD HH
    day: iso.slice(0, 10),                    // YYYY-MM-DD
    month: iso.slice(0, 7),                   // YYYY-MM
    year: iso.slice(0, 4),                    // YYYY
    hourOfDay: parseInt(iso.slice(11, 13), 10),
  };
}

// ts (ms) ของเวลา 00:00 ท้องถิ่นของวันที่ระบุ "YYYY-MM-DD"
function dayStartTs(dayKey) {
  return Date.parse(`${dayKey}T00:00:00Z`) - OFFSET_MS;
}

function lastNDays(n, now = Date.now()) {
  const out = [];
  const today = keys(now).day;
  const base = Date.parse(`${today}T00:00:00Z`);
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(base - i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

function fmtThai(ts) {
  const iso = localIso(ts);
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${parseInt(y, 10) + 543} ${iso.slice(11, 16)} น.`;
}

function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h} ชม. ${m} นาที`;
  if (m) return `${m} นาที ${s} วินาที`;
  return `${s} วินาที`;
}

module.exports = { keys, dayStartTs, lastNDays, fmtThai, fmtDuration, OFFSET_MS };
