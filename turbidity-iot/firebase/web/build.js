// สร้าง dist/index.html ไฟล์เดียวสำหรับ Netlify จากหน้าเว็บเดิม (server/public) + firebase-adapter.js
//   node firebase/web/build.js   (ต้องมี server/node_modules/chart.js และ qrcode-generator — รัน npm install ในโฟลเดอร์ server ก่อน)
const fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..', '..'), P = path.join(R, 'server');
const read = (f) => fs.readFileSync(f, 'utf8');
const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
const idx = read(path.join(P, 'public/index.html'));
const css = read(path.join(P, 'public/style.css'));
const app = read(path.join(P, 'public/app.js'));
const chart = read(path.join(P, 'node_modules/chart.js/dist/chart.umd.js'));
// คิวอาร์โค้ดลิงก์ผู้เข้าชม (qrcode-generator, MIT) — ฝังในไฟล์เดียว ไม่ต้องโหลดจากเน็ต
const qr = read(path.join(P, 'node_modules/qrcode-generator/dist/qrcode.js'));
const adapter = read(path.join(__dirname, 'firebase-adapter.js'));
const LOGO = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(P, 'public/logo.jpg')).toString('base64');

const CONFIG = `<script>
/* ================= ตั้งค่า Firebase — แก้ 2 ส่วนนี้ก่อน deploy ขึ้น Netlify =================
   Firebase console → Project settings → General → Your apps → Web app → SDK setup and configuration → Config
   คัดลอกค่ามาวางแทนค่าตัวอย่างด้านล่าง (ค่าพวกนี้เปิดเผยได้ ความปลอดภัยอยู่ที่การล็อกอิน + กฎฐานข้อมูล) */
window.AQUAGUARD_FIREBASE = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR-PROJECT.firebaseapp.com",
  databaseURL: "https://YOUR-PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "YOUR-PROJECT",
  appId: "YOUR_APP_ID"
};
/* ชื่ออุปกรณ์ ต้องตรงกับ DEVICE_ID ในไฟล์ secrets.h ของ ESP32 */
window.AQUAGUARD_DEVICE_ID = "esp32-turbidity-01";
/* ============================================================================================ */
</script>`;

const CH = '<script src="/vendor/chart.umd.js" defer></script>';
const must = (s, x) => { if (!s.includes(x)) throw new Error('missing: ' + x); return s; };
let out = must(must(idx, 'src="logo.jpg"'), 'href="logo.jpg"').split('"logo.jpg"').join(`"${LOGO}"`);
out = must(must(must(out, CH), '<link rel="stylesheet" href="style.css" />'), '<script src="app.js" defer></script>');
out = out
  .replace('<head>', () => `<head>\n${CONFIG}\n<script>window.AQ_LOGO = "${LOGO}";</script>`)
  .replace('<title>', () => '<meta name="robots" content="noindex" />\n  <meta name="apple-mobile-web-app-capable" content="yes" />\n  <meta name="mobile-web-app-capable" content="yes" />\n  <title>')
  .replace('<link rel="stylesheet" href="style.css" />', () => `<style>\n${css}\n</style>`)
  .replace(CH, () => `<script>\n${esc(qr)}\n</script>\n<script>\n${esc(adapter)}\n</script>\n<script>\n${esc(chart)}\n</script>`)
  .replace('<script src="app.js" defer></script>', '')
  .replace('</body>', () => `<script>\n${esc(app)}\n</script>\n</body>`);
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/index.html'), out);
console.log('dist/index.html', (out.length / 1024).toFixed(0), 'KB');
