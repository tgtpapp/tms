import { spawnSync } from 'node:child_process';

// Cloudflare Pages project tmsadmin must use: npm run build:admin
// The normal tenant build command remains unchanged.
const viteBin = new URL('../node_modules/vite/bin/vite.js', import.meta.url);
const result = spawnSync(process.execPath, [viteBin.pathname, 'build'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, TMS_BUILD_TARGET: 'super-admin' },
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
