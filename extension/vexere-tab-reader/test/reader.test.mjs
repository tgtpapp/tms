// Kiểm thử đọc tab (reader.js): tab bị Chrome tạm ngừng (discarded) được tải lại trước khi đọc; báo lỗi nêu rõ tab.
// Chạy: node --experimental-default-type=module test/reader.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
const { readTab, candidateTabs } = await import(new URL('../reader.js', import.meta.url));

let reloads = 0;
let execMode = 'ok';
let requestedDate = null;
let requestedOptions = null;
globalThis.chrome = {
  tabs: {
    reload: async () => { reloads++; },
    get: async (id) => ({ id, discarded: false, status: 'complete', title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh' }),
  },
  scripting: {
    executeScript: async (o) => {
      if (o.files) {
        assert.deepEqual(o.files, ['date-utils.js', 'content.js'], 'phải nạp bộ chuẩn hóa ngày trước content script');
        if (execMode === 'denied') throw new Error('Cannot access contents of url "https://nhaxe.vexere.com/x". Extension manifest must request permission');
        return [];
      }
      requestedDate = o.args?.[0] ?? null;
      requestedOptions = o.args?.[1] ?? null;
      return [{ result: { text: 'Tuyến\tGiờ\nA\t06:00', tables: 1, title: 'Vexere', url: 'u', complete: true, pageDate: '2026-12-15', allRoutesVerified: true, paginationDetected: false, pageCount: 1 } }];
    },
  },
};

// 1. Tab bị tạm ngừng: tải lại rồi đọc được
const text = await readTab({ id: 7, discarded: true, status: 'unloaded', title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh' });
assert.equal(reloads, 1, 'phải tải lại đúng 1 lần');
assert.match(text.text, /A\t06:00/);

// 2. Tab bình thường: không tải lại
reloads = 0;
const dated = await readTab({ id: 8, discarded: false, status: 'complete', title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh' }, '2026-12-15');
assert.equal(reloads, 0);
assert.equal(requestedDate, '2026-12-15', 'ngày TMS phải được chuyển nguyên vẹn tới content script');
assert.equal(dated.pageDate, '2026-12-15');
const passive = await readTab(
  { id: 10, discarded: false, status: 'complete', title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh' },
  '2026-12-15',
  { passive: true },
);
assert.equal(passive.pageDate, '2026-12-15');
assert.deepEqual(requestedOptions, { passive: true }, 'auto mode must be passed to the page reader explicitly');
await assert.rejects(
  () => readTab({ id: 8, discarded: false, status: 'complete', title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh' }, '2026-12-16'),
  (e) => e.code === 'date_failed',
);

// 3. Chrome từ chối: báo lỗi denied kèm tên tab
execMode = 'denied';
await assert.rejects(
  () => readTab({ id: 9, discarded: false, status: 'complete', title: 'Điều hành xe', url: 'https://nhaxe.vexere.com/x' }),
  (e) => e.code === 'denied' && /Điều hành xe/.test(e.message) && /Chi tiết/.test(e.message),
);

// 4. Chọn tab: bỏ PDF và cửa hàng tiện ích, giữ tab bị tạm ngừng
const cands = candidateTabs([
  { id: 1, title: 'vexere.pdf', url: 'https://vexere.com/ve.pdf' },
  { id: 2, title: 'Vexere tiện ích', url: 'https://chromewebstore.google.com/detail/x?q=vexere' },
  { id: 3, title: 'Vexere', url: 'https://nhaxe.vexere.com/dieu-hanh', discarded: true, status: 'unloaded' },
], 'vexere');
assert.deepEqual(cands.map((t) => t.id), [3]);

// 5. Regression: nút "Xem thêm" biến mất nhưng nội dung không đổi không được coi là snapshot đầy đủ.
const readerSource = await readFile(new URL('../content.js', import.meta.url), 'utf8');
assert.match(readerSource, /không xác minh được dữ liệu mới đã tải; không đồng bộ snapshot có thể thiếu/);
assert.doesNotMatch(readerSource, /if \(afterState\.loadMore\) return problem\('incomplete'[\s\S]{0,240}snapshot = after;[\s\S]{0,100}break;/);

// 6. Đảm bảo readPage ưu tiên walker DOM để giữ tab phân cách các ô bảng.
const readPageStart = readerSource.indexOf('  function readPage() {');
const readPageEnd = readerSource.indexOf('\n  const paginationDisabled', readPageStart);
const readPageSource = readerSource.slice(readPageStart, readPageEnd);
assert.match(readPageSource, /walk\(document\.body \|\| document\.documentElement, parts\)/);
assert.ok(readPageSource.indexOf('walk(document.body') < readPageSource.indexOf('document.body?.innerText'),
  'DOM walker phải chạy trước innerText');
// 7. Regression: mọi lần chờ chuyển trang phải dùng chung deadline tổng, không cộng dồn 12 giây × số trang.
assert.match(readerSource, /const READ_PAGINATION_BUDGET_MS = 75000;/);
assert.ok(readerSource.includes('async function prepareVexere(ngayDich, options = {})'));
assert.ok(readerSource.includes('options?.passive === true'));
assert.ok(readerSource.includes('hasActiveTextSelection()'));
assert.ok(readerSource.includes('Tự động bỏ qua lịch nhiều trang'));
assert.ok(readerSource.includes('state.loadMore || state.next'));
const waitCalls = readerSource.match(/await waitForPageChange\([^;\n]*deadlineAt\)/g) ?? [];
assert.equal(waitCalls.length, 3, 'cả ba nhánh phân trang phải truyền deadline chung');
// 8. Regression: Vexere UI variants for the all-routes option must be recognized.
const allPatternLiteral = readerSource.match(/const ALL = (\/.*?\/);/)?.[1];
assert.ok(allPatternLiteral, 'ALL route label matcher must remain explicit and testable');
const allPatternEnd = allPatternLiteral.lastIndexOf('/');
const allPattern = new RegExp(allPatternLiteral.slice(1, allPatternEnd), allPatternLiteral.slice(allPatternEnd + 1));
const normalizeRouteLabel = (value) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
for (const label of ['Tất cả', 'Tất cả tuyến', 'Tất cả các tuyến', 'Tất cả tuyến đường', 'Tất cả các tuyến đường']) {
  assert.equal(allPattern.test(normalizeRouteLabel(label)), true, `must recognize all-routes label: ${label}`);
}
for (const label of ['Biên Hòa - Vũng Tàu', 'Hố Nai - Vũng Tàu']) {
  assert.equal(allPattern.test(normalizeRouteLabel(label)), false, `must not treat a named route as all routes: ${label}`);
}
const chipPatternLiteral = readerSource.match(/const ALL_CHIP = (\/.*?\/);/)?.[1];
assert.ok(chipPatternLiteral, 'ALL_CHIP matcher must remain explicit and testable');
const chipPatternEnd = chipPatternLiteral.lastIndexOf('/');
const chipPattern = new RegExp(chipPatternLiteral.slice(1, chipPatternEnd), chipPatternLiteral.slice(chipPatternEnd + 1));
assert.equal(chipPattern.test(normalizeRouteLabel('Tất cả các tuyến đường')), true);

const chipPatternLiteral = readerSource.match(/const ALL_CHIP = (\\/.*?\\/);/)?.[1];
assert.ok(chipPatternLiteral, 'ALL_CHIP matcher must remain explicit and testable');
const chipPatternEnd = chipPatternLiteral.lastIndexOf('/');
const chipPattern = new RegExp(chipPatternLiteral.slice(1, chipPatternEnd), chipPatternLiteral.slice(chipPatternEnd + 1));
for (const label of ['Tất cả', 'Tất cả tuyến', 'Tất cả các tuyến', 'Tất cả tuyến đường', 'Tất cả các tuyến đường', 'Tất cả các tuyến (12) ×']) {
  assert.equal(chipPattern.test(normalizeRouteLabel(label)), true, `must recognize selected all-routes chip: ${label}`);
}
const isAllLabelSource = readerSource.match(/const isAllLabel = \\(value\\) => \\{([\\s\\S]*?)\\n  \\};/)?.[1];
assert.ok(isAllLabelSource, 'dropdown all-route matcher must remain explicit');
const allMatcher = new Function('norm', 'ALL', 'value', `const isAllLabel = (value) => {${isAllLabelSource}\\n}; return isAllLabel(value);`);
const normLabel = (s) => normalizeRouteLabel(s).replace(/\\s*\\(\\d+\\)\\s*$/, '').replace(/\\s*[×x]\\s*$/, '').trim();
const allRegex = new RegExp(allPatternLiteral.slice(1, allPatternEnd), allPatternLiteral.slice(allPatternEnd + 1));
for (const label of ['Tất cả', 'Tất cả tuyến', 'Tất cả các tuyến', 'Tất cả các tuyến đường', 'Tất cả các tuyến (12) ×']) {
  assert.equal(allMatcher(normLabel, allRegex, label), true, `must recognize dropdown all-routes option: ${label}`);
}
for (const label of ['Biên Hòa - Vũng Tàu', 'Hố Nai - Vũng Tàu']) {
  assert.equal(allMatcher(normLabel, allRegex, label), false, `must not treat a named route as all routes: ${label}`);
}

// Execute the reader twice in the same page world: an extension update must replace stale code.
assert.doesNotMatch(readerSource, /if\\s*\\(window\\.__tmsTabRead\\)\\s*return\\s*;/,
  're-injection must replace an existing reader');
const reinjectionWindow = {
  __tmsDateUtils: {
    toIso: () => null, fmtLike: (_value, iso) => iso, hasDateShape: () => false,
    resolveDateCandidates: () => null, fromSplitParts: () => null,
  },
};
const context = createContext({ window: reinjectionWindow });
runInContext(readerSource, context);
const firstReader = reinjectionWindow.__tmsTabRead;
assert.equal(typeof firstReader, 'function');
runInContext(readerSource, context);
assert.equal(typeof reinjectionWindow.__tmsTabRead, 'function');
assert.notStrictEqual(reinjectionWindow.__tmsTabRead, firstReader,
  'second injection must replace the stale reader');

console.log('Đạt kiểm thử reader, route labels, selected date, pagination và reinjection');
