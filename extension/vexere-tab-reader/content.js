// TMS - Đọc lịch từ tab khác: bóc chữ của trang như khi bôi đen và sao chép.
// - Bảng (table): mỗi dòng một hàng, các ô cách nhau bằng tab (cột rõ ràng).
// - Khối khác (div, p, li, tiêu đề…): xuống dòng theo cấu trúc trang.
// - Bỏ mã rác: script, style, svg, nút bấm, ô nhập; bỏ phần đang ẩn.
// File này chỉ được bơm khi người dùng nhờ đọc tab (không chạy trên mọi trang).
(() => {
  if (window.__tmsTabRead) return;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'OPTION']);
  const BLOCK = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER',
    'MAIN', 'NAV', 'ASIDE', 'FORM', 'FIELDSET', 'DL', 'DT', 'DD', 'TR', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'BLOCKQUOTE', 'PRE', 'HR', 'BR', 'LABEL']);

  function hidden(el) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    const cs = getComputedStyle(el);
    return cs.display === 'none' || cs.visibility === 'hidden';
  }

  // Phần tử và mọi tổ tiên của nó đều hiện (bảng nằm trong khối ẩn thì không tính)
  function shown(el) {
    for (let n = el; n && n.nodeType === Node.ELEMENT_NODE; n = n.parentElement) if (hidden(n)) return false;
    return true;
  }

  // Chữ của một ô bảng: gộp về một dòng
  function cellText(td) {
    const parts = [];
    walk(td, parts);
    return parts.join('').replace(/\s+/g, ' ').trim();
  }

  // Một bảng thành các dòng, ô cách nhau bằng tab (chỉ lấy hàng của đúng bảng này, không lấy bảng lồng)
  function tableText(t) {
    const rows = [];
    for (const tr of t.querySelectorAll('tr')) {
      if (tr.closest('table') !== t || hidden(tr)) continue;
      const cells = [...tr.children]
        .filter((c) => (c.tagName === 'TD' || c.tagName === 'TH') && !hidden(c))
        .map(cellText);
      if (cells.some(Boolean)) rows.push(cells.join('\t'));
    }
    return rows.join('\n');
  }

  function walk(node, out) {
    if (node.nodeType === Node.TEXT_NODE) { out.push(node.nodeValue); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName;
    if (SKIP.has(tag) || hidden(node)) return;
    if (tag === 'TABLE') { out.push('\n' + tableText(node) + '\n'); return; }
    const blk = BLOCK.has(tag);
    if (blk) out.push('\n');
    for (const c of node.childNodes) walk(c, out);
    if (blk) out.push('\n');
  }

  window.__tmsTabRead = () => {
    const tables = [...document.querySelectorAll('table')].filter((t) => shown(t) && t.rows.length > 0).length;
    const parts = [];
    walk(document.body || document.documentElement, parts);
    const lines = parts.join('').split('\n').map((l) => l.split('\t').map((s) => s.replace(/\s+/g, ' ').trim()).join('\t').trim());
    // Gộp dòng trống liên tiếp
    const text = lines.filter((l, i) => l || (i > 0 && lines[i - 1])).join('\n').trim();
    return { text: text.slice(0, 200000), tables, title: document.title, url: location.href };
  };
})();
