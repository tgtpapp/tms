// Bộ chuẩn hóa ngày dùng chung cho content script Vexere.
// Không dùng new Date(string): ngày DD/MM/YYYY có thể bị JavaScript hiểu sai locale.
(() => {
  const DATE_PATTERNS = [
    { re: /(?:^|[^\d])(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/, order: 'ymd' },
    { re: /(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/, order: 'dmy' },
  ];

  function validIso(year, month, day) {
    const y = Number(year), m = Number(month), d = Number(day);
    if (!Number.isInteger(y) || y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function toIso(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    const matches = [];
    for (const item of DATE_PATTERNS) {
      const m = item.re.exec(text);
      if (!m) continue;
      const iso = item.order === 'ymd'
        ? validIso(m[1], m[2], m[3])
        : validIso(m[3], m[2], m[1]);
      matches.push(iso);
    }
    if (matches.length !== 1 || !matches[0]) return null;
    const all = [];
    for (const item of DATE_PATTERNS) {
      const scan = new RegExp(item.re.source, item.re.flags.includes('g') ? item.re.flags : item.re.flags + 'g');
      for (const m of text.matchAll(scan)) all.push(m[0]);
    }
    return all.length === 1 ? matches[0] : null;
  }

  function hasDateShape(raw) {
    const text = String(raw ?? '').trim();
    return DATE_PATTERNS.some((item) => item.re.test(text));
  }

  function isDateText(raw) {
    return toIso(raw) !== null;
  }

  // Ghép các mảnh ngày đã được DOM xác định thuộc cùng một datepicker.
  // Hàm thuần để có thể kiểm thử độc lập, không tự suy luận từ số rời rạc.
  function fromSplitParts(raw) {
    const text = String(raw ?? '').replace(/\\s+/g, ' ').trim();
    if (!text) return null;
    const ymdRe = /(?:^|\\D)(\\d{4})[\\s./-]*(\\d{1,2})[\\s./-]*(\\d{1,2})(?:\\D|$)/g;
    const dmyRe = /(?:^|\\D)(\\d{1,2})[\\s./-]*(\\d{1,2})[\\s./-]*(\\d{4})(?:\\D|$)/g;
    const ymdMatches = [...text.matchAll(ymdRe)];
    const dmyMatches = [...text.matchAll(dmyRe)];
    if (ymdMatches.length + dmyMatches.length !== 1) return null;
    const ymd = ymdMatches[0] ?? null;
    const match = ymd ?? dmyMatches[0];
    return ymd ? toIso(`${match[1]}-${match[2]}-${match[3]}`) : toIso(`${match[1]}/${match[2]}/${match[3]}`);
  }

  // Chỉ trả ngày khi mọi nguồn có chứa mẫu ngày đều hợp lệ và thống nhất.
  function resolveDateCandidates(...values) {
    const candidates = values.map((raw) => String(raw ?? '').trim()).filter(Boolean);
    for (const raw of candidates) {
      if (hasDateShape(raw) && !toIso(raw)) return null;
    }
    const dates = candidates.map(toIso).filter(Boolean);
    if (!dates.length || dates.some((date) => date !== dates[0])) return null;
    return dates[0];
  }

  function fmtLike(sample, iso) {
    const normalized = toIso(iso);
    if (!normalized) return '';
    const parts = normalized.split('-');
    const year = parts[0], month = parts[1], day = parts[2];
    const text = String(sample ?? '').trim();
    const ymd = text.match(/(?:^|[^\d])(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?!\d)/);
    if (ymd) return year + ymd[2] + month.padStart(ymd[3].length, '0') + ymd[2] + day.padStart(ymd[4].length, '0');
    const dmy = text.match(/(?:^|[^\d])(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?!\d)/);
    if (dmy) return day.padStart(dmy[1].length, '0') + dmy[2] + month.padStart(dmy[3].length, '0') + dmy[2] + year;
    return day + '/' + month + '/' + year;
  }

  globalThis.__tmsDateUtils = Object.freeze({ toIso, hasDateShape, isDateText, fromSplitParts, resolveDateCandidates, fmtLike });
})();
