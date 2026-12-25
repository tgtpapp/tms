// Bộ chuẩn hóa ngày dùng chung cho content script Vexere.
// Không dùng new Date(string): ngày DD/MM/YYYY có thể bị JavaScript hiểu sai locale.
(() => {
  const DATE_PATTERNS = [
    { re: /(?:^|[^\\d])(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})(?!\\d)/, order: 'ymd' },
    { re: /(?:^|[^\\d])(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4})(?!\\d)/, order: 'dmy' },
  ];

  function validIso(year, month, day) {
    const y = Number(year), m = Number(month), d = Number(day);
    if (!Number.isInteger(y) || y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function toIso(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    const matches = [];
    for (const { re, order } of DATE_PATTERNS) {
      const m = re.exec(text);
      if (!m) continue;
      const iso = order === 'ymd'
        ? validIso(m[1], m[2], m[3])
        : validIso(m[3], m[2], m[1]);
      // Một chuỗi ngày sai lịch phải bị từ chối, không được rơi sang cách diễn giải khác.
      matches.push(iso);
    }
    if (matches.length !== 1 || !matches[0]) return null;
    // Không chấp nhận chuỗi có nhiều ngày khác nhau.
    const all = [];
    for (const { re } of DATE_PATTERNS) {
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      const scan = new RegExp(re.source, flags);
      for (const m of text.matchAll(scan)) all.push(m[0]);
    }
    return all.length === 1 ? matches[0] : null;
  }

  function isDateText(raw) {
    return toIso(raw) !== null;
  }

  function fmtLike(sample, iso) {
    const normalized = toIso(iso);
    if (!normalized) return '';
    const [year, month, day] = normalized.split('-');
    const text = String(sample ?? '').trim();
    const ymd = text.match(/(?:^|[^\\d])(\\d{4})([-/])(\\d{1,2})\\2(\\d{1,2})(?!\\d)/);
    if (ymd) return `${year}${ymd[2]}${month.padStart(ymd[3].length, '0')}${ymd[2]}${day.padStart(ymd[4].length, '0')}`;
    const dmy = text.match(/(?:^|[^\\d])(\\d{1,2})([./-])(\\d{1,2})\\2(\\d{4})(?!\\d)/);
    if (dmy) return `${day.padStart(dmy[1].length, '0')}${dmy[2]}${month.padStart(dmy[3].length, '0')}${dmy[2]}${year}`;
    return `${day}/${month}/${year}`;
  }

  globalThis.__tmsDateUtils = Object.freeze({ toIso, isDateText, fmtLike });
})();
