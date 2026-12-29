// Validate both the remaining legacy glyphs and the new Lucide navigation map.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const legacyCss = readFileSync('node_modules/@flaticon/flaticon-uicons/css/regular/rounded.css', 'utf8');
const legacyAvailable = new Set([...legacyCss.matchAll(/\.fi-rr-([a-z0-9-]+):+before/g)].map((m) => m[1]));
const legacyUsed = new Map();
const walk = (dir) => readdirSync(dir).forEach((file) => {
  const path = join(dir, file);
  if (statSync(path).isDirectory()) return walk(path);
  if (!/\.(tsx?|css)$/.test(file)) return;
  const source = readFileSync(path, 'utf8');
  for (const match of source.matchAll(/fi-rr-([a-z0-9-]+)/g)) legacyUsed.set(match[1], path);
});
walk('src');
const missingLegacy = [...legacyUsed].filter(([name]) => !legacyAvailable.has(name));
if (missingLegacy.length) {
  console.error('Legacy Uicons missing:', missingLegacy.map(([name, path]) => `${name} (${path})`).join(', '));
  process.exit(1);
}

const iconSource = readFileSync('src/components/MenuIcon.tsx', 'utf8');
const iconBody = iconSource.match(/const ICONS = \{([\s\S]*?)\n\};/)?.[1] ?? '';
const mapped = new Set([...iconBody.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:/g)].map((m) => m[1] ?? m[2]));
const menuSource = readFileSync('src/screens/TenantShell.tsx', 'utf8');
const menuIcons = new Set([...menuSource.matchAll(/icon:\s*'([^']+)'/g)].map((m) => m[1]));
const adminMenuSource = readFileSync('src/lib/adminMenu.ts', 'utf8');
const adminIconBody = adminMenuSource.match(/export const MENU_ICONS[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] ?? '';
for (const match of adminIconBody.matchAll(/:\s*'([^']+)'/g)) menuIcons.add(match[1]);
for (const match of adminMenuSource.matchAll(/icon:\s*'([^']+)'/g)) menuIcons.add(match[1]);
const missingLucide = [...menuIcons].filter((name) => !mapped.has(name));
if (missingLucide.length) {
  console.error('Lucide navigation/admin icon not mapped:', missingLucide.join(', '));
  process.exit(1);
}
console.log(`Icons OK: ${mapped.size} Lucide mappings, ${menuIcons.size} navigation icons, ${legacyUsed.size} remaining legacy glyphs.`);
