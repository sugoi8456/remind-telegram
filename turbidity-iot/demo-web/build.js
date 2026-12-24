// สร้างหน้าเดโม (ไม่ต้องมีบอร์ด/เซิร์ฟเวอร์) จากหน้าเว็บจริง server/public + mock.js + demo-panel.js
//   node demo-web/build.js   (ต้อง npm install ในโฟลเดอร์ server ก่อน เพื่อใช้ chart.js)
// ผลลัพธ์: demo-web/index.html (+ไฟล์ประกอบ) และ demo-web/aquaguard-demo.html (ไฟล์เดียว เปิดในเบราว์เซอร์ได้เลย)
const fs = require('fs'), path = require('path');
const D = __dirname + '/', P = path.join(D, '../server/') ;
const read = (f) => fs.readFileSync(f, 'utf8');
const mock = read(D + 'mock.js'), panel = read(D + 'demo-panel.js');
const chart = read(P + 'node_modules/chart.js/dist/chart.umd.js');
const META = '<meta name="claude:search" content="หน้าเว็บเดโม AquaGuard ระบบวัดความขุ่นน้ำและควบคุมโซลินอยด์วาล์วอัตโนมัติ แดชบอร์ดมืดโปร่งแสงพร้อมแผนผังท่อน้ำ เกจ NTU กราฟ และประวัติเหตุการณ์ มีแผงจำลองค่าน้ำให้กดเปลี่ยนน้ำขุ่น/น้ำใส แล้วดูวาล์วเปิดปิดและเสียงอลาร์มเตือนน้ำขุ่น ข้อมูลทั้งหมดเป็นข้อมูลจำลอง" />';
const idx = read(P + 'public/index.html').replace(/<title>(.*?)<\/title>/, (m, t) => `<title>[เดโม] ${t}</title>\n  ${META}`);
const css = read(P + 'public/style.css'), app = read(P + 'public/app.js');
const CH = '<script src="/vendor/chart.umd.js" defer></script>', APP = '<script src="app.js" defer></script>';
if (!idx.includes(CH) || !idx.includes(APP)) throw new Error('index.html เปลี่ยนรูปแบบ — แก้ build.js');
for (const f of ['style.css', 'app.js', 'logo.jpg']) fs.copyFileSync(P + 'public/' + f, D + f);
fs.copyFileSync(P + 'node_modules/chart.js/dist/chart.umd.js', D + 'chart.umd.js');
fs.writeFileSync(D + 'index.html', idx.replace(CH, '<script src="mock.js"></script>\n  <script src="chart.umd.js" defer></script>')
  .replace(APP, APP + '\n  <script src="demo-panel.js" defer></script>'));
const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
const LOGO = 'data:image/jpeg;base64,' + fs.readFileSync(P + 'public/logo.jpg').toString('base64');
let one = idx.replace('<link rel="stylesheet" href="style.css" />', () => `<style>\n${css}\n</style>`)
  .replace(CH, () => `<script>\n${esc(mock)}\n</script>\n<script>\n${esc(chart)}\n</script>`)
  .replace(APP, '')
  .replace('</body>', () => `<script>\n${esc(app)}\n</script>\n<script>\n${esc(panel)}\n</script>\n</body>`);
one = one.split('"logo.jpg"').join('"' + LOGO + '"');
fs.writeFileSync(D + 'aquaguard-demo.html', one);
console.log('built', (one.length / 1024).toFixed(0) + ' KB');
