import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('build/browsers');
if (!fs.existsSync(root)) throw new Error(`Playwright browser directory not found: ${root}`);

function findFiles(dir, predicate, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, predicate, found);
    else if (predicate(entry.name, full)) found.push(full);
  }
  return found;
}

function directoryBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? directoryBytes(full) : fs.statSync(full).size;
  }
  return total;
}

const chrome = findFiles(root, (name) => name.toLowerCase() === 'chrome.exe');
if (chrome.length === 0) throw new Error('Full Chromium chrome.exe is missing; refusing to create an incomplete installer.');

const before = directoryBytes(root);
const removable = fs.readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^(chromium_headless_shell|ffmpeg)-/i.test(entry.name))
  .map((entry) => path.join(root, entry.name));

for (const dir of removable) fs.rmSync(dir, { recursive: true, force: true });

// Keep only Vietnamese and English Chromium UI translations.
// Site content (including VeXeRe) is loaded from the network and is not affected.
const localeFiles = findFiles(root, (name, full) =>
  path.basename(path.dirname(full)).toLowerCase() === 'locales' &&
  /^[a-z]{2,3}(?:-[A-Z]{2})?\.pak$/i.test(name) &&
  !['en-US.pak', 'vi.pak'].includes(name),
);
for (const file of localeFiles) fs.rmSync(file, { force: true });

const after = directoryBytes(root);
const remainingChrome = findFiles(root, (name) => name.toLowerCase() === 'chrome.exe');
if (remainingChrome.length === 0) throw new Error('Chromium was removed unexpectedly; refusing to package.');

const remainingLocales = findFiles(root, (name, full) =>
  path.basename(path.dirname(full)).toLowerCase() === 'locales' && /\.pak$/i.test(name),
).map((file) => path.basename(file));
if (!remainingLocales.includes('en-US.pak')) {
  throw new Error('Chromium en-US locale is missing; refusing to package an incomplete browser.');
}

console.log(`Bundled full Chromium: ${remainingChrome[0]}`);
console.log(`Removed optional browser runtimes: ${removable.map((p) => path.basename(p)).join(', ') || 'none'}`);
console.log(`Removed unused locale packs: ${localeFiles.length}`);
console.log(`Kept Chromium locales: ${remainingLocales.join(', ')}`);
console.log(`Browser payload: ${(before / 1024 / 1024).toFixed(1)} MiB -> ${(after / 1024 / 1024).toFixed(1)} MiB`);
