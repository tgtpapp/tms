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
  const ALL = /^tat ca( tuyen( duong)?)?$/;
  // VeXeRe ver2 render thẻ lọc kèm nút x/×; nhận diện đúng nhãn "Tất cả tuyến đường"
  // kể cả khi nút đóng là chữ x ASCII hoặc nhãn nằm trong chip có nhiều phần tử con.
  const isAllLabel = (s) => ALL.test(norm(s)
    .replace(/\s*[x×✕✖]\s*$/i, '')
    .replace(/\s*\(\s*\d+\s*\)\s*$/, '')
    .replace(/\s+/g, ' ').trim());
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

  // Chữ là đúng một ngày đầy đủ: "09/12/2026", "9-12-2026", "2026-12-09"
  const NGAY_CHU = /^\s*(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2})\s*$/;

  // Ô ngày: input kiểu date, hoặc ô văn bản có ngày và nhãn / tên liên quan đến "ngày"
  function dateInputs() {
    // Ô chỉ đọc (readonly) vẫn tính: Vexere hiển thị ngày trong ô chỉ đọc có biểu tượng lịch
    const cand = [...document.querySelectorAll('input')].filter((i) => visible(i) && !i.disabled && i.type !== 'password');
    const hinted = cand.filter((i) => {
      if (i.type === 'date') return true;
      const hint = norm(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''} ${i.closest('label, div')?.textContent?.slice(0, 40) ?? ''}`);
      return NGAY_CHU.test(i.value ?? '') && /ngay|date|lich/.test(hint);
    });
    if (hinted.length) return hinted;
    // Giao diện mới không có nhãn: ô hiển thị đúng một ngày đầy đủ
    return cand.filter((i) => i.type === 'date' || NGAY_CHU.test(i.value ?? ''));
  }

  // Ô ngày KHÔNG phải <input>: Vexere ver2 hiện ngày trong khối bấm được (div / span / button) có biểu tượng lịch.
  // Chỉ xét phần phía trên bảng lịch để không nhặt nhầm ngày trong bảng chuyến.
  function dateDisplay() {
    const bang = document.querySelector('table');
    const mep = bang ? bang.getBoundingClientRect().top : window.innerHeight * 0.7;
    const ung = [];
    for (const el of document.querySelectorAll('div, span, button, a, p, [role="button"]')) {
      if (!visible(el) || el.children.length > 3) continue;
      if (!NGAY_CHU.test(el.textContent ?? '')) continue;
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
    const dat = (v) => /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '').trim());
    let doi = false;
    for (const [k, v] of [...u.searchParams.entries()]) {
      if (!dat(v)) continue;
      u.searchParams.set(k, /^\d{4}-/.test(v.trim()) ? iso : fmtLike(v.trim(), iso));
      doi = true;
    }
    if (!doi) {
      // Tham số ngày có thể nằm trong phần sau dấu # (trang một trang)
      const raw = u.hash.replace(/^#/, '');
      if (raw) {
        const h = new URLSearchParams(raw);
        for (const [k, v] of [...h.entries()]) {
          if (!dat(v)) continue;
          h.set(k, /^\d{4}-/.test(v.trim()) ? iso : fmtLike(v.trim(), iso));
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
    const ins = [...document.querySelectorAll('input')].filter(visible).slice(0, 6)
      .map((i) => `${i.type || 'text'}[${or(i.value, 12)}|${or(i.placeholder, 10)}]`);
    const chu = [...document.querySelectorAll('div, span, button, a')].filter((el) => visible(el) && el.children.length <= 2 && NGAY_CHU.test(el.textContent ?? ''))
      .slice(0, 4).map((el) => `${el.tagName.toLowerCase()}.${or(el.className, 16)}`);
    return `ô nhập: ${ins.join(' ') || 'không có'}; khối chữ ngày: ${chu.join(' ') || 'không có'}`;
  }

  // Ngày đang hiển thị trên trang (yyyy-mm-dd), hoặc null nếu không xác định được
  function pageDate() {
    const inp = dateInputs()[0];
    if (inp) return toIso(inp.value);
    const shown = dateDisplay();
    if (shown) {
      const displayed = toIso(shown.textContent);
      if (displayed) return displayed;
    }
    const q = new URLSearchParams(location.search);
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    return toIso(h.get('d') ?? h.get('date') ?? h.get('ngay') ?? q.get('d') ?? q.get('date') ?? q.get('ngay') ?? '');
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

  // Đặt ngày hiển thị thành iso. Mọi thao tác đều phải xác minh ngày thực tế sau khi trang cập nhật.
  // Nút "Hôm nay" có thể theo múi giờ của VeXeRe khác giờ Việt Nam; nếu nó đưa sang ngày khác,
  // tiếp tục chọn ngày đích bằng ô/lịch thay vì báo thành công sớm.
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
      const bieuTuong = inp.parentElement?.querySelector('button, [role="button"], svg, i')
        ?? inp.querySelector('button, [role="button"], svg, i');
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
    for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.querySelector('table')) return p;
    }
    return document;
  }

  function calendarHeader() {
    for (const el of document.querySelectorAll('div, span, p, h2, h3, h4, th, caption')) {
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
    for (const el of root.querySelectorAll('td, div, span, button, a, li')) {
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
  function routeControl() {
    for (const sel of document.querySelectorAll('select')) {
      if (visible(sel) && [...sel.options].some((o) => ROUTE.test(o.textContent) || isAllLabel(o.textContent))) return { kind: 'select', el: sel };
    }
    for (const el of document.querySelectorAll('div, span, button, [role="combobox"], [role="button"]')) {
      if (!visible(el) || el.closest('table')) continue;
      const t = el.textContent.trim();
      // Chip "Tất cả tuyến đường" có thể chứa icon/nút đóng; không giới hạn số node con
      // cho nhãn tất cả. Tên tuyến riêng vẫn phải là phần tử ngắn, gọn để tránh bắt nhầm cả trang.
      if (isAllLabel(t) || (t.length < 60 && ROUTE.test(norm(t)) && el.querySelectorAll('*').length <= 3)) {
        return { kind: 'custom', el };
      }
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
      .find((el) => visible(el) && el.querySelectorAll('*').length <= 4 && isAllLabel(el.textContent));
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
  async function prepareVexere(ngayDich) {
    if (onLoginPage()) return problem('login', LOGIN_MSG);

    // Ngày cần đọc: ngày được yêu cầu (yyyy-mm-dd), mặc định là hôm nay
    const dich = /^\d{4}-\d{2}-\d{2}$/.test(String(ngayDich ?? '')) ? ngayDich : todayIso();
    if (pageDate() !== dich) {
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

    // Chỉ chấp nhận bộ lọc có trạng thái hiện tại được xác minh; không suy luận từ một option "Tất cả" đang mở.
    const ctrl = routeControl();
    if (!ctrl) {
      return problem('route_unverified', 'Không tìm thấy bộ lọc tuyến để xác minh trạng thái tất cả tuyến. Đã dừng, không đọc hoặc đồng bộ lịch.');
    }
    if (!isAll(ctrl)) {
      const kq = await setAllRoutes(ctrl);
      if (kq === 'khong_co') {
        return problem('route_failed', 'Không tìm thấy lựa chọn "Tất cả" trong bộ lọc tuyến của Vexere. Chọn "Tất cả" rồi thử lại.');
      }
      await waitReady(() => { const c = routeNow(ctrl); return !!c && isAll(c); });
      if (onLoginPage()) return problem('login', LOGIN_MSG);
    }
    const sau = routeNow(ctrl);
    if (!sau || !isAll(sau)) {
      return problem('route_failed', 'Không xác minh được bộ lọc tuyến đã chuyển sang tất cả tuyến. Đã dừng đồng bộ.');
    }
    if (pageDate() !== dich) {
      return problem('date_failed', `Không xác minh được ngày ${vnDate(dich)} sau khi chuẩn bị bộ lọc. Đã dừng đồng bộ.`);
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
    const routeFilterVerified = (() => { const ctrl = routeControl(); return !!ctrl && isAll(ctrl); })();
    const paginationDetected = [...document.querySelectorAll('button, a, [role="button"], li')]
      .filter(visible)
      .some((el) => /^(xem them|tai them|next|tiep theo|trang \d+\s*\/\s*\d+)$/i.test(norm(el.textContent)));
    return {
      text: text.slice(0, 200000), truncated: text.length > 200000,
      tables, title: document.title, url: location.href,
      pageDate: pageDate(), allRoutesVerified: routeFilterVerified, paginationDetected,
    };
  }

  window.__tmsTabRead = async (ngay) => {
    if (onVexere()) {
      const loi = await prepareVexere(ngay);
      if (loi) return loi;
    }
    return readPage();
  };
})();
