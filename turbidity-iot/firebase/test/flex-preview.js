// วาดภาพตัวอย่างการ์ด LINE Flex Message จากข้อความจริงที่บอร์ด/Apps Script ส่ง (เก็บโดย line-mock.js)
//   LINE_MOCK_DUMP=/tmp/cards.jsonl sh run_tests.sh   → ได้ไฟล์การ์ดทุกใบ
//   node flex-preview.js /tmp/cards.jsonl <โฟลเดอร์ผลลัพธ์> [โฟลเดอร์ฟอนต์ woff2]
// ผลลัพธ์: flex-cards.png (การ์ดทุกแบบ) + flex-chat.png (หน้าจอแชตบนมือถือ)
// หมายเหตุ: เป็นการจำลองการจัดวางของ LINE (ขนาด/ระยะตามสเปก Flex) — หน้าตาจริงในแอปใกล้เคียงแต่ฟอนต์ขึ้นกับเครื่อง
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const [dumpFile, outDir = '.', fontDir] = process.argv.slice(2);
if (!dumpFile) { console.error('usage: node flex-preview.js cards.jsonl [outDir] [fontDir]'); process.exit(1); }

const SIZE = { xxs: 11, xs: 13, sm: 14, md: 16, lg: 19, xl: 22, xxl: 29, '3xl': 35, '4xl': 48, '5xl': 74 };
const SPACE = { none: 0, xs: 2, sm: 4, md: 8, lg: 12, xl: 16, xxl: 20 };
const len = (v) => (v in SPACE ? SPACE[v] + 'px' : v);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function node(n, parent, first) {
  const st = [];
  const horiz = parent === 'horizontal' || parent === 'baseline';
  const flex = n.flex ?? (horiz ? 1 : 0);
  st.push(flex === 0 ? 'flex:0 0 auto' : `flex:${flex} 1 0`, 'min-width:0');
  if (n.margin && !first) st.push(`${horiz ? 'margin-left' : 'margin-top'}:${len(n.margin)}`);
  if (n.position === 'absolute') st.push('position:absolute');
  for (const [k, css] of [['offsetTop', 'top'], ['offsetStart', 'left'], ['offsetEnd', 'right'], ['offsetBottom', 'bottom']]) if (n[k]) st.push(`${css}:${n[k]}`);
  if (n.backgroundColor) st.push(`background:${n.backgroundColor}`);
  if (n.cornerRadius) st.push(`border-radius:${len(n.cornerRadius)}`, 'overflow:hidden');
  if (n.width) st.push(`width:${n.width}`, 'flex:0 0 auto');
  if (n.height && n.type === 'box') st.push(`height:${n.height}`);
  if (n.paddingAll) st.push(`padding:${len(n.paddingAll)}`);
  switch (n.type) {
    case 'box': {
      const dir = n.layout === 'vertical' ? 'column' : 'row';
      st.push('display:flex', `flex-direction:${dir}`, 'position:' + (n.position === 'absolute' ? 'absolute' : 'relative'));
      if (n.layout === 'baseline') st.push('align-items:baseline');
      if (n.spacing) st.push(`gap:${len(n.spacing)}`);
      return `<div style="${st.join(';')}">${(n.contents || []).map((c, i) => node(c, n.layout, i === 0)).join('')}</div>`;
    }
    case 'text':
      st.push(`font-size:${SIZE[n.size || 'md']}px`, `color:${n.color || '#111'}`, `font-weight:${n.weight === 'bold' ? 700 : 400}`,
        `text-align:${{ start: 'left', end: 'right', center: 'center' }[n.align || 'start']}`, 'line-height:1.4');
      st.push(n.wrap ? 'white-space:pre-wrap;overflow-wrap:anywhere' : 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis');
      return `<div style="${st.join(';')}">${esc(n.text)}</div>`;
    case 'separator':
      return `<div style="flex:0 0 auto;height:1px;background:${n.color || '#E0E0E0'};${n.margin ? 'margin-top:' + len(n.margin) : ''}"></div>`;
    case 'button':
      return `<div style="${st.join(';')};display:flex;align-items:center;justify-content:center;height:${n.height === 'sm' ? 40 : 52}px;border-radius:8px;` +
        `background:${n.style === 'primary' ? n.color || '#17c950' : 'transparent'};color:${n.style === 'primary' ? '#fff' : n.color || '#42659a'};font-size:16px;font-weight:700">${esc(n.action.label)}</div>`;
    default: return '';
  }
}
function bubble(b) {
  const w = { nano: 120, micro: 160, deca: 220, hecto: 241, kilo: 260, mega: 300, giga: 386 }[b.size || 'mega'];
  const part = (p) => (b[p] ? `<div style="display:flex;flex-direction:column">${node(Object.assign({ paddingAll: '20px' }, b[p]), 'vertical', true)}</div>` : '');
  return `<div class="bubble" style="width:${w}px">${part('header')}${part('hero')}${part('body')}${part('footer')}</div>`;
}

const cards = fs.readFileSync(dumpFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const titleOf = (c) => c.contents.header?.contents?.[1]?.text || '';
const byTitle = new Map();
for (const c of cards) byTitle.set(titleOf(c), c);           // เก็บใบล่าสุดของแต่ละแบบ
const ORDER = ['เปิดวาล์วระบายน้ำ', 'ปิดวาล์วแล้ว', 'ครบเวลาสูงสุด', 'สรุปประจำวัน', 'เซ็นเซอร์ความขุ่นผิดปกติ', 'กลับมาทำงานปกติ',
  'ขาดการเชื่อมต่อ', 'กลับมาออนไลน์', 'เริ่มทำงาน', 'สถานะ AquaGuard', 'ทดสอบการแจ้งเตือน', 'ทดสอบจาก'];
const rank = (t) => { const i = ORDER.findIndex((k) => t.includes(k)); return i < 0 ? 99 : i; };
const list = [...byTitle.values()].sort((a, b) => rank(titleOf(a)) - rank(titleOf(b)));
console.log(`การ์ด ${cards.length} ใบ · ${list.length} แบบ:`, list.map(titleOf).join(' | '));

let fontCss = '';
if (fontDir) for (const [w, f] of [[400, 'thai-400'], [700, 'thai-700'], [400, 'latin-400'], [700, 'latin-700']]) {
  const file = path.join(fontDir, `noto-sans-thai-${f}-normal.woff2`);
  if (fs.existsSync(file)) fontCss += `@font-face{font-family:"Noto Sans Thai";font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format("woff2")}`;
}
const BASE = `${fontCss}*{box-sizing:border-box;margin:0}body{font-family:"Noto Sans Thai","Loma",sans-serif;-webkit-font-smoothing:antialiased}
.bubble{background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.08)}`;

const logo = (() => {
  const f = path.join(__dirname, '../../server/public/logo.jpg');
  return fs.existsSync(f) ? `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}` : '';
})();

const gridHtml = `<!doctype html><meta charset="utf-8"><style>${BASE}
body{background:#EEF2F7;padding:32px}h1{font-size:22px;color:#0F172A;margin-bottom:4px}p.s{color:#64748B;font-size:14px;margin-bottom:24px}
.grid{display:grid;grid-template-columns:repeat(4,300px);gap:28px 24px;align-items:start}.cap{font-size:12px;color:#64748B;margin:8px 4px 0}</style>
<h1>AquaGuard · การ์ดแจ้งเตือน LINE (Flex Message)</h1><p class="s">สร้างจากข้อความจริงที่บอร์ด ESP32 และ Apps Script ส่งระหว่างชุดทดสอบ</p>
<div class="grid">${list.map((c) => `<div>${bubble(c.contents)}<div class="cap">แจ้งเตือนบนมือถือ: ${esc(c.altText.split('\n')[0])}</div></div>`).join('')}</div>`;

const pick = (k) => list.find((c) => titleOf(c).includes(k));
const chat = ['เปิดวาล์วระบายน้ำ', 'ปิดวาล์วแล้ว'].map(pick).filter(Boolean);
const chatHtml = `<!doctype html><meta charset="utf-8"><style>${BASE}
body{background:#1f2937;padding:24px;display:flex;justify-content:center}
.phone{width:390px;min-height:844px;border-radius:44px;overflow:hidden;background:#8CABD9;display:flex;flex-direction:column;box-shadow:0 0 0 10px #0b0f17}
.bar{height:96px;background:#fff;display:flex;align-items:flex-end;padding:0 16px 12px;gap:10px;border-bottom:1px solid #e5e7eb}
.bar img{width:34px;height:34px;border-radius:50%;object-fit:cover}.bar b{font-size:17px;color:#111}
.msgs{flex:1;overflow:hidden;padding:14px 12px;display:flex;flex-direction:column;gap:14px;justify-content:flex-end}
.row{display:flex;gap:8px;align-items:flex-end}.av{width:34px;height:34px;border-radius:50%;object-fit:cover;align-self:flex-start;flex:0 0 auto}
.t{font-size:11px;color:#f1f5f9;margin-bottom:2px}.day{align-self:center;background:rgba(0,0,0,.18);color:#fff;font-size:12px;padding:3px 12px;border-radius:12px}</style>
<div class="phone"><div class="bar">${logo ? `<img src="${logo}">` : ''}<b>AquaGuard</b></div><div class="msgs"><div class="day">วันนี้</div>
${chat.map((c) => `<div class="row">${logo ? `<img class="av" src="${logo}">` : ''}${bubble(Object.assign({}, c.contents, { size: 'kilo' }))}<div class="t">${esc((c.contents.header.contents[0].contents[1] || {}).text || '').replace(/^.* (\d\d:\d\d).*$/, '$1')}</div></div>`).join('')}
</div></div>`;

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  await page.setContent(gridHtml); await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outDir, 'flex-cards.png'), fullPage: true });
  await page.setViewportSize({ width: 460, height: 900 });
  await page.setContent(chatHtml); await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outDir, 'flex-chat.png'), fullPage: true });
  await browser.close();
  console.log('บันทึก', path.join(outDir, 'flex-cards.png'), '+ flex-chat.png');
})();
