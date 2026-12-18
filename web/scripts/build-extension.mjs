// Đóng gói phần dùng chung cho tiện ích trên máy văn phòng (extension/vexere-tab-reader):
// - lib/tabImport.js: bản ESM của web/src/lib/tabImport.ts (cùng logic nhập lịch với web);
// - config.js: địa chỉ máy chủ và khóa công khai lấy từ web/.env.production (không có khóa bí mật).
// Chạy: npm run build:ext. Kiểm tra bản đóng gói có khớp mã nguồn: npm run build:ext -- --check (dùng trong npm run check).
import { build } from 'esbuild';
import { loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const extDir = path.resolve(webDir, '../extension/vexere-tab-reader');
const checkOnly = process.argv.includes('--check');

const env = loadEnv('production', webDir, 'VITE_');
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) throw new Error('Thiếu VITE_SUPABASE_URL hoặc VITE_SUPABASE_PUBLISHABLE_KEY trong web/.env.production');

const configJs = `// Sinh tự động từ web/.env.production bằng "npm run build:ext". Chỉ chứa giá trị công khai (như bản web).
export const CONFIG = {
  url: ${JSON.stringify(url)},
  key: ${JSON.stringify(key)},
  tenantCode: ${JSON.stringify((env.VITE_TENANT_CODE || '').toLowerCase())},
  loginEmailDomain: ${JSON.stringify(env.VITE_LOGIN_EMAIL_DOMAIN || 'login.tms.invalid')},
};
`;

const bundle = await build({
  entryPoints: [path.resolve(webDir, 'src/lib/tabImport.ts')],
  outfile: path.join(extDir, 'lib/tabImport.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome121',
  legalComments: 'none',
  banner: { js: '// Sinh tự động từ web/src/lib/tabImport.ts bằng "npm run build:ext". Không sửa tay.' },
  logLevel: 'warning',
  write: false,
});

const realtimeBundle = await build({
  nodePaths: [path.join(webDir, 'node_modules')],
  entryPoints: [path.resolve(extDir, 'aiReadRealtime.js')],
  outfile: path.join(extDir, 'lib/aiReadRealtime.bundle.js'),
  bundle: true, format: 'esm', platform: 'browser', target: 'chrome121',
  legalComments: 'none', logLevel: 'warning', write: false,
});

const files = [
  { file: path.join(extDir, 'lib/aiReadRealtime.bundle.js'), text: realtimeBundle.outputFiles[0].text },
  { file: path.join(extDir, 'lib/tabImport.js'), text: bundle.outputFiles[0].text },
  { file: path.join(extDir, 'config.js'), text: configJs },
];

if (checkOnly) {
  const lech = files.filter((f) => !fs.existsSync(f.file) || fs.readFileSync(f.file, 'utf8') !== f.text).map((f) => path.relative(webDir, f.file));
  if (lech.length) {
    console.error(`Bản đóng gói tiện ích đã cũ: ${lech.join(', ')}. Chạy "npm run build:ext" rồi commit lại.`);
    process.exit(1);
  }
  console.log('Bản đóng gói tiện ích khớp mã nguồn.');
} else {
  for (const f of files) {
    fs.mkdirSync(path.dirname(f.file), { recursive: true });
    fs.writeFileSync(f.file, f.text, 'utf8');
    console.log(`Đã tạo ${path.relative(webDir, f.file)}`);
  }
}
