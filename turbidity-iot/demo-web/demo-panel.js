// ===== แผงควบคุมเดโม: จำลองน้ำขุ่น/น้ำใส เพื่อดูการเปิด–ปิดวาล์วและเสียงอลาร์ม (มีเฉพาะหน้าเดโม) =====
(function () {
  const css = `
.demo-fab{position:fixed;right:16px;bottom:16px;z-index:70;display:flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;border:0;cursor:pointer;
 font:600 14px/1 "Noto Sans Thai",system-ui,sans-serif;color:#0b1220;background:#facc15;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.demo-fab svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.demo-card{position:fixed;right:16px;bottom:72px;z-index:70;width:min(320px,calc(100vw - 32px));padding:16px;border-radius:24px;color:#fff;
 background:rgba(30,38,56,.92);backdrop-filter:blur(30px);-webkit-backdrop-filter:blur(30px);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 24px 60px rgba(0,0,0,.45);
 font:14px/1.45 "Noto Sans Thai",system-ui,sans-serif}
.demo-card[hidden]{display:none}
.demo-card h3{margin:0 0 2px;font-size:15px;display:flex;align-items:center;gap:8px}
.demo-x{margin-left:auto;width:30px;height:30px;border-radius:50%;border:0;background:rgba(255,255,255,.1);color:#fff;font-size:14px;cursor:pointer}
.demo-card h3 i{font-style:normal;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:#facc15;color:#0b1220}
.demo-card p{margin:0 0 12px;font-size:12.5px;color:#cbd5e1}
.demo-btns{display:grid;gap:8px}
.demo-btns button{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.14);
 background:rgba(255,255,255,.06);color:#fff;font:inherit;font-weight:500;cursor:pointer;text-align:left}
.demo-btns button small{color:#94a3b8;font-weight:400;font-size:12px}
.demo-btns button[aria-pressed=true]{border-color:currentColor}
.demo-btns .t[aria-pressed=true]{color:#fca5a5;background:rgba(220,38,38,.22)}
.demo-btns .c[aria-pressed=true]{color:#86efac;background:rgba(34,197,94,.18)}
.demo-btns .a[aria-pressed=true]{color:#93c5fd;background:rgba(59,130,246,.18)}
.demo-live{display:flex;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.1);font-size:12.5px;color:#cbd5e1}
.demo-live b{color:#fff;font-variant-numeric:tabular-nums}
.demo-steps{margin:10px 0 0;padding-left:18px;font-size:12px;color:#94a3b8}
@media (max-width:760px){.demo-fab{bottom:92px}.demo-card{bottom:148px}}`;
  const ICON = '<svg viewBox="0 0 24 24"><path d="M9 3h6"/><path d="M10 3v6.5L4.6 18.4A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.4-2.6L14 9.5V3"/><path d="M7 15h10"/></svg>';

  function init() {
    document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
    const fab = Object.assign(document.createElement('button'), { type: 'button', className: 'demo-fab', innerHTML: ICON + '<span>จำลองค่าน้ำ</span>' });
    fab.setAttribute('aria-expanded', 'false');
    const card = document.createElement('div');
    card.className = 'demo-card'; card.hidden = true; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'แผงจำลองค่าน้ำ');
    card.innerHTML = `
      <h3>แผงจำลองค่าน้ำ <i>เดโม</i><button type="button" class="demo-x" aria-label="ปิดแผง">✕</button></h3>
      <p>ไม่มีบอร์ดจริง — กดเพื่อเปลี่ยนค่าความขุ่นแล้วดูหน้าเว็บตอบสนอง (มาตรฐาน ≤ <span id="demoThr">5</span> NTU)</p>
      <div class="demo-btns">
        <button type="button" class="t" data-m="turbid">น้ำขุ่น <small>~8 NTU · อลาร์มดัง</small></button>
        <button type="button" class="c" data-m="clear">น้ำใส <small>~2 NTU · เสียงหยุดเอง</small></button>
        <button type="button" class="a" data-m="">สุ่มอัตโนมัติ <small>ขุ่นเป็นช่วง ๆ</small></button>
      </div>
      <div class="demo-live">ตอนนี้ <b id="demoNtu">--</b> NTU · วาล์ว <b id="demoValve">--</b></div>
      <ol class="demo-steps">
        <li>กด "น้ำขุ่น" → จอแดง + ไซเรนดัง (เปิดเสียงเครื่องด้วย)</li>
        <li>ขุ่นต่อเนื่อง 10 วิ → วาล์วเปิดระบาย (เปิดนานสุด 30 วิ)</li>
        <li>กด "น้ำใส" → ใส 5 วิ เสียงหยุด · ใส 10 วิ วาล์วปิด</li>
      </ol>`;
    document.body.append(card, fab);
    const btns = [...card.querySelectorAll('[data-m]')];
    const narrow = matchMedia('(max-width: 760px)');
    const paint = () => btns.forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.m || null) === window.AQ_DEMO.mode)));
    fab.addEventListener('click', () => { card.hidden = !card.hidden; fab.setAttribute('aria-expanded', String(!card.hidden)); });
    btns.forEach((b) => b.addEventListener('click', () => { if (narrow.matches && b.dataset.m === 'turbid') show(false); }));
    btns.forEach((b) => b.addEventListener('click', () => {
      window.AQ_DEMO.set(b.dataset.m || null); paint();
      window.loadStatus && window.loadStatus();                // อัปเดตหน้าจอทันที ไม่ต้องรอรอบถัดไป
    }));
    const tick = () => {
      const d = window.AQ_DEMO;
      card.querySelector('#demoThr').textContent = d.cfg.threshold_ntu;
      card.querySelector('#demoNtu').textContent = d.ntu.toFixed(1);
      const v = card.querySelector('#demoValve'); v.textContent = d.valve ? 'เปิด' : 'ปิด'; v.style.color = d.valve ? '#fcd34d' : '#86efac';
    };
    paint(); tick(); setInterval(tick, 500);
    const show = (v) => { card.hidden = !v; fab.setAttribute('aria-expanded', String(v)); };
    card.querySelector('.demo-x').addEventListener('click', () => show(false));
    // จอแคบ: หน้าเตือนขึ้นเมื่อไร พับแผงเก็บ ไม่ให้บังปุ่ม "หยุดเสียง"
    const ov = document.getElementById('alarmOverlay');
    if (ov) new MutationObserver(() => { if (!ov.hidden && narrow.matches) show(false); }).observe(ov, { attributes: true, attributeFilter: ['hidden'] });
    show(!narrow.matches);                                     // จอใหญ่เปิดแผงไว้เลย · มือถือแตะปุ่มเหลืองเพื่อเปิด
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
