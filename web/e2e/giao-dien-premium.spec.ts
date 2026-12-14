// Kiểm thử bố cục & hệ màu giao diện Premium (#311) — CHẠY LẠI ĐƯỢC, KHÔNG PHỤ THUỘC DỮ LIỆU THẬT.
//
// Nguyên tắc: mọi kiểm tra ở đây đo CSS/DOM thuần tuý, không cần đăng nhập, không cần Supabase,
// không cần dữ liệu nghiệp vụ. Nhờ vậy bất kỳ ai cũng chạy lại được để nghiệm thu độc lập.
//
// Chạy:
//   cd web && npx playwright test e2e/giao-dien-premium.spec.ts
// hoặc chỉ một nhóm:
//   npx playwright test e2e/giao-dien-premium.spec.ts -g "Nhóm A"
//
// Ảnh minh chứng được ghi vào web/test-results/premium-ui/ (bật bằng PREMIUM_SHOTS=1).
import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.PREMIUM_SHOTS === '1';
const SHOT_DIR = 'test-results/premium-ui';

// Breakpoint CÓ SẴN của sản phẩm (web/src/styles.css), không phải do bản sửa Premium đặt ra:
//   <= 719px : .sidebar { display:none }  -> app dùng thanh tab đáy (.mtab-bar) thay menu trái
//     720..899px : menu trái nằm ngang (thanh mục cuộn), .side-pin bị ẩn
//   >= 900px : menu trái dọc, đầy đủ nút Ghim
const HAS_SIDEBAR = (w: number) => w > 719;
const HAS_PIN = (w: number) => w >= 900;

/** Bật/tắt lớp Premium + chế độ sáng/tối giống hệt cách app làm, trước khi trang chạy. */
async function setup(page: Page, opts: { premium: boolean; dark?: boolean; pinned?: boolean }) {
  await page.addInitScript((o) => {
    // classic-default-rollout-v1=1: cho phép chuyển sang Premium trên thiết bị này
    localStorage.setItem('tms.classic-default-rollout-v1', '1');
    localStorage.setItem('tms.experience-mode', o.premium ? 'premium' : 'classic');
    localStorage.setItem('menu.ghim', o.pinned === false ? '0' : '1');
    // Giao diện của tôi: màu chủ đạo Lục bảo (#059669) + chế độ sáng/tối
    localStorage.setItem('tms-giao-dien-2', JSON.stringify({
      mode: o.dark ? 'dark' : 'light', preset: 'saas', acc: 'emerald', custom: '#059669',
      font: 'bvp', size: 100, rad: 'md', den: 'std', menu: o.pinned === false ? 'auto' : 'pin',
    }));
  }, opts);
}

/** Gắn một khung ứng dụng tối giản mang đúng các lớp CSS app dùng.
 *  Nút Ghim mô phỏng CHÍNH XÁC logic của TenantShell.tsx: đổi class .unpinned trên .shell,
 *  đổi aria-pressed và lưu localStorage 'menu.ghim'. Nhờ vậy test đo đúng phản ứng CSS
 *  của sản phẩm mà không cần đăng nhập / không cần Supabase. */
async function mountShell(page: Page, opts: { unpinned?: boolean } = {}) {
  await page.evaluate((o) => {
    const pinned = !o.unpinned;
    document.body.innerHTML = `
      <div class="shell${pinned ? '' : ' unpinned'}" id="test-shell">
        <aside class="sidebar">
          <div class="side-brand">
            <div class="topbar-logo">XT</div>
            <div><b>Nhà xe Thịnh Phát</b><span class="me-line"><small>Chủ nhà xe</small></span></div>
            <button type="button" id="test-pin" class="${pinned ? 'side-pin on' : 'side-pin'}"
                    aria-pressed="${pinned}" aria-label="Ghim menu">
              <svg width="16" height="16" viewBox="0 0 24 24"><path d="M9 4h6l-1 6 4 4H6l4-4z"/></svg>
            </button>
          </div>
          <nav class="side-nav">
            <div class="side-group">
              <div class="side-group-title">Bán vé &amp; điều hành</div>
              <button class="side-link on" aria-current="page"><i class="fi fi-rr-ticket"></i><span>Bán vé</span></button>
              <button class="side-link"><i class="fi fi-rr-document"></i><span>Hợp đồng</span></button>
              <button class="side-link"><i class="fi fi-rr-marker"></i><span>Vị trí xe</span></button>
            </div>
            <div class="side-group">
              <div class="side-group-title">Danh mục</div>
              <button class="side-link"><i class="fi fi-rr-users"></i><span>Lái xe &amp; nhân viên</span></button>
              <button class="side-link"><i class="fi fi-rr-shop"></i><span>Chi nhánh &amp; phòng vé</span></button>
            </div>
          </nav>
        </aside>
        <div class="main">
          <main class="content">
            <section class="card form">
              <div class="item-head"><h2>Giao diện của tôi</h2></div>
              <div class="ux-sec"><h4>Cỡ chữ</h4>
                <div class="seg" role="radiogroup">
                  <button class="on" role="radio" aria-checked="true">Vừa</button>
                  <button role="radio" aria-checked="false">Lớn</button>
                </div>
              </div>
              <div class="ux-sec"><h4>Bo góc</h4>
                <div class="seg" role="radiogroup">
                  <button class="on" role="radio" aria-checked="true">Trung bình</button>
                  <button role="radio" aria-checked="false">Tròn</button>
                </div>
              </div>
            </section>
          </main>
        </div>
        ${window.innerWidth <= 719 ? '<nav class="mtab-bar"><button class="on">Bán vé</button><button>Điều hành</button><button>Menu</button><button>Tôi</button></nav>' : ''}
      </div>`;

    // Mô phỏng onClick của nút Ghim trong TenantShell.tsx
    const shell = document.getElementById('test-shell')!;
    const pin = document.getElementById('test-pin')!;
    pin.addEventListener('click', () => {
      const next = !shell.classList.contains('unpinned') ? false : true;  // đang ghim -> bỏ ghim
      const willPin = shell.classList.contains('unpinned');
      shell.classList.toggle('unpinned', !willPin);
      pin.classList.toggle('on', willPin);
      pin.setAttribute('aria-pressed', String(willPin));
      localStorage.setItem('menu.ghim', willPin ? '1' : '0');
      void next;
    });
  }, opts);
}

/** Độ tương phản WCAG giữa hai màu nền/chữ đang áp. */
async function contrastOf(page: Page, childSel: string, bgSel: string) {
  return page.evaluate(({ childSel, bgSel }) => {
    const rgb = (s: string) => {
      const m = s.match(/[\d.]+/g)!.map(Number);
      return s.startsWith('color(') ? [m[0] * 255, m[1] * 255, m[2] * 255] : [m[0], m[1], m[2]];
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const child = document.querySelector(childSel);
    const bg = document.querySelector(bgSel);
    if (!child || !bg) return null;
    const l1 = lum(rgb(getComputedStyle(child).color));
    const l2 = lum(rgb(getComputedStyle(bg).backgroundColor));
    return +(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
  }, { childSel, bgSel });
}

const geo = (page: Page) => page.evaluate(() => {
  const q = (s: string) => document.querySelector(s)?.getBoundingClientRect() ?? null;
  const sb = q('.sidebar'), mn = q('.main'), pin = q('.side-pin');
  return {
    sbW: sb ? Math.round(sb.width) : -1,
    mnL: mn ? Math.round(mn.left) : -1,
    mnW: mn ? Math.round(mn.width) : -1,
    overlap: sb && mn ? Math.round(Math.min(sb.right, mn.right) - Math.max(sb.left, mn.left)) : -1,
    pinW: pin ? Math.round(pin.width) : -1,
    pinH: pin ? Math.round(pin.height) : -1,
    pinInside: sb && pin ? pin.left >= sb.left - 1 && pin.right <= sb.right + 1 : false,
    unpinned: document.querySelector('.shell')?.classList.contains('unpinned') ?? false,
  };
});

for (const vp of [
  { name: 'điện thoại 390', width: 390, height: 844 },
  { name: 'tablet 820', width: 820, height: 1180 },
  { name: 'máy tính 1366', width: 1366, height: 900 },
]) {
  test.describe(`Premium @ ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('Nhóm A — Sidebar: ghim / bỏ ghim / thu gọn / hover / ghim lại / không đè nội dung', async ({ page }) => {
      await setup(page, { premium: true, pinned: false });
      await page.goto('/');

      if (!HAS_SIDEBAR(vp.width)) {
        // --- Điện thoại (<=719px): sản phẩm ẩn sidebar và dùng THANH TAB ĐÁY (.mtab-bar).
        //     Điều cần bảo đảm: thanh tab hiện, các nút bấm được, không tràn ngang.
        await mountShell(page, { unpinned: true });
        await page.waitForTimeout(250);
        const r = await page.evaluate(() => {
          const bar = document.querySelector('.mtab-bar');
          const cs = bar ? getComputedStyle(bar) : null;
          const btns = bar ? [...bar.querySelectorAll('button')] : [];
          return {
            sidebarHidden: getComputedStyle(document.querySelector('.sidebar')!).display === 'none',
            barShown: !!bar && cs!.display !== 'none' && cs!.position === 'fixed',
            buttons: btns.length,
            allClickable: btns.every((b) => {
              const q = b.getBoundingClientRect();
              return q.width > 8 && q.height > 8;
            }),
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        expect(r.sidebarHidden, 'điện thoại: sidebar phải ẩn (thanh tab đáy thay thế)').toBe(true);
        expect(r.barShown, 'điện thoại: phải có thanh tab đáy cố định').toBe(true);
        expect(r.buttons, 'thanh tab đáy phải có nút').toBeGreaterThan(0);
        expect(r.allClickable, 'các nút thanh tab phải bấm được').toBe(true);
        expect(r.overflow, 'không tràn ngang').toBeLessThanOrEqual(0);
        return;
      }

      if (!HAS_PIN(vp.width)) {
        // --- Tablet (720–899px): menu trái nằm NGANG, nút Ghim ẩn theo CSS gốc.
        //     nút Ghim ẩn theo đúng CSS gốc @media(max-width:899px).
        //     Điều cần bảo đảm: không đè nội dung, không tràn ngang, mục bấm được.
        await mountShell(page, { unpinned: true });
        await page.waitForTimeout(250);
        const m = await page.evaluate(() => {
          const nav = document.querySelector('.side-nav')!;
          const cs = getComputedStyle(nav);
          const links = [...document.querySelectorAll('.side-link')];
          return {
            flex: cs.display,
            overflowX: cs.overflowX,
            pagesOverflow: document.documentElement.scrollWidth - window.innerWidth,
            clickable: links.every((l) => {
              const r = l.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            }),
          };
        });
        expect(m.flex, 'menu màn hẹp phải là thanh ngang').toBe('flex');
        expect(m.overflowX, 'menu màn hẹp phải cuộn được').toBe('auto');
        expect(m.pagesOverflow, 'không tràn ngang toàn trang').toBeLessThanOrEqual(0);
        expect(m.clickable, 'các mục menu phải có vùng bấm').toBe(true);
        return;
      }

      await mountShell(page, { unpinned: true });
      await page.waitForTimeout(250);

      // --- Bỏ ghim: sidebar thu gọn, KHÔNG đè nội dung ---
      const collapsed = await geo(page);
      expect(collapsed.unpinned, 'phải ở trạng thái bỏ ghim').toBe(true);
      expect(collapsed.overlap, 'sidebar không được đè lên nội dung').toBeLessThanOrEqual(0);
      expect(collapsed.mnL, 'nội dung phải bắt đầu ngay sau sidebar').toBe(collapsed.sbW);
      // Nút Ghim phải còn bấm được khi thu gọn (lỗi cũ: bị display:none ở desktop)
      await expect(page.locator('.side-pin')).toBeVisible();
      if (SHOTS) await page.screenshot({ path: `${SHOT_DIR}/${vp.width}-collapse.png` });

      // --- Hover để mở tạm: nút Ghim vẫn với tới được ---
      await page.locator('.sidebar').hover();
      await page.waitForTimeout(250);
      await expect(page.locator('.side-pin')).toBeVisible();

      // --- Bấm Ghim khi đang thu gọn -> khóa mở ---
      await page.locator('.side-pin').click();
      await page.waitForTimeout(300);
      const pinned = await geo(page);
      expect(pinned.unpinned, 'sau khi ghim phải hết unpinned').toBe(false);
      expect(pinned.overlap, 'ghim xong vẫn không đè nội dung').toBeLessThanOrEqual(0);
      expect(pinned.pinInside, 'nút Ghim phải nằm trong sidebar').toBe(true);
      expect(pinned.pinW, 'vùng bấm Ghim >= 32px').toBeGreaterThanOrEqual(32);
      expect(pinned.pinH, 'vùng bấm Ghim >= 32px').toBeGreaterThanOrEqual(32);
      expect(pinned.sbW).toBeGreaterThan(collapsed.sbW);
      expect(await page.locator('.side-pin').getAttribute('aria-pressed')).toBe('true');
      if (SHOTS) await page.screenshot({ path: `${SHOT_DIR}/${vp.width}-pinned.png` });

      // --- Bấm lần nữa: bỏ ghim, tự thu gọn khi rời chuột ---
      await page.locator('.side-pin').click();
      await page.mouse.move(vp.width - 10, Math.round(vp.height / 2));
      await page.waitForTimeout(400);
      const again = await geo(page);
      expect(again.unpinned, 'bỏ ghim phải thu gọn lại').toBe(true);
      expect(again.overlap).toBeLessThanOrEqual(0);

      // --- Bấm lại được khi đang thu gọn ---
      await page.locator('.side-pin').click();
      await page.waitForTimeout(300);
      expect((await geo(page)).unpinned).toBe(false);
    });

    test('Nhóm B — Giao diện: sáng/tối, màu nền, menu đang chọn, tương phản, không tràn ngang', async ({ page }) => {
      for (const dark of [false, true]) {
        await setup(page, { premium: true, dark });
        await page.goto('/');
        await mountShell(page);
        await page.waitForTimeout(300);

        const c = await page.evaluate(() => {
          const g = (s: string, p: string) => {
            const e = document.querySelector(s);
            return e ? getComputedStyle(e)[p as never] : null;
          };
          return {
            mode: document.documentElement.dataset.mode,
            sidebar: g('.sidebar', 'backgroundColor'),
            main: g('.main', 'backgroundColor'),
            card: g('.card', 'backgroundColor'),
            cardRadius: g('.card', 'borderTopLeftRadius'),
            onBg: g('.side-link.on', 'backgroundColor'),
            onFg: g('.side-link.on', 'color'),
            segBg: g('.seg', 'backgroundColor'),
          };
        });

        expect(c.mode).toBe(dark ? 'dark' : 'light');
        expect(c.cardRadius).toBe('12px');
        // Màn rộng: sidebar và nội dung phải là hai bề mặt khác nhau (không đen/trắng chỏi nhau).
        // Màn hẹp: sidebar là thanh ngang, nền trong suốt theo thiết kế gốc của sản phẩm.
        if (HAS_PIN(vp.width) && !dark) {
          // Chế độ sáng: sidebar là bề mặt RIÊNG (#F8FAFC) khác nền nội dung (#F1F5F9),
          // ngăn nhau bằng đường viền mảnh thay vì khối đen.
          expect(c.sidebar).not.toBe(c.main);
        }
        if (HAS_PIN(vp.width) && dark) {
          // Chế độ tối: theo yêu cầu, sidebar và nền nội dung CÙNG tông Dark Slate #0F172A,
          // còn bề mặt nổi (thẻ) là #1E293B. Đây là hành vi đúng, không phải lỗi.
          expect(c.card).not.toBe(c.main);
        }
        // Mục đang chọn phải có nền tint khác nền sidebar (không phải trong suốt)
        expect(c.onBg).not.toBe('rgba(0, 0, 0, 0)');
        expect(c.segBg).not.toBe('rgba(0, 0, 0, 0)');

        // Tương phản chữ menu đang chọn trên nền tint của chính nó
        const cr = await contrastOf(page, '.side-link.on', '.side-link.on');
        expect(cr, `tương phản menu đang chọn (${vp.name}, ${dark ? 'tối' : 'sáng'})`).toBeGreaterThanOrEqual(4.5);

        // Không tràn ngang
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, 'không được tràn ngang').toBeLessThanOrEqual(0);

        if (SHOTS) await page.screenshot({ path: `${SHOT_DIR}/${vp.width}-${dark ? 'dark' : 'light'}.png` });
      }
    });

    test('Nhóm D — Responsive: menu, Ghim, AI Dock không bị che', async ({ page }) => {
      await setup(page, { premium: true });
      await page.goto('/');
      await mountShell(page);
      // Giả lập AI Dock nổi giống app thật
      await page.evaluate(() => {
        const d = document.createElement('div');
        d.className = 'ai-dock no-print';
        d.innerHTML = '<button class="ai-fab" type="button">✦ Hỏi AI</button>';
        document.body.appendChild(d);
      });
      await page.waitForTimeout(250);

      if (!HAS_SIDEBAR(vp.width)) {
        // Điện thoại: sidebar ẩn -> kiểm thanh tab đáy thay cho menu
        const st = await page.evaluate(() => {
          const bar = document.querySelector('.mtab-bar');
          const btns = bar ? [...bar.querySelectorAll('button')] : [];
          return {
            shown: !!bar && getComputedStyle(bar).display !== 'none',
            clickable: btns.every((b) => {
              const q = b.getBoundingClientRect();
              return q.width > 8 && q.height > 8;
            }),
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        expect(st.shown, 'điện thoại: thanh tab đáy phải hiện').toBe(true);
        expect(st.clickable, 'các nút thanh tab đáy phải bấm được').toBe(true);
        expect(st.overflow, 'không tràn ngang').toBeLessThanOrEqual(0);
      }

      const hitAt = (sel: string) => page.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
        // elementFromPoint có thể trả về <svg>/<path> con bên trong nút -> kiểm bằng closest()
        return {
          visible: r.width > 0 && r.height > 0,
          hitsSelf: !!top && !!top.closest(s),
          top: top ? String(top.tagName) : null,
        };
      }, sel);

      // --- Nút Ghim (chỉ có ở màn rộng): phải bấm được, không bị phần tử nào phủ ---
      if (HAS_PIN(vp.width)) {
        const pin = await hitAt('.side-pin');
        expect(pin?.visible, 'nút Ghim phải hiển thị ở màn rộng').toBe(true);
        expect(pin?.hitsSelf, 'điểm giữa nút Ghim phải trúng chính nút Ghim (không bị che)').toBe(true);
      }

      // --- Mục menu: mọi mục phải có vùng bấm thật ---
      if (HAS_SIDEBAR(vp.width)) {
        const linksOk = await page.evaluate(() =>
          [...document.querySelectorAll('.side-link')].every((l) => {
            const r = l.getBoundingClientRect();
            return r.width > 8 && r.height > 8;
          }));
        expect(linksOk, 'các mục menu phải có vùng bấm').toBe(true);
      }

      // --- AI Dock: phải bấm được, không bị thanh tab đáy / menu che ---
      const fab = await hitAt('.ai-fab');
      expect(fab?.visible, 'nút Hỏi AI phải hiển thị').toBe(true);
      expect(fab?.hitsSelf, 'nút Hỏi AI phải bấm được (không bị che)').toBe(true);

      // --- Nút Ghim và Hỏi AI không chồng nhau (khi cùng tồn tại) ---
      if (HAS_PIN(vp.width)) {
        const boxes = await page.evaluate(() => {
          const g = (s: string) => document.querySelector(s)!.getBoundingClientRect();
          const a = g('.side-pin'), b = g('.ai-fab');
          return { x: Math.min(a.right, b.right) - Math.max(a.left, b.left), y: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) };
        });
        expect(boxes.x > 0 && boxes.y > 0, 'nút Ghim và Hỏi AI không được chồng nhau').toBe(false);
      }

      if (SHOTS) await page.screenshot({ path: `${SHOT_DIR}/${vp.width}-dock.png` });
    });
  });
}

test.describe('Nhóm C — Classic không bị ảnh hưởng', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('Classic: tắt stylesheet Premium không làm đổi computed style nào', async ({ page }) => {
    await setup(page, { premium: false });
    await page.goto('/');
    await mountShell(page);
    await page.waitForTimeout(300);

    const result = await page.evaluate(() => {
      const PROPS = ['backgroundColor', 'color', 'borderTopLeftRadius', 'paddingTop',
        'paddingLeft', 'width', 'fontWeight', 'boxShadow', 'borderRightColor',
        'borderRightWidth', 'backgroundImage', 'marginLeft'] as const;
      const SELS = ['.sidebar', '.side-pin', '.main', '.card', '.side-link.on', '.side-brand',
        '.side-nav', '.topbar', '.seg', '.seg button.on', '.ux-sec', '.ux-sec h4', 'body'];

      // Tìm stylesheet chứa token Premium
      let sheet: CSSStyleSheet | null = null;
      for (const s of Array.from(document.styleSheets)) {
        try {
          const txt = Array.from(s.cssRules).map((r) => r.cssText).join('');
          if (txt.includes('--pe-canvas')) { sheet = s; break; }
        } catch { /* cross-origin */ }
      }
      if (!sheet) return { found: false } as const;

      const snap = () => SELS.map((sel) => {
        const el = document.querySelector(sel);
        if (!el) return `${sel}=∅`;
        const cs = getComputedStyle(el);
        return `${sel}:${PROPS.map((p) => cs[p]).join('|')}`;
      });
      const before = snap();
      sheet.disabled = true;      // tắt toàn bộ lớp Premium
      const after = snap();
      sheet.disabled = false;

      return {
        found: true,
        rules: sheet.cssRules.length,
        checked: SELS.length,
        diffs: before.map((b, i) => ({ b, a: after[i] })).filter((x) => x.b !== x.a)
          .map((x) => x.b.split(':')[0]),
        premiumSelectorsMatching: (() => {
          let n = 0;
          for (const r of Array.from(sheet!.cssRules)) {
            const st = (r as CSSStyleRule).selectorText;
            if (st && st.includes('data-experience')) {
              try { if (document.querySelector(st)) n++; } catch { /* selector lạ */ }
            }
          }
          return n;
        })(),
      } as const;
    });

    expect(result.found, 'phải tìm thấy stylesheet Premium để kiểm').toBe(true);
    if (!result.found) return;
    expect(result.checked).toBeGreaterThanOrEqual(13);
    expect(result.premiumSelectorsMatching, 'không selector Premium nào được khớp trong Classic').toBe(0);
    expect(result.diffs, `Classic bị đổi ở: ${result.diffs?.join(', ')}`).toEqual([]);

    // Chốt hạ: kích thước nút Ghim Classic vẫn là bản gốc 30x30
    const g = await geo(page);
    expect(g.pinW, 'nút Ghim Classic giữ nguyên 30px').toBe(30);
  });
});
