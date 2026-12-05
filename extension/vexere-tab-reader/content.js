// TMS - Đọc lịch từ tab khác: bóc chữ của trang như khi bôi đen và sao chép.
// - Trên trang Vexere: trước khi đọc, kiểm tra ngày và bộ lọc tuyến; nếu chưa đúng thì đổi về hôm nay và "Tất cả tuyến",
//   rồi chờ bảng tải xong mới bóc chữ. Trang đã hết phiên đăng nhập hoặc không đổi được bộ lọc thì trả lỗi rõ ràng.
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

  // ---------- Chuẩn bị bộ lọc trên trang Vexere ----------
  const TZ = 'Asia/Ho_Chi_Minh';
  const LOGIN_MSG = 'Phiên đăng nhập Vexere đã hết. Đăng nhập lại Vexere trên máy văn phòng rồi thử lại.';
  const ROUTE = /\S\s-\s\S|→/;          // tên tuyến dạng "Biên Hòa - Vũng Tàu"
  const ALL = /^tat ca( tuyen)?$/;     // "Tất cả" / "Tất cả tuyến" (đã bỏ dấu, chữ thường)
  const SETTLE_MAX_MS = 6000;

  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onVexere = () => /vexere/i.test(location.hostname);
  const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && shown(el);
  const problem = (error, message) => ({ error, message });

  // Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd
  const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  // Nhận ngày từ chữ: yyyy-mm-dd hoặc dd/mm/yyyy (dấu /, . hoặc -)
  function toIso(s) {
    const t = String(s ?? '');
    let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/(\d{2})[./-](\d{2})[./-](\d{4})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  }
  // Ghi ngày theo đúng kiểu ô đang dùng
  function fmtLike(sample, iso) {
    const [y, m, d] = iso.split('-');
    if (/^\d{4}-/.test(sample)) return iso;
    const sep = (sample.match(/\d{2}([./-])\d{2}/) || [])[1] ?? '/';
    return `${d}${sep}${m}${sep}${y}`;
  }
  const vnDate = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  // Ô ngày: input kiểu date, hoặc ô văn bản có ngày và nhãn / tên liên quan đến "ngày"
  function dateInputs() {
    // Ô chỉ đọc (readonly) vẫn tính: Vexere mới hiển thị ngày trong ô chỉ đọc có biểu tượng lịch
    const cand = [...document.querySelectorAll('input')].filter((i) => visible(i) && !i.disabled && i.type !== 'password');
    const hinted = cand.filter((i) => {
      if (i.type === 'date') return true;
      const hint = norm(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''} ${i.closest('label, div')?.textContent?.slice(0, 40) ?? ''}`);
      return !!toIso(i.value) && /ngay|date/.test(hint);
    });
    if (hinted.length) return hinted;
    // Giao diện mới không có nhãn: ô hiển thị đúng một ngày đầy đủ (dd/mm/yyyy hoặc yyyy-mm-dd)
    return cand.filter((i) => i.type === 'date' || /^\s*\d{2}[./-]\d{2}[./-]\d{4}\s*$|^\d{4}-\d{2}-\d{2}$/.test(i.value));
  }

  // Ngày đang hiển thị trên trang (yyyy-mm-dd), hoặc null nếu không xác định được
  function pageDate() {
    const inp = dateInputs()[0];
    if (inp) return toIso(inp.value);
    const q = new URLSearchParams(location.search);
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    return toIso(h.get('d') ?? q.get('d') ?? q.get('date') ?? '');
  }

  function findExact(re) {
    for (const el of document.querySelectorAll('button, a, [role="button"], [role="tab"], span, div, p, li')) {
      if (!visible(el) || !re.test(norm(el.textContent))) continue;
      return el.closest('button, a, [role="button"]') || el;
    }
    return null;
  }

  // Gán giá trị cho ô điều khiển của React (phải dùng setter gốc) rồi báo thay đổi
  function setNative(el, value) {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Đặt ngày hiển thị thành iso: với hôm nay thì bấm nút "Hôm nay" nếu có (nút này chỉ đưa về hôm nay), không thì đặt giá trị ô ngày. Trả false nếu không tìm thấy cách nào.
  function setToday(iso) {
    const btn = iso === todayIso() ? findExact(/^hom nay$/) : null;
    if (btn) { btn.click(); return true; }
    const inp = dateInputs()[0];
    if (inp) {
      setNative(inp, inp.type === 'date' ? iso : fmtLike(inp.value, iso));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return true;
    }
    return pickCalendarDay(iso);
  }

  // ---------- Lịch ô ngày (bảng Tháng … với T2…CN): bấm đúng ô ngày ----------
  // Tiêu đề "Tháng 12 2026" và hai nút mũi tên trước / sau cùng một hàng
  function calendarHeader() {
    for (const el of document.querySelectorAll('div, span, p, h2, h3, h4')) {
      if (!visible(el) || el.children.length > 3) continue;
      const m = norm(el.textContent).match(/^thang\s*(\d{1,2})\s*(\d{4})$/);
      if (m) return { el, m: Number(m[1]), y: Number(m[2]) };
    }
    return null;
  }

  function calendarArrows(el) {
    const row = el.parentElement;
    if (!row) return null;
    const btns = [...row.querySelectorAll('button, [role="button"], a, span, i, div')]
      .filter((b) => visible(b) && b !== el && b.children.length <= 1 && (/^[<>‹›❮❯]$/.test(b.textContent.trim()) || (!b.textContent.trim() && b.querySelector('svg'))));
    if (btns.length < 2) return null;
    return { prev: btns[0], next: btns[btns.length - 1] };
  }

  // Các ô ngày của lưới: phần tử có số ở dòng đầu, đủ cả ngày 1 và 28, số ô là bội của 7
  function calendarCells() {
    const groups = new Map();
    for (const el of document.querySelectorAll('div, span, td, button, a, li')) {
      if (!visible(el) || el.children.length > 4) continue;
      const first = (el.innerText || '').split('\n')[0].trim();
      if (!/^\d{1,2}$/.test(first) || !el.parentElement) continue;
      if (!groups.has(el.parentElement)) groups.set(el.parentElement, []);
      groups.get(el.parentElement).push({ el, day: Number(first) });
    }
    let best = null;
    for (const cells of groups.values()) {
      const days = cells.map((c) => c.day);
      if (cells.length >= 28 && cells.length <= 42 && cells.length % 7 === 0 && days.includes(1) && days.includes(28)) {
        if (!best || cells.length > best.length) best = cells;
      }
    }
    return best;
  }

  // Bấm đúng ngày iso trên lịch: chuyển đúng tháng trước, rồi bấm ô ngày
  async function pickCalendarDay(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    for (let i = 0; i < 24; i++) {
      const h = calendarHeader();
      if (!h) return false;
      if (h.m === m && h.y === y) break;
      const arrows = calendarArrows(h.el);
      if (!arrows) return false;
      const dangThang = h.y * 12 + h.m;
      arrows[(y * 12 + m) > dangThang ? 'next' : 'prev'].click();
      await waitReady(() => { const x = calendarHeader(); return !!x && (x.m !== h.m || x.y !== h.y); }, 3000);
    }
    const h = calendarHeader();
    if (!h || h.m !== m || h.y !== y) return false;
    const cells = calendarCells();
    if (!cells) return false;
    // Ô ngày 1 của tháng là số 1 đứng ngay trước số 2 (các ô của tháng trước / sau không có cặp này)
    const idx = cells.findIndex((c, i) => c.day === 1 && cells[i + 1]?.day === 2);
    if (idx < 0) return false;
    const cell = cells[idx + d - 1];
    if (!cell || cell.day !== d) return false;
    cell.el.click();
    return true;
  }

  // Bộ lọc tuyến: <select> có tên tuyến, hoặc ô tùy chỉnh hiện tên tuyến. Không có thì null (trang không lọc theo tuyến).
  // Trang ver2 hiện mọi tuyến cùng lúc khi ô lọc là "Tất cả tuyến đường" (có thể kèm dấu × của thẻ lọc)
  const ALL_CHIP = /^tat ca tuyen( duong)?\b/;
  function allRoutesShown() {
    const bang = document.querySelector('table');
    const mep = bang ? bang.getBoundingClientRect().top : Infinity;
    for (const el of document.querySelectorAll('div, span, button, [role="combobox"], [role="button"], label, li')) {
      if (!visible(el) || el.closest('table')) continue;
      if (el.getBoundingClientRect().top >= mep) continue;   // chỉ xét bộ lọc phía trên bảng
      const t = norm(el.textContent);
      if (t.length > 0 && t.length < 40 && ALL_CHIP.test(t)) return true;
    }
    return false;
  }

  // Các chữ có chữ "tuyến" đang hiện trên trang: để báo lỗi kèm bằng chứng khi không tìm thấy bộ lọc
  function routeHints() {
    const out = [];
    for (const el of document.querySelectorAll('div, span, button, label, li')) {
      if (!visible(el) || el.closest('table')) continue;
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t && t.length < 50 && /tuyen/i.test(norm(t)) && !out.includes(t)) out.push(t);
      if (out.length >= 4) break;
    }
    return out.length ? ` (Trang đang có: ${out.join(' | ')})` : '';
  }

  function routeControl() {
    for (const sel of document.querySelectorAll('select')) {
      if (visible(sel) && [...sel.options].some((o) => ROUTE.test(o.textContent))) return { kind: 'select', el: sel };
    }
    for (const el of document.querySelectorAll('div, span, button, [role="combobox"], [role="button"]')) {
      if (!visible(el) || el.closest('table')) continue;
      const t = el.textContent.trim();
      if (t.length < 60 && ROUTE.test(norm(t)) && el.querySelectorAll('*').length <= 3) return { kind: 'custom', el };
    }
    return null;
  }

  // Sau khi đổi, chữ trên ô không còn là tên tuyến nên đọc lại trạng thái từ chính phần tử đã tìm thấy
  const routeNow = (ctrl) => (ctrl.el.isConnected ? ctrl : routeControl());

  const isAll = (ctrl) => (ctrl.kind === 'select'
    ? ALL.test(norm(ctrl.el.selectedOptions[0]?.textContent ?? ''))
    : ALL.test(norm(ctrl.el.textContent)));

  // Ô tuyến dạng tìm kiếm: ô nhập có tên tuyến (value), mở ra thì hiện danh sách tuyến
  function routeInput() {
    for (const el of document.querySelectorAll('input')) {
      if (visible(el) && !el.disabled && ROUTE.test(norm(el.value))) return el;
    }
    return null;
  }

  function routeOptions() {
    const out = [];
    for (const el of document.querySelectorAll('li, [role="option"], div, span, a, button')) {
      if (!visible(el) || el.children.length > 1 || el.tagName === 'INPUT') continue;
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (!t || t.length > 60 || !ROUTE.test(norm(t))) continue;
      if (!out.some((o) => norm(o.text) === norm(t))) out.push({ el, text: t });
    }
    return out;
  }

  // Mở danh sách tuyến rồi trả về tên các tuyến (không chọn gì)
  async function listRoutes() {
    const inp = routeInput();
    if (!inp) return [];
    inp.click();
    await sleep(400);
    const names = routeOptions().map((o) => o.text);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(200);
    return names;
  }

  // Chọn đúng một tuyến trong danh sách; trả true nếu ô tuyến đã hiện đúng tuyến đó
  async function chooseRoute(name) {
    const inp = routeInput();
    if (inp && norm(inp.value) === norm(name)) return true;
    if (inp) inp.click();
    await sleep(400);
    const opt = routeOptions().find((o) => norm(o.text) === norm(name));
    if (!opt) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return false;
    }
    opt.el.click();
    await waitReady(() => { const x = routeInput(); return !!x && norm(x.value) === norm(name); }, 4000);
    const sau = routeInput();
    return !!sau && norm(sau.value) === norm(name);
  }

  // Chọn "Tất cả tuyến". Trả 'khong_co' nếu không có mục đó trong danh sách.
  async function setAllRoutes(ctrl) {
    if (ctrl.kind === 'select') {
      const opt = [...ctrl.el.options].find((o) => ALL.test(norm(o.textContent)));
      if (!opt) return 'khong_co';
      setNative(ctrl.el, opt.value);
      return 'da_chon';
    }
    ctrl.el.click();
    await sleep(350);
    const opt = [...document.querySelectorAll('[role="option"], li, div, span, a, button')]
      .find((el) => visible(el) && el.querySelectorAll('*').length <= 2 && ALL.test(norm(el.textContent)));
    if (!opt) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return 'khong_co';
    }
    opt.click();
    return 'da_chon';
  }

  function onLoginPage() {
    if (/login|dang-nhap|signin/i.test(location.pathname)) return true;
    return [...document.querySelectorAll('input[type="password"]')].some(visible);
  }

  function busy() {
    return [...document.querySelectorAll('[aria-busy="true"], [class*="loading" i], [class*="spinner" i], [class*="skeleton" i]')].some(visible);
  }

  // Chờ trang ổn định: DOM không đổi trong 800 ms, không còn biểu tượng tải; tối đa maxMs
  function settle(maxMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      let last = Date.now();
      const obs = new MutationObserver(() => { last = Date.now(); });
      obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      const timer = setInterval(() => {
        const elapsed = Date.now() - start;
        const quiet = elapsed >= 600 && Date.now() - last >= 800 && !busy();
        if (quiet || elapsed >= maxMs) {
          clearInterval(timer);
          obs.disconnect();
          resolve(quiet);
        }
      }, 150);
    });
  }

  // Chờ điều kiện đúng (ngày / tuyến đã đổi) tối đa maxMs, rồi chờ bảng tải xong trong phần thời gian còn lại
  function waitReady(cond, maxMs = SETTLE_MAX_MS) {
    const end = Date.now() + maxMs;
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        if (cond() || Date.now() >= end) {
          clearInterval(timer);
          settle(Math.max(0, end - Date.now())).then(() => resolve(cond()));
        }
      }, 150);
    });
  }

  // Trả về null nếu trang đã sẵn sàng, hoặc {error, message} nếu phải dừng.
  async function prepareVexere(ngayDich, tuyen) {
    if (onLoginPage()) return problem('login', LOGIN_MSG);

    // Ngày cần đọc: ngày được yêu cầu (yyyy-mm-dd), mặc định là hôm nay
    const dich = /^\d{4}-\d{2}-\d{2}$/.test(String(ngayDich ?? '')) ? ngayDich : todayIso();
    if (pageDate() !== dich) {
      if (!setToday(dich)) {
        return problem('date_failed', `Không tìm thấy ô chọn ngày trên trang Vexere để đổi sang ${vnDate(dich)}. Mở đúng trang Điều hành xe rồi thử lại.`);
      }
      await waitReady(() => pageDate() === dich);
      if (onLoginPage()) return problem('login', LOGIN_MSG);
      const sau = pageDate();
      if (sau !== dich) {
        const dang = sau ? vnDate(sau) : 'không xác định';
        return problem('date_failed', `Vexere vẫn hiện ngày ${dang}, chưa đổi sang ${vnDate(dich)}. Chọn ngày ${vnDate(dich)} trên trang rồi thử lại.`);
      }
    }

    // Đọc đúng một tuyến trong danh sách (nhiều tuyến do bên gọi lặp lại)
    if (tuyen) {
      if (!(await chooseRoute(tuyen))) {
        return problem('route_failed', `Không chọn được tuyến "${tuyen}" trên Vexere. Mở trang Vexere rồi thử lại.`);
      }
      return null;
    }
    if (allRoutesShown()) return null;   // đã là "Tất cả tuyến đường": không cần đổi bộ lọc
    const ctrl = routeControl();
    if (ctrl && !isAll(ctrl)) {
      const kq = await setAllRoutes(ctrl);
      if (kq === 'khong_co') {
        return problem('route_failed', 'Không tìm thấy mục "Tất cả tuyến" trong bộ lọc tuyến của Vexere. Chọn "Tất cả" rồi thử lại.' + routeHints());
      }
      await waitReady(() => { const c = routeNow(ctrl); return !!c && isAll(c); });
      if (onLoginPage()) return problem('login', LOGIN_MSG);
      const sau = routeNow(ctrl);
      if (!sau || !isAll(sau)) {
        return problem('route_failed', 'Không đổi được bộ lọc tuyến sang "Tất cả tuyến". Chọn "Tất cả" trên trang Vexere rồi thử lại.');
      }
    }
    return null;
  }

  // ---------- Bóc chữ ----------
  function readPage() {
    const tables = [...document.querySelectorAll('table')].filter((t) => shown(t) && t.rows.length > 0).length;
    // Giống bôi đen toàn trang rồi Ctrl+C: trình duyệt tự xuống dòng theo bố cục hiển thị (innerText).
    // Nếu không lấy được chữ thì dùng cách bóc chữ dự phòng (walk).
    let raw = String(document.body?.innerText ?? '');
    if (!raw.trim()) {
      const parts = [];
      walk(document.body || document.documentElement, parts);
      raw = parts.join('');
    }
    const lines = raw.split('\n').map((l) => l.split('\t').map((x) => x.replace(/\s+/g, ' ').trim()).join('\t').trim());
    // Gộp dòng trống liên tiếp
    const text = lines.filter((l, i) => l || (i > 0 && lines[i - 1])).join('\n').trim();
    return { text: text.slice(0, 200000), tables, title: document.title, url: location.href };
  }

  // ---------- Đọc vé từng chuyến (tab Hành khách) ----------
  // Lưới chuyến nằm ở cột trái: mỗi thẻ có giờ "HH:MM". Bấm thẻ → khung chuyến bên phải hiện đầu chuyến và các tab.
  const GIO = /^\d{2}:\d{2}$/;
  const HANH_KHACH = /^hanh khach \(\d+\)$/;

  function tripCards() {
    const out = [];
    for (const el of document.querySelectorAll('div, span, p, b, strong')) {
      if (!visible(el) || el.children.length > 2) continue;
      const gio = el.textContent.trim();
      if (!GIO.test(gio)) continue;
      const r = el.getBoundingClientRect();
      if (r.left > window.innerWidth * 0.3 || r.width > 220) continue;   // chỉ lưới bên trái
      let card = el;
      while (card.parentElement && card.parentElement.textContent.trim().startsWith(gio) && card.parentElement.textContent.trim().length < 60) {
        card = card.parentElement;
      }
      if (!out.some((c) => c.card === card)) out.push({ gio, card });
    }
    return out;
  }

  // Đầu chuyến đang mở (giờ + ngày + tuyến), hoặc null
  function openHeader() {
    for (const el of document.querySelectorAll('div, span, p, h1, h2, h3')) {
      if (!visible(el)) continue;
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t.length > 200 || !/\(\d{2}:\d{2}\)/.test(t) || !/\d{2}\/\d{2}\/\d{4}/.test(t)) continue;
      if (el.querySelectorAll('div, span').length > 12) continue;
      return t;
    }
    return null;
  }

  function passengerTable() {
    for (const t of document.querySelectorAll('table')) {
      if (!shown(t)) continue;
      const head = [...(t.rows[0]?.cells ?? [])].map((c) => norm(c.textContent));
      if (head.includes('so ghe') && head.some((h) => h.startsWith('so dien thoai'))) return t;
    }
    return null;
  }

  function passengerRows(t) {
    const head = [...t.rows[0].cells].map((c) => norm(c.textContent));
    const idx = (re) => head.findIndex((h) => re.test(h));
    const col = { ghe: idx(/^so ghe/), ten: idx(/^ten hk/), sdt: idx(/^so dien thoai/), tien: idx(/^tong tien/), tt: idx(/^trang thai/) };
    const rows = [];
    for (const tr of [...t.rows].slice(1)) {
      if (tr.closest('table') !== t || hidden(tr)) continue;
      const cells = [...tr.cells].map(cellText);
      if (!cells.some(Boolean)) continue;
      const pick = (k) => (col[k] >= 0 ? cells[col[k]] ?? '' : '');
      rows.push({ ghe: pick('ghe'), ten: pick('ten'), sdt: pick('sdt'), tien: pick('tien'), tt: pick('tt') });
    }
    return rows;
  }

  window.__tmsTabTickets = async (ngay, tuyen) => {
    if (onVexere()) {
      const loi = await prepareVexere(ngay, tuyen);
      if (loi) return loi;
    }
    const trips = [];
    let truoc = openHeader();
    for (const c of tripCards()) {
      c.card.click();
      await waitReady(() => { const h = openHeader(); return !!h && h !== truoc && h.startsWith(c.gio); }, 6000);
      const dau = openHeader();
      if (!dau || dau === truoc || !dau.startsWith(c.gio)) {
        trips.push({ gio: c.gio, loi: 'Không mở được chuyến này trên Vexere' });
        continue;
      }
      truoc = dau;
      const tab = findExact(HANH_KHACH);
      if (!tab) { trips.push({ gio: c.gio, dau, loi: 'Không thấy tab Hành khách' }); continue; }
      const soKhach = Number((norm(tab.textContent).match(/\((\d+)\)/) || [])[1]);
      tab.click();
      await waitReady(() => !!passengerTable(), 5000);
      const t = passengerTable();
      trips.push({
        gio: c.gio, dau, so_khach: Number.isFinite(soKhach) ? soKhach : null,
        rows: t ? passengerRows(t) : null, loi: t ? undefined : 'Không thấy bảng khách',
      });
    }
    return { trips, title: document.title, url: location.href };
  };

  // Danh sách tuyến trong ô tuyến dạng tìm kiếm (rỗng nếu trang không có ô như vậy)
  window.__tmsTabRouteNames = async () => {
    if (!onVexere()) return { names: [] };
    if (onLoginPage()) return problem('login', LOGIN_MSG);
    return { names: await listRoutes() };
  };

  window.__tmsTabRead = async (ngay, tuyen) => {
    if (onVexere()) {
      const loi = await prepareVexere(ngay, tuyen);
      if (loi) return loi;
    }
    return readPage();
  };
})();
