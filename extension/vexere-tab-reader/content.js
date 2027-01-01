// TMS - Đọc lịch từ tab khác: bóc chữ của trang như khi bôi đen và sao chép.
// - Trên trang Vexere: trước khi đọc, kiểm tra ngày và bộ lọc tuyến; nếu chưa đúng thì đổi về hôm nay và "Tất cả tuyến",
//   rồi chờ bảng tải xong mới bóc chữ. Trang đã hết phiên đăng nhập hoặc không đổi được bộ lọc thì trả lỗi rõ ràng.
// - Bảng (table): mỗi dòng một hàng, các ô cách nhau bằng tab (cột rõ ràng).
// - Khối khác (div, p, li, tiêu đề…): xuống dòng theo cấu trúc trang.
// - Bỏ mã rác: script, style, svg, nút bấm, ô nhập; bỏ phần đang ẩn.
// File này chỉ được bơm khi người dùng nhờ đọc tab (không chạy trên mọi trang).
(() => {
  // Re-injection replaces the previous page reader after an extension update.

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
  const ALL = /^tat ca(?: cac)?(?: tuyen(?: duong)?)?$/; // "Tất cả", "Tất cả tuyến", "Tất cả các tuyến/đường"
  const isAllLabel = (value) => {
    const label = norm(value).replace(/\\s*\\(\\d+\\)\\s*$/, '').replace(/\\s*[×x]\\s*$/, '').trim();
    return ALL.test(label);
  };
  const SETTLE_MAX_MS = 6000;
  // Giới hạn tổng thời gian lật trang; tránh chờ 50 × 12 giây khi Vexere không phản hồi.
  const READ_PAGINATION_BUDGET_MS = 75000;

  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onVexere = () => /vexere/i.test(location.hostname);
  const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && shown(el);
  const problem = (error, message) => ({ error, message });

  // querySelectorAll không xuyên qua Shadow DOM. Duyệt các shadow root mở để
  // tìm bộ chọn ngày/lịch; không truy cập shadow root đóng.
  function queryAllDeep(selector, root = document) {
    const found = [];
    const seen = new Set();
    const visit = (scope) => {
      if (!scope?.querySelectorAll) return;
      for (const el of scope.querySelectorAll(selector)) {
        if (!seen.has(el)) { seen.add(el); found.push(el); }
      }
      for (const host of scope.querySelectorAll('*')) {
        if (host.shadowRoot) visit(host.shadowRoot);
      }
    };
    visit(root);
    return found;
  }

  function queryOneDeep(selector, root = document) {
    return queryAllDeep(selector, root)[0] ?? null;
  }

  // Ngày hôm nay theo giờ Việt Nam, dạng yyyy-mm-dd
  const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  // Dùng chung parser ngày đã kiểm tra lịch thực tế; không tự đoán locale.
  const DATE = window.__tmsDateUtils;
  if (!DATE) throw new Error('Thiếu bộ chuẩn hóa ngày Vexere (date-utils.js).');
  const { toIso, fmtLike, hasDateShape, resolveDateCandidates } = DATE;
  const vnDate = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  // Đọc mọi nguồn ngày có cấu trúc trước khi xét chữ hiển thị. Một nguồn ngày sai hoặc
  // các nguồn mâu thuẫn sẽ khiến resolveDateCandidates trả null (fail-closed).
  function elementDateValues(el) {
    if (!el) return [];
    const values = [
      el.value, el.defaultValue, el.getAttribute('value'),
      el.getAttribute('data-date'), el.getAttribute('data-value'),
      el.getAttribute('data-iso'), el.getAttribute('aria-label'),
      el.getAttribute('title'), el.getAttribute('datetime'),
      el.getAttribute('placeholder'),
    ];
    // Một số datepicker gắn dữ liệu ngày bằng data-* tùy framework.
    for (const name of el.getAttributeNames?.() ?? []) {
      if (/^data-(?:date|value|iso|selected-date|current-date)$/i.test(name)) values.push(el.getAttribute(name));
    }
    return values.map((v) => String(v ?? '').trim()).filter(Boolean);
  }

  function dateValuesInTree(el) {
    if (!el) return [];
    const values = elementDateValues(el);
    for (const child of queryAllDeep('[data-date], [data-value], [data-iso], [datetime], [aria-label], [title]', el) ?? []) {
      values.push(...elementDateValues(child));
    }
    return values;
  }

  // Một số datepicker render ngày thành ba span/div riêng (ví dụ: 25 / 12 / 2026).
  // Chỉ ghép khi phần tử cha có ngữ cảnh datepicker rõ ràng, tránh đoán từ số bất kỳ.
  function splitDateCandidate(el) {
    if (!el) return null;
    const meta = norm([
      el.tagName, el.id, typeof el.className === 'string' ? el.className : '',
      el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('title'),
      el.getAttribute('data-testid'), el.getAttribute('aria-haspopup'),
    ].filter(Boolean).join(' '));
    const hasCalendarIcon = !!queryOneDeep('svg[class*="calendar" i], [class*="calendar" i], [aria-label*="calendar" i], [data-icon*="calendar" i]', el);
    if (!/(date|ngay|calendar|datepicker|date-picker)/.test(meta) && !hasCalendarIcon && !el.matches('[aria-haspopup="dialog"], [role="combobox"]')) return null;
    const leaves = [...(queryAllDeep('span, div, time, p', el) ?? [])]
      .filter((node) => visible(node) && node.children.length === 0)
      .map((node) => String(node.textContent ?? '').trim())
      .filter(Boolean);
    return DATE.fromSplitParts(leaves.join(' '));
  }

  function dateTextCandidates(el) {
    if (!el) return [];
    const values = dateValuesInTree(el);
    const split = splitDateCandidate(el);
    if (split) values.push(split);
    const text = String(el.textContent ?? '').trim();
    if (text) values.push(text);
    return values;
  }

  // Ô ngày: input kiểu date, hoặc ô văn bản có ngày và nhãn / tên liên quan đến "ngày"
  function dateInputs() {
    // Ô chỉ đọc (readonly) vẫn tính: Vexere hiển thị ngày trong ô chỉ đọc có biểu tượng lịch
    const cand = [...queryAllDeep('input')].filter((i) => visible(i) && !i.disabled && i.type !== 'password');
    const hinted = cand.filter((i) => {
      if (i.type === 'date') return true;
      const hint = norm(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''} ${i.closest('label, div')?.textContent?.slice(0, 40) ?? ''}`);
      return elementDateValues(i).some(hasDateShape) && /ngay|date|lich/.test(hint);
    });
    if (hinted.length) return hinted;
    // Giao diện mới không có nhãn: ô hiển thị đúng một ngày đầy đủ
    return cand.filter((i) => i.type === 'date' || elementDateValues(i).some(hasDateShape));
  }

  // Ô ngày KHÔNG phải <input>: Vexere ver2 hiện ngày trong khối bấm được (div / span / button) có biểu tượng lịch.
  // Chỉ xét phần phía trên bảng lịch để không nhặt nhầm ngày trong bảng chuyến.
  function dateDisplay() {
    const bang = queryOneDeep('table');
    const mep = bang ? bang.getBoundingClientRect().top : window.innerHeight * 0.7;
    const ung = [];
    for (const el of queryAllDeep('div, span, button, a, p, time, [role="button"], [role="combobox"], [aria-haspopup="dialog"], [data-datepicker], [class*="ant-picker"], [class*="flatpickr"], [class*="react-datepicker"], [class*="MuiInputBase"], [class*="date-picker"], [class*="datePicker"], [class*="date-editor"]')) {
      const meta = norm([el.id, typeof el.className === 'string' ? el.className : '', el.getAttribute('role'), el.getAttribute('aria-haspopup'), el.getAttribute('data-datepicker')].filter(Boolean).join(' '));
      const knownDateRoot = /date|ngay|calendar|datepicker|date-picker/.test(meta)
        || el.matches('[role="combobox"], [aria-haspopup="dialog"], [data-datepicker], [class*="ant-picker"], [class*="flatpickr"], [class*="react-datepicker"], [class*="MuiInputBase"], [class*="date-picker"], [class*="datePicker"], [class*="date-editor"]');
      if (!visible(el) || (el.children.length > 3 && !knownDateRoot)) continue;
      if (!dateTextCandidates(el).some(hasDateShape)) continue;
      if (el.getBoundingClientRect().top >= mep) continue;
      const bam = el.closest('button, a, [role="button"]') || el;
      if (!ung.includes(bam)) ung.push(bam);
    }
    // Khối nhỏ nhất (khối cha chứa cả trang cũng khớp chữ ngày nhưng diện tích rất lớn)
    const dt = (el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
    return ung.sort((a, b) => dt(a) - dt(b))[0] ?? null;
  }

  // Dự phòng khi trang không có ô ngày bấm được: đổi chính tham số ngày ĐANG CÓ trên địa chỉ
  // (Vexere ver2 giữ ngày trong ?d= / ?date= / ?ngay=…). Chỉ đổi tham số đã tồn tại và đang chứa một ngày,
  // không tự thêm tham số lạ — thêm bừa có thể làm trang chuyển sang màn khác.
  function urlVoiNgay(iso) {
    const u = new URL(location.href);
    const dat = (v) => toIso(v) !== null;
    let doi = false;
    for (const [k, v] of [...u.searchParams.entries()]) {
      if (!dat(v)) continue;
      u.searchParams.set(k, fmtLike(v.trim(), iso));
      doi = true;
    }
    if (!doi) {
      // Tham số ngày có thể nằm trong phần sau dấu # (trang một trang)
      const raw = u.hash.replace(/^#/, '');
      if (raw) {
        const h = new URLSearchParams(raw);
        for (const [k, v] of [...h.entries()]) {
          if (!dat(v)) continue;
          h.set(k, fmtLike(v.trim(), iso));
          doi = true;
        }
        if (doi) u.hash = '#' + h.toString();
      }
    }
    return doi && u.href !== location.href ? u.href : null;
  }

  // Mô tả ngắn những gì trang đang có, để lần sau báo lỗi là biết ngay cần bám vào đâu
  function moTaODA() {
    const or = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const ins = [...queryAllDeep('input')].filter(visible).slice(0, 6)
      .map((i) => `${i.type || 'text'}[${or(i.value, 12)}|${or(i.placeholder, 10)}]`);
    const chu = [...document.querySelectorAll('div, span, button, a')].filter((el) => visible(el) && el.children.length <= 2 && hasDateShape(el.textContent ?? ''))
      .slice(0, 4).map((el) => `${el.tagName.toLowerCase()}.${or(el.className, 16)}`);
    return `ô nhập: ${ins.join(' ') || 'không có'}; khối chữ ngày: ${chu.join(' ') || 'không có'}`;
  }

  // Ngày đang hiển thị trên trang (yyyy-mm-dd), hoặc null nếu không xác định được
  function resolvePageDate(inputValue, displayText, search, hash) {
    const q = new URLSearchParams(search);
    const h = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
    return resolveDateCandidates(
      ...(Array.isArray(inputValue) ? inputValue : [inputValue]),
      ...(Array.isArray(displayText) ? displayText : [displayText]),
      h.get('d'), h.get('date'), h.get('ngay'),
      q.get('d'), q.get('date'), q.get('ngay'),
    );
  }

  function pageDate() {
    const inp = dateInputs()[0];
    const shown = dateDisplay();
    return resolvePageDate(elementDateValues(inp), dateTextCandidates(shown), location.search, location.hash);
  }

  // Automatic reads must not interrupt the owner's manual Ctrl+A/C/V selection.
  function hasActiveTextSelection() {
    const selection = window.getSelection?.();
    return !!selection && !selection.isCollapsed && String(selection).trim().length > 0;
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

  // Đặt ngày hiển thị thành iso. Thứ tự: nút "Hôm nay" (chỉ với hôm nay) → gõ ngày vào ô → nếu ô không đổi (ô chỉ đọc) thì mở lịch và bấm đúng ô ngày.
  async function setToday(iso) {
    if (iso === todayIso()) {
      const btn = findExact(/^hom nay$/);
      if (btn) {
        btn.click();
        await waitReady(() => pageDate() === iso);
        if (pageDate() === iso) return true;
        // Nút Hôm nay không đưa về đúng ngày theo yêu cầu: chuyển sang chọn ngày tường minh.
      }
    }

    const inp = dateInputs()[0];
    if (inp && inp.type === 'date') {
      setNative(inp, iso);
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitReady(() => pageDate() === iso);
      if (pageDate() === iso) return true;
      // Một số giao diện dùng ô date chỉ hiển thị; thử mở lịch và chọn trực tiếp.
    }
    if (inp) {
      setNative(inp, fmtLike(inp.value, iso));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitReady(() => pageDate() === iso);
      if (pageDate() === iso) return true;
    }

    // Ô ngày có thể là khối chữ hoặc ô nhập chỉ đọc; ưu tiên đúng khối ngày đang hiển thị.
    const khoi = dateDisplay();
    return openCalendarAndPick(khoi ?? inp, iso);
  }

  // Mở lịch từ ô ngày (hoặc biểu tượng lịch cạnh ô) rồi bấm đúng ô ngày iso
  async function openCalendarAndPick(inp, iso) {
    if (!inp) return false;
    try { inp.focus(); } catch { /* khối div không nhận focus: bỏ qua */ }   // lịch jQuery UI mở khi ô nhận focus
    inp.click();
    await sleep(400);
    if (!calendarHeader()) {
      const bieuTuong = queryOneDeep('button, [role="button"], svg, i', inp.parentElement ?? inp)
        ?? queryOneDeep('button, [role="button"], svg, i', inp);
      if (bieuTuong) bieuTuong.click();
      await sleep(400);
    }
    const ok = await pickCalendarDay(iso);
    await sleep(300);
    if (!ok) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return ok;
  }

  // ---------- Lịch ô ngày (bảng Tháng … với T2…CN): bấm đúng ô ngày ----------
  // Tiêu đề tháng: "Tháng 12 2026", hoặc chữ như "Tháng Mười Hai 2026" (jQuery UI datepicker của Vexere ver2)
  const THANG_CHU = { 'mot': 1, 'hai': 2, 'ba': 3, 'tu': 4, 'nam': 5, 'sau': 6, 'bay': 7, 'tam': 8, 'chin': 9, 'muoi': 10, 'muoi mot': 11, 'muoi hai': 12 };
  function thangCuaTieuDe(text) {
    const t = norm(text).replace(/\s+/g, ' ').trim();
    let m = t.match(/^thang\s*(\d{1,2})\D{0,3}(\d{4})$/);
    if (m) return { m: Number(m[1]), y: Number(m[2]) };
    m = t.match(/^(?:thang\s+)?(muoi mot|muoi hai|mot|hai|ba|tu|nam|sau|bay|tam|chin|muoi)\s*(\d{4})$/);
    return m ? { m: THANG_CHU[m[1]], y: Number(m[2]) } : null;
  }
  // Khung lịch (datepicker): tiêu đề và lưới ngày nằm trong khung này
  // Khối cha gần nhất của tiêu đề có chứa bảng (lưới ngày); không có thì tìm trên cả trang
  function khungLich(el) {
    const tree = el?.getRootNode?.();
    if (tree?.querySelector?.('table')) return tree;
    for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.querySelector('table')) return p;
    }
    return tree?.host ? tree : document;
  }

  function calendarHeader() {
    for (const el of queryAllDeep('div, span, p, h2, h3, h4, th, caption')) {
      if (!visible(el) || el.children.length > 3) continue;
      const t = thangCuaTieuDe(el.textContent);
      if (t) return { el, m: t.m, y: t.y };
    }
    return null;
  }

  // Nút chuyển tháng trước / sau: cùng khối với tiêu đề (có chữ Prev/Next, lớp prev/next, hoặc mũi tên)
  function calendarArrows(el) {
    for (let p = el.parentElement, k = 0; p && k < 3; p = p.parentElement, k++) {
      const btns = [...p.querySelectorAll('button, [role="button"], a, span, i, div')]
        .filter((b) => visible(b) && b !== el && !b.contains(el) && !el.contains(b) && b.children.length <= 1);
      const nhan = (b) => norm(`${b.className} ${b.getAttribute('aria-label') ?? ''} ${b.getAttribute('title') ?? ''} ${b.textContent}`);
      const prev = btns.find((b) => /prev|truoc|previous|^[<‹❮]$/.test(nhan(b).trim()) || /prev|truoc/.test(nhan(b)));
      const next = btns.find((b) => /next|tiep/.test(nhan(b)) || /^[>›❯]$/.test(nhan(b).trim()));
      if (prev && next && prev !== next) return { prev, next };
      // Dự phòng: hai nút không chữ đứng hai bên tiêu đề
      const khongChu = btns.filter((b) => !b.textContent.trim() && b.querySelector('svg'));
      if (khongChu.length >= 2) return { prev: khongChu[0], next: khongChu[khongChu.length - 1] };
    }
    return null;
  }

  // Các ô ngày của lưới: mỗi ô là td (hoặc ô có số ở dòng đầu) trong cùng một bảng; đủ cả ngày 1 và 28, số ô là bội của 7.
  // Ô có nhiều phần tử (td > a + chữ âm lịch) được tính một lần, bấm vào thẻ a (nơi gắn sự kiện chọn ngày).
  function calendarCells(root = document) {
    const groups = new Map();
    const seen = new Set();
    for (const el of queryAllDeep('td, div, span, button, a, li', root)) {
      if (!visible(el) || el.children.length > 4) continue;
      const first = (el.innerText || el.textContent || '').split('\n')[0].trim();
      if (!/^\d{1,2}$/.test(first)) continue;
      const o = el.closest('td, [role="gridcell"]') || el;
      if (seen.has(o)) continue;
      seen.add(o);
      const key = o.closest('table') || o.parentElement;
      if (!key) continue;
      const bam = o.querySelector('a, button, [role="button"]') || (el.matches('a, button, [role="button"]') ? el : o);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ el: bam, day: Number(first) });
    }
    let best = null;
    for (const cells of groups.values()) {
      const days = cells.map((c) => c.day);
      // Lưới một tháng: các số ngày liên tục 1..n (n = 28–31). Không đếm ô trống đầu / cuối tháng nên
      // không dùng số ô chia hết cho 7 (tháng 12 có 31 số ô, không chia hết cho 7 nhưng vẫn là một lưới hợp lệ).
      const mx = Math.max(...days);
      const lien = mx >= 28 && mx <= 31 && days.length >= mx && Array.from({ length: mx }, (_, i) => i + 1).every((d) => days.includes(d));
      if (lien && (!best || cells.length > best.length)) best = cells;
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
    const cells = calendarCells(khungLich(h.el));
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
  const ALL_CHIP = /^tat ca(?: cac)?(?: tuyen(?: duong)?)?\b/;
  function allRoutesShown() {
    const bang = queryOneDeep('table');
    const mep = bang ? bang.getBoundingClientRect().top : Infinity;
    for (const el of queryAllDeep('div, span, button, [role="combobox"], [role="button"], label, li')) {
      if (!visible(el) || el.closest('table')) continue;
      if (el.getBoundingClientRect().top >= mep) continue;   // chỉ xét bộ lọc phía trên bảng
      const t = norm(el.textContent);
      if (t.length > 0 && t.length < 40 && (ALL_CHIP.test(t) || isAllLabel(t))) return true;
    }
    return false;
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
    ? isAllLabel(ctrl.el.selectedOptions[0]?.textContent ?? '')
    : isAllLabel(ctrl.el.textContent));

  // Chọn "Tất cả tuyến". Trả 'khong_co' nếu không có mục đó trong danh sách.
  async function setAllRoutes(ctrl) {
    if (ctrl.kind === 'select') {
      const opt = [...ctrl.el.options].find((o) => isAllLabel(o.textContent));
      if (!opt) return 'khong_co';
      setNative(ctrl.el, opt.value);
      return 'da_chon';
    }
    ctrl.el.click();
    await sleep(350);
    const opt = [...document.querySelectorAll('[role="option"], li, div, span, a, button')]
      .find((el) => visible(el) && el.querySelectorAll('*').length <= 2 && isAllLabel(el.textContent));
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
  async function prepareVexere(ngayDich, options = {}) {
    if (onLoginPage()) return problem('login', LOGIN_MSG);

    // Ngày cần đọc: ngày được yêu cầu (yyyy-mm-dd), mặc định là hôm nay
    const dich = /^\d{4}-\d{2}-\d{2}$/.test(String(ngayDich ?? '')) ? ngayDich : todayIso();
    // Both automatic and user-triggered queue reads must yield while the owner is copying text.
    if (hasActiveTextSelection()) return problem('manual_selection', 'Tạm dừng đọc lịch vì đang có vùng văn bản được chọn; giữ nguyên tab để Ctrl+A/C/V hoạt động.');
    const passive = options?.passive === true;
    if (passive) {
      if (pageDate() !== dich) return problem('passive_not_ready', 'Tự động bỏ qua: tab Vexere đang xem ngày khác; không tự đổi ngày trên tab.');
      const control = routeControl();
      if (!allRoutesShown() && !(control && isAll(control))) {
        return problem('passive_not_ready', 'Tự động bỏ qua: tab Vexere chưa ở chế độ Tất cả tuyến; không tự đổi bộ lọc trên tab.');
      }
      return null;
    }
    if (pageDate() !== dich) {
      if (hasActiveTextSelection()) return problem('manual_selection', 'Tạm dừng trước khi đổi ngày vì người dùng đang chọn văn bản.');
      if (!(await setToday(dich))) {
        // Không bấm được ô ngày: nhờ tiện ích mở lại trang với địa chỉ có ngày đích rồi đọc lại
        const urlMoi = urlVoiNgay(dich);
        if (urlMoi) return problem('date_url', urlMoi);
        return problem('date_failed', `Không đổi được ngày trên trang Vexere sang ${vnDate(dich)}. Mở đúng trang Điều hành xe rồi thử lại. Trang đang có — ${moTaODA()}.`);
      }
      await waitReady(() => pageDate() === dich);
      if (onLoginPage()) return problem('login', LOGIN_MSG);
      const sau = pageDate();
      if (sau !== dich) {
        const dang = sau ? vnDate(sau) : 'không xác định';
        return problem('date_failed', `Vexere vẫn hiện ngày ${dang}, chưa đổi sang ${vnDate(dich)}. Chọn ngày ${vnDate(dich)} trên trang rồi thử lại.`);
      }
    }

    if (allRoutesShown()) return null;   // đã là "Tất cả tuyến đường": không cần đổi bộ lọc
    const ctrl = routeControl();
    if (ctrl && !isAll(ctrl)) {
      if (hasActiveTextSelection()) return problem('manual_selection', 'Tạm dừng trước khi đổi bộ lọc vì người dùng đang chọn văn bản.');
      const kq = await setAllRoutes(ctrl);
      if (kq === 'khong_co') {
        return problem('route_failed', 'Không tìm thấy mục "Tất cả tuyến" trong bộ lọc tuyến của Vexere. Chọn "Tất cả" rồi thử lại.');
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
    // Ưu tiên bóc DOM theo cấu trúc: giữ tab giữa các ô bảng và chỉ lấy nội dung đang hiện.
    // innerText không bảo đảm giữ ranh giới cột giống nhau giữa các kiểu bảng/trình duyệt.
    const parts = [];
    walk(document.body || document.documentElement, parts);
    let raw = parts.join('');
    // Dự phòng cho trang chỉ render nội dung qua cơ chế mà walker không đọc được.
    if (!raw.trim()) raw = String(document.body?.innerText ?? '');
    const lines = raw.split('\n').map((l) => l.split('\t').map((x) => x.replace(/\s+/g, ' ').trim()).join('\t').trim());
    const text = lines.filter((l, i) => l || (i > 0 && lines[i - 1])).join('\n').trim();
    return { text: text.slice(0, 200000), rawLength: text.length, truncated: text.length > 200000, tables, title: document.title, url: location.href };
  }

  const paginationDisabled = (el) => {
    const parent = el?.closest('li');
    return !el || el.disabled || el.getAttribute('aria-disabled') === 'true'
      || /disabled|is-disabled/i.test(String(el.className ?? ''))
      || parent?.getAttribute('aria-disabled') === 'true'
      || /disabled|is-disabled/i.test(String(parent?.className ?? ''));
  };

  function paginationState() {
    const bodyText = String(document.body?.innerText ?? '');
    const indicator = norm(bodyText).match(/\btrang\s+(\d+)\s*\/\s*(\d+)\b/);
    const current = indicator ? Number(indicator[1]) : null;
    const total = indicator ? Number(indicator[2]) : null;
    const roots = [...document.querySelectorAll('[class*="pagination" i], [aria-label*="pagination" i]')].filter(visible);
    const controls = [...document.querySelectorAll('button, a, [role="button"], li')].filter(visible);
    const loadMore = controls.find((el) => /^(xem them|tai them|xem them chuyen|tai them chuyen|load more|show more)$/.test(norm(el.textContent)));
    let next = null;
    for (const el of controls) {
      const parent = el.closest('li, nav, [class*="pagination" i], [aria-label*="pagination" i]');
      const meta = norm([
        el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-testid'),
        el.className, parent?.className,
      ].filter(Boolean).join(' '));
      const label = norm(el.textContent);
      const explicit = /next|next page|pagination next|trang sau|tiep theo|trang ke/.test(meta)
        || /^(next|tiep theo|trang sau)$/.test(label);
      const arrow = roots.some((root) => root.contains(el)) && /^(>|›|»|→)$/.test(label);
      if (explicit || arrow) {
        next = el.tagName === 'LI' ? (el.querySelector('button, a, [role="button"]') || el) : el;
        break;
      }
    }
    return {
      current, total, next: next && !paginationDisabled(next) ? next : null,
      hasNextControl: !!next, hasLoadMoreControl: !!loadMore,
      loadMore: loadMore && !paginationDisabled(loadMore) ? loadMore : null,
      detected: !!indicator || roots.length > 0 || !!next || !!loadMore,
    };
  }

  // Chỉ coi là đã tải trang mới khi phần lịch (không tính bộ phân trang) thực sự đổi
  // và DOM đã ổn định, không còn spinner. Chỉ đổi số trang không đủ chứng minh dữ liệu đã tải.
  function pageContentSignature() {
    const clone = document.body?.cloneNode(true);
    if (!clone) return '';
    clone.querySelectorAll('[class*="pagination" i], [aria-label*="pagination" i]').forEach((el) => el.remove());
    return String(clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  async function waitForPageChange(beforeText, beforePage, loadMore, beforeContent, deadlineAt) {
    const end = Math.min(Date.now() + 12000, deadlineAt);
    const initialContent = beforeContent ?? pageContentSignature();
    while (Date.now() < end) {
      await sleep(200);
      const now = readPage();
      const state = paginationState();
      const pageChanged = state.current !== null && beforePage !== null && state.current !== beforePage;
      const contentChanged = loadMore ? now.text.length > beforeText.length : now.text !== beforeText;
      if (pageChanged || contentChanged) {
        const remaining = Math.max(0, Math.min(8000, end - Date.now()));
        const stable = await settle(remaining);
        if (!stable) return false;
        const settledContent = pageContentSignature();


        // Tránh nhận nhầm thay đổi chữ ở indicator/spinner là dữ liệu chuyến đã tải xong.
        if (settledContent !== initialContent) return true;
      }
    }
    return false;
  }

  // Đọc hết các trang/phần "xem thêm" của cùng một ngày. Nếu không chứng minh được
  // đã tới trang cuối, trả lỗi và tuyệt đối không đưa snapshot thiếu sang bước đồng bộ.
  async function readAllPages(options = {}) {
    const deadlineAt = Date.now() + READ_PAGINATION_BUDGET_MS;
    const expectedDate = pageDate();
    const routeVerified = () => {
      if (allRoutesShown()) return true;
      const control = routeControl();
      return !!control && isAll(control);
    };
    if (!expectedDate) return problem('date_failed', 'Không xác minh được ngày đang hiển thị trên VeXeRe; không đọc/đồng bộ lịch.');
    if (!routeVerified()) return problem('route_failed', 'Chưa xác minh được bộ lọc Tất cả tuyến trên VeXeRe; không đọc/đồng bộ lịch.');

    let snapshot = readPage();
    if (snapshot.truncated) return problem('incomplete', 'Lịch VeXeRe vượt giới hạn đọc an toàn 200.000 ký tự; không đồng bộ bản đọc bị cắt.');
    const chunks = [snapshot.text];
    let tables = snapshot.tables;
    let pagesRead = 1;
    let paginationDetected = false;
    const signatures = new Set();

    for (let step = 0; step < 50; step++) {
      if (Date.now() >= deadlineAt) return problem('incomplete', 'Đọc lịch VeXeRe vượt quá 75 giây; đã dừng an toàn, không đồng bộ snapshot chưa đầy đủ.');
      const state = paginationState();
      paginationDetected = paginationDetected || state.detected;
      if (hasActiveTextSelection()) return problem('manual_selection', 'Tạm dừng đọc lịch vì người dùng đang chọn văn bản; không thay đổi trang Vexere.');
      if (options?.passive === true) {
        if (state.loadMore || state.next || (state.current !== null && state.total !== null && state.current < state.total)) {
          return problem('passive_not_ready', 'Tự động bỏ qua lịch nhiều trang; không bấm Xem thêm hoặc chuyển trang trên tab đang mở.');
        }
      }
      if (pagesRead >= 50 && (state.loadMore || state.next || (state.current !== null && state.total !== null && state.current < state.total))) {
        return problem('incomplete', 'Lịch VeXeRe vượt quá giới hạn 50 trang; không đồng bộ snapshot chưa đầy đủ.');
      }
      const marker = state.current !== null ? String(state.current) + '/' + String(state.total) : '';
      const signature = marker + '|' + snapshot.text;
      if (signatures.has(signature)) return problem('incomplete', 'VeXeRe lặp lại trang lịch; đã dừng để tránh đọc trùng hoặc thiếu chuyến.');
      signatures.add(signature);

      if (state.loadMore) {
        const beforeText = snapshot.text;
        const beforeContent = pageContentSignature();
        state.loadMore.click();
        if (!(await waitForPageChange(beforeText, state.current, true, beforeContent, deadlineAt))) {
          // Nút biến mất không chứng minh dữ liệu đã tải đủ. Nếu không thấy nội dung
          // lịch thay đổi và DOM ổn định, phải fail-closed thay vì chấp nhận snapshot cũ.
          return problem('incomplete', 'Đã bấm Xem thêm nhưng không xác minh được dữ liệu mới đã tải; không đồng bộ snapshot có thể thiếu.');
        }
        snapshot = readPage();
        if (snapshot.truncated) return problem('incomplete', 'Lịch VeXeRe vượt giới hạn đọc an toàn 200.000 ký tự; không đồng bộ bản đọc bị cắt.');
        chunks[0] = snapshot.text;
        tables = snapshot.tables;
        pagesRead++;
      } else if (state.current !== null && state.total !== null && state.current < state.total) {
        if (!state.next) return problem('incomplete', 'VeXeRe đang ở trang ' + state.current + '/' + state.total + ' nhưng không tìm thấy nút sang trang tiếp theo; lịch chưa đầy đủ.');
        const beforeText = snapshot.text;
        const beforePage = state.current;
        const beforeContent = pageContentSignature();
        state.next.click();
        if (!(await waitForPageChange(beforeText, beforePage, false, beforeContent, deadlineAt))) return problem('incomplete', 'Không tải được trang VeXeRe tiếp theo sau trang ' + beforePage + '; không đồng bộ.');
        const afterState = paginationState();
        if (afterState.current !== null && afterState.current <= beforePage) return problem('incomplete', 'VeXeRe không chuyển sang trang kế tiếp; không đồng bộ.');
        snapshot = readPage();
        if (snapshot.truncated) return problem('incomplete', 'Lịch VeXeRe vượt giới hạn đọc an toàn 200.000 ký tự; không đồng bộ bản đọc bị cắt.');
        chunks.push(snapshot.text);
        tables += snapshot.tables;
        pagesRead++;
        if (afterState.current !== null && afterState.total !== null && afterState.current > afterState.total) return problem('incomplete', 'Bộ phân trang VeXeRe trả về số trang không hợp lệ.');
      } else if (state.current !== null && state.total !== null && state.current >= state.total) {
        if (state.next) return problem('incomplete', 'Nút trang tiếp VeXeRe vẫn bật dù đã tới trang cuối; trạng thái phân trang không nhất quán.');
        break;
      } else if (state.next) {
        const beforeText = snapshot.text;
        const beforePage = state.current;
        const beforeContent = pageContentSignature();
        state.next.click();
        if (!(await waitForPageChange(beforeText, beforePage, false, beforeContent, deadlineAt))) return problem('incomplete', 'Nút trang tiếp theo VeXeRe vẫn bật nhưng nội dung không đổi; không đồng bộ.');
        snapshot = readPage();
        if (snapshot.truncated) return problem('incomplete', 'Lịch VeXeRe vượt giới hạn đọc an toàn 200.000 ký tự; không đồng bộ bản đọc bị cắt.');
        chunks.push(snapshot.text);
        tables += snapshot.tables;
        pagesRead++;
      } else if (state.detected && state.current === null && !state.next && !state.loadMore && !state.hasNextControl && !state.hasLoadMoreControl) {
        return problem('incomplete', 'Phát hiện vùng phân trang VeXeRe nhưng không xác định được trạng thái trang cuối; không đồng bộ lịch chưa xác minh.');
      } else {
        break;
      }

      if (pageDate() !== expectedDate) return problem('date_failed', 'Ngày VeXeRe thay đổi trong lúc đọc phân trang; đã dừng và không đồng bộ.');
      if (!routeVerified()) return problem('route_failed', 'Bộ lọc tuyến VeXeRe thay đổi trong lúc đọc; đã dừng và không đồng bộ.');
    }

    const text = chunks.join('\n');
    if (text.length > 200000) return problem('incomplete', 'Tổng lịch VeXeRe vượt giới hạn đọc an toàn 200.000 ký tự; không đồng bộ bản đọc bị cắt.');
    if (options?.passive === true && hasActiveTextSelection()) {
      return problem('manual_selection', 'Tự động tạm dừng vì người dùng đang chọn văn bản; không đồng bộ snapshot.');
    }
    const finalState = paginationState();
    if (finalState.current !== null && finalState.total !== null && finalState.current < finalState.total) {
      return problem('incomplete', 'Mới đọc đến trang ' + finalState.current + '/' + finalState.total + '; lịch VeXeRe chưa đầy đủ.');
    }
    return {
      text, tables, title: document.title, url: location.href, complete: true,
      pageDate: expectedDate, allRoutesVerified: routeVerified(),
      paginationDetected, pageCount: pagesRead, truncated: false,
    };
  }

  window.__tmsTabRead = async (ngay, options = {}) => {
    if (onVexere()) {
      const loi = await prepareVexere(ngay, options);
      if (loi) return loi;
      return readAllPages(options);
    }
    return readPage();
  };
})();
