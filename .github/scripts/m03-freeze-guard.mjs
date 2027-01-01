import { execFileSync, spawnSync } from 'node:child_process';

const base = process.env.GITHUB_BASE_REF ?? '';
const author = process.env.PR_AUTHOR ?? '';
let labels = [];
try { labels = JSON.parse(process.env.PR_LABELS ?? '[]'); } catch { labels = []; }

if (!base) throw new Error('Missing GITHUB_BASE_REF; cannot verify M03 freeze safely.');

const baseFreeze = spawnSync('git', ['cat-file', '-e', `origin/${base}:docs/engineering/M03-FREEZE.md`], { stdio: 'ignore' });
if (baseFreeze.status !== 0) {
  console.log('Initial freeze baseline PR: the target branch does not yet contain M03-FREEZE.md.');
  process.exit(0);
}

const changed = execFileSync('git', ['diff', '--name-only', `origin/${base}...HEAD'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .map((path) => path.trim())
  .filter(Boolean);

const frozenPaths = [
  'web/src/screens/Trips.tsx',
  'web/src/screens/Routes.tsx',
  'web/src/screens/LiveMap.tsx',
  'web/src/screens/Safety.tsx',
  'web/src/components/DispatchBoard.tsx',
  'web/src/components/DispatchPapers.tsx',
  'web/src/components/TransportOrder.tsx',
  'web/src/components/TripTracking.tsx',
  'web/src/components/RouteCards.tsx',
  'web/src/components/ScheduleImport.tsx',
  'web/src/lib/tripAssignment.ts',
  'web/src/lib/routes.ts',
  'web/src/lib/tripColor.ts',
  'web/src/lib/safety.ts',
  'web/src/lib/geo.ts',
  'web/src/lib/scheduleImport.ts',
  'web/src/screens/Fares.tsx',
  'web/src/screens/LenhUpload.tsx',
  'web/src/screens/Transfers.tsx',
  'web/src/lib/csgtUnits.ts',
  'web/src/lib/dispatchPapers.ts',
  'web/tests/unit/tripAssignment.test.ts',
  'web/tests/unit/scheduleImport.test.ts',
  'extension/vexere-tab-reader/',
  'web/src/lib/tabBridge.ts',
  'web/src/lib/tabImport.ts',
  'web/tests/unit/tabImport.test.ts',
  'docs/engineering/M03-FREEZE.md',
  '.github/CODEOWNERS',
  '.github/scripts/m03-freeze-guard.mjs',
  '.github/workflows/m03-freeze-guard.yml',
];

const touchesFrozen = changed.filter((path) => frozenPaths.some((frozen) =>
  frozen.endsWith('/') ? path.startsWith(frozen) : path === frozen
));
if (!touchesFrozen.length) {
  console.log('PASS: PR does not modify frozen M03 / VeXeRe integration paths.');
  process.exit(0);
}

const approved = author === 'tgtpapp' && Array.isArray(labels) && labels.includes('m03-unfreeze-approved');
if (!approved) {
  console.error('FAIL: M03 and VeXeRe integration are FROZEN. Only a PR authored by tgtpapp and explicitly labeled m03-unfreeze-approved may change these paths.');
  for (const path of touchesFrozen) console.error(` - ${path}`);
  process.exit(1);
}

console.log('PASS: explicit owner-authorized M03 unfreeze exception.');
for (const path of touchesFrozen) console.log(` - ${path}`);
