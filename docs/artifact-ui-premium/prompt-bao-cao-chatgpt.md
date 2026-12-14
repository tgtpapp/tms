Anh là người nghiệm thu độc lập. Dưới đây là báo cáo của AI Engineer (Arena) cho nhiệm vụ
"Thiết kế lại bố cục Sidebar, nút Ghim và hệ thống màu sắc theo chuẩn SaaS Premium" trên repo
tgtpapp/tms. Đề nghị anh kiểm tra độc lập, không tin báo cáo; chỗ nào thiếu bằng chứng thì đánh
KHÔNG ĐẠT (NOT VERIFIED) và nêu rõ cần bổ sung gì.

============ 1. PHẠM VI VÀ CAM KẾT ============

Nhánh: arena/e8d1cb8a-tms
Commit: 37c61a9 — "style(premium): bố cục lưới sidebar + nút Ghim + hệ màu SaaS Premium"
Đã push: local == remote (đã kiểm tra bằng git rev-parse HEAD vs origin/arena/e8d1cb8a-tms)
KHÔNG merge, KHÔNG deploy, KHÔNG tạo PR.

Tệp thay đổi (đúng 7 đường dẫn, không có tệp lạ):
  - web/src/styles.premium.css          (3035 dòng; phần thêm mới là "mục 24", 513 dòng)
  - docs/artifact-ui-premium/ket-qua.md (báo cáo chi tiết)
  - docs/artifact-ui-premium/01-light-ghim.png
  - docs/artifact-ui-premium/02-light-thu-gon.png
  - docs/artifact-ui-premium/03-light-giao-dien.png
  - docs/artifact-ui-premium/04-dark-giao-dien.png
  - docs/artifact-ui-premium/05-light-ghim-active.png

KHÔNG sửa: web/src/styles.css, web/src/screens/TenantShell.tsx, web/src/components/UiSettings.tsx,
web/src/main.tsx. Không đổi DOM, không đổi logic, không đổi nghiệp vụ / phân quyền / dữ liệu.

Ràng buộc người dùng đặt ra và tôi đã tuân thủ:
  - CHỈ làm giao diện Premium; giao diện Classic không được chỉnh sửa bất kỳ nội dung nào.
  - Làm xong thì dừng ở bước bàn giao, chờ ChatGPT nghiệm thu (không tự nghiệm thu).

============ 2. LỖI GỐC — ĐO ĐƯỢC TRƯỚC KHI SỬA ============

Đo bằng Playwright + getComputedStyle trên bản commit trước khi sửa:

  Trạng thái   | Bề rộng sidebar | .main bắt đầu | Chồng lấn | Nền sidebar
  -------------|-----------------|---------------|-----------|--------------
  Ghim         | 258px           | 258px         | 0px       | #0F172A (navy)
  Bỏ ghim      | 258px           | 68px          | 190px     | #0F172A (navy)

Diễn giải nguyên nhân:
  1. Sidebar navy đậm cạnh nội dung trắng => đúng hiện tượng "nửa đen nửa trắng".
  2. Khi bỏ ghim, giao diện cũ đặt .sidebar position: fixed rộng 258px, trong khi .main chỉ
     chừa margin-left: 68px => sidebar ĐÈ lên nội dung 190px (đây là lỗi đè chữ/thẻ).
  3. Nút Ghim bị ẩn (display:none) khi sidebar thu gọn => người dùng không có đường ghim lại.

============ 3. KẾT QUẢ SAU KHI SỬA ============

3.1 Bố cục & nút Ghim (đo lại sau sửa)

  Trạng thái                    | Sidebar | .main  | Chồng lấn | Nút Ghim
  ------------------------------|---------|--------|-----------|----------------------
  Ghim                          | 288px   | 1078px | 0px       | 34x34, trong sidebar
  Bỏ ghim (thu gọn)             | 76px    | 1290px | 0px       | 32x32, trong sidebar
  Hover để mở tạm               | 76px    | 1290px | 0px       | bấm được
  Bấm Ghim khi đang thu gọn     | 288px   | 1078px | 0px       | aria-pressed=true

  Cách làm: .shell chuyển sang grid-template-columns: 288px minmax(0,1fr); thu gọn 76px;
  transition 200ms; .sidebar sticky TRONG luồng lưới (bỏ position:fixed); bỏ margin-left 68px.
  Nút Ghim: position absolute góc trên phải .side-brand, z-index 60, luôn hiển thị ở mọi trạng thái.

3.2 Màu sắc (getComputedStyle)

  Thành phần       | Light                      | Dark
  -----------------|----------------------------|----------------------
  Sidebar          | #F8FAFC                    | #0F172A
  Nền nội dung     | #F1F5F9                    | #0F172A
  Thẻ cài đặt      | #FFFFFF                    | #1E293B
  Viền phân cách    | #E2E8F0                   | #1E293B
  Bo góc thẻ       | 12px                       | 12px
  Bóng thẻ         | rgba(15,23,42,.05)         | -
  Mục menu đang chọn | tint #ECFDF5, chữ #047857, thanh chỉ báo 3px | tint tối, chữ màu chủ đạo
  Segmented control | rãnh #F1F5F9, mục chọn nền trắng | rãnh #0B1220, mục chọn #1E293B

  Nhãn nhóm (.ux-sec h4): 11.2px / weight 600 / letter-spacing 1.12px / uppercase.

3.3 Tương phản (WCAG)

  Phần tử                        | Light   | Dark
  -------------------------------|---------|-------
  Nút Ghim đang ghim             | 3.86:1  | 5.17:1
  Mục menu đang chọn             | 5.06:1  | 8.77:1
  Quét toàn bộ nút/nhãn tô đặc   | -       | 0 phần tử dưới 3:1

  Đã sửa một lỗi phát sinh: ở chế độ tối, theme.ts nâng độ sáng --primary, nên nền tô đặc +
  chữ trắng chỉ còn 1.35:1 (ô "hôm nay" của lịch). Nay dùng token đậm --pe-acc-solid cho mọi
  bề mặt tô đặc.

3.4 Bằng chứng giao diện Classic KHÔNG bị ảnh hưởng (runtime, không phải suy luận)

  Cách kiểm: mở app ở chế độ Classic, tìm stylesheet Premium đang được tải, DISABLE toàn bộ
  stylesheet đó, rồi so sánh computed style của 12 phần tử (.sidebar, .side-pin, .main, .card,
  .side-link.on, .side-brand, .topbar, .ai-fab, .seg, .ux-sec, body, .item) trước và sau.

  Kết quả: premiumRuleHitsInClassic: 0 ; diffs: []
  Tức là stylesheet Premium có được tải trong bundle nhưng KHÔNG một dòng nào khớp DOM Classic.
  Kiểm tra bổ sung: nút Ghim ở Classic vẫn 30x30, thẻ Classic vẫn 14px, sidebar Classic vẫn
  trong suốt như bản gốc.

3.5 Hồi quy

  npx tsc --noEmit             ĐẠT
  npm run test:unit            58 pass / 0 fail
  npm run build                ĐẠT
  npm run check                ĐẠT (icon + tsc + unit + build + ext + zip 1.2.37, 10 tệp, 77 KB)
  Tràn ngang 1366/1024/390    0px cả 6 tổ hợp (3 kích thước x sáng/tối)

============ 4. HAI ĐIỂM TÔI CHỦ ĐỘNG KHAI BÁO (đề nghị anh soi kỹ) ============

(1) Tôi từng GHI ĐÈ NHẦM web/src/styles.premium.css bằng một bản nháp 626 dòng trong khi bản
    thật dài 2520 dòng (46 mục, gồm bảng/biểu mẫu/nút/KPI/chấm công/bán vé/nhân sự...).
    Tôi đã phát hiện, khôi phục CHÍNH XÁC từ commit gốc (diff rỗng), rồi mới thêm mục 24 vào
    cuối tệp. Đề nghị anh kiểm: bản commit hiện tại phải chứa ĐẦY ĐỦ 46 mục cũ + mục 24,
    không mất mục nào. Đây là điểm rủi ro cao nhất của báo cáo này.

(2) Remote có commit mới của người khác (nhóm AI: fail-closed tenant key, Vault...) landing
    trong lúc tôi làm. Tôi rebase (KHÔNG force-push). Có 10 tệp công việc chưa commit từ trước
    (AI/ai_chat.ts, TenantShell.tsx, Settings.tsx, Parcels.tsx, package.json...) xung đột với
    các commit AI vừa lên. Tôi KHÔNG tự merge logic của người khác; đã lưu nguyên vẹn ở
    stash@{0} tên "wip-khac-khong-lien-quan". Đề nghị anh quyết định ai xử lý phần này.

============ 5. NHỮNG GÌ TÔI CHƯA KIỂM / CHƯA LÀM ============

  - Chưa kiểm trên thiết bị thật (iOS/Android), chỉ Chromium headless.
  - Chưa kiểm trình duyệt khác (Firefox/Safari) — CSS dùng :has() và color-mix() nên cần lưu ý
    ngưỡng hỗ trợ.
  - Chưa kiểm bộ icon pack 'glassy' kết hợp Premium (có rule riêng đặt margin/bo góc sidebar).
  - Chưa kiểm chế độ "Dùng ngoài trời" (data-out) và mật độ data-den ở mọi màn.
  - Không kiểm hành vi production (không được phép).

============ 6. ĐỀ NGHỊ ANH NGHIỆM THU ============

  a) Chạy: git show 37c61a9 --stat   (xác nhận đúng 7 tệp, không lạc)
  b) Mở web/src/styles.premium.css, xác nhận còn đủ 46 mục cũ + mục 24 ở cuối (điểm (1) mục 4).
  c) Chạy web: npm run check và npx tsc --noEmit.
  d) Kiểm bằng mắt 5 ảnh trong docs/artifact-ui-premium/.
  e) Tự chạy lại phép thử Classic ở mục 3.4 nếu thấy cần (tắt stylesheet Premium, so computed
     style) — đây là bằng chứng mạnh nhất cho cam kết "không đụng Classic".
  f) Cho ý kiến về điểm (2) mục 4 (stash công việc chưa commit đang xung đột).

Kết luận mong anh xác nhận, ghi rõ ĐẠT / KHÔNG ĐẠT cho từng mục 1..5 ở trên.
