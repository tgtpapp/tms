// Nội quy lao động: Quyết định ban hành (QĐ) + Nội quy lao động (NQ), 8 Chương 30 Điều.
// Trình bày theo chuẩn thể thức văn bản hành chính Nghị định 30/2020/NĐ-CP (Phụ lục I):
// khổ A4 dọc; lề trên/dưới 20 mm, trái 30 mm, phải 15 mm; Times New Roman 13 pt, căn đều hai lề,
// thụt đầu dòng 1,27 cm, giãn dòng 1,35; số trang từ trang 2 canh giữa lề trên (đánh riêng cho Nội quy).
// Không viết cứng tên nhà xe / giám đốc: dùng {CÔNG TY}, {Ngày lấy ý kiến}, {Cơ quan lao động} lấy từ Cài đặt và form.
// Lưu ý pháp lý (cần xác minh trước khi ký đăng ký): cơ quan quản lý lao động nhận đăng ký tại địa phương
// và giới hạn làm thêm giờ (Điều 107 BLLĐ 2019: tối đa 40 giờ/tháng, 200 giờ/năm; trường hợp đặc biệt 300 giờ/năm).
import { pageBox } from './pdfMaker';
import { sanitizeHtml } from './sanitize';
import { showName, type Sign } from './signatures';

export const NQ_QD_CAN_CU = [
  'Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20 tháng 11 năm 2019;',
  'Căn cứ Nghị định 145/2020/NĐ-CP ngày 14 tháng 12 năm 2020 hướng dẫn thi hành một số điều của Bộ luật Lao động;',
  'Căn cứ Điều lệ của {CÔNG TY};',
  'Căn cứ kết quả lấy ý kiến góp ý của tổ chức đại diện người lao động về nội dung của Nội quy lao động vào ngày {Ngày lấy ý kiến}.',
].join('\n');

export const NQ_QD_DIEU = [
  'Điều 1. Ban hành Nội quy lao động của {CÔNG TY}.',
  'Điều 2. Quyết định này có hiệu lực kể từ ngày ký. Các điều khoản trong nội quy, quy định trước đây trái với nội quy này đều được bãi bỏ.',
  'Điều 3. Các phòng ban trong công ty và toàn thể cán bộ, nhân viên của công ty có trách nhiệm thực hiện quyết định này.',
].join('\n');

export const NQ_QD_NOI_NHAN = [
  '- Các phòng ban công ty;',
  '- {Cơ quan lao động};',
  '- Lưu: VT.',
].join('\n');

export const NQ_CAN_CU = [
  'Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20 tháng 11 năm 2019;',
  'Căn cứ Nghị định số 145/2020/NĐ-CP ngày 14 tháng 12 năm 2020 của Chính phủ hướng dẫn thi hành một số điều của Bộ luật Lao động;',
  'Căn cứ vào quy mô tổ chức sản xuất kinh doanh của {CÔNG TY} và sự thống nhất ý kiến của tập thể người lao động.',
].join('\n');

export const NQ_NOI_NHAN = [
  '- Các phòng ban công ty;',
  '- {Cơ quan lao động};',
  '- Lưu: VT.',
].join('\n');

export const NQ_NOI_DUNG = [
  'CHƯƠNG I: NHỮNG QUY ĐỊNH CHUNG',
  'Điều 1. Mục đích và nội dung',
  'Nội quy lao động quy định các nguyên tắc, kỷ luật lao động, thời giờ làm việc, thời giờ nghỉ ngơi, trật tự văn phòng, an toàn lao động và trách nhiệm vật chất mà người lao động phải chấp hành khi làm việc tại {CÔNG TY}.',
  'Điều 2. Đối tượng và phạm vi áp dụng',
  'Áp dụng đối với tất cả người lao động đang làm việc tại {CÔNG TY} theo các hình thức hợp đồng lao động, kể cả người lao động trong thời gian thử việc, học nghề, tập việc.',
  'Điều 3. Quản lý và điều hành',
  'Người lao động có nghĩa vụ tuân thủ sự quản lý, phân công và điều hành hợp pháp của Giám đốc và các cấp quản lý được ủy quyền trong quá trình thực hiện công việc.',
  'CHƯƠNG II: THỜI GIAN LÀM VIỆC VÀ THỜI GIAN NGHỈ NGƠI',
  'Điều 4. Thời giờ làm việc bình thường',
  '1. Thời gian làm việc trong ngày: 7 giờ/ngày.',
  '- Buổi sáng: Từ 08h00 đến 11h30.',
  '- Buổi chiều: Từ 14h00 đến 17h30.',
  '2. Thời gian làm việc trong tuần: 06 ngày/tuần (từ Thứ Hai đến Thứ Bảy).',
  'Điều 5. Thời giờ nghỉ ngơi trong ngày và nghỉ hằng tuần',
  '1. Nghỉ giữa giờ (nghỉ trưa): Từ 11h30 đến 14h00.',
  '2. Nghỉ hằng tuần: Người lao động được nghỉ 01 ngày vào Chủ Nhật.',
  'Điều 6. Các ngày nghỉ lễ, Tết hưởng nguyên lương',
  'Người lao động được nghỉ làm việc và hưởng nguyên lương trong các ngày lễ, Tết sau:',
  '1. Tết Dương lịch: 01 ngày (ngày 01/01).',
  '2. Tết Âm lịch: 05 ngày.',
  '3. Ngày Giỗ Tổ Hùng Vương: 01 ngày (ngày 10/03 Âm lịch).',
  '4. Ngày Chiến thắng: 01 ngày (ngày 30/04).',
  '5. Ngày Quốc tế Lao động: 01 ngày (ngày 01/05).',
  '6. Quốc khánh: 02 ngày (ngày 02/09 và 01 ngày liền kề).',
  'Điều 7. Chế độ nghỉ hằng năm (Phép năm)',
  '1. Người lao động làm việc đủ 12 tháng được nghỉ phép năm hưởng nguyên lương:',
  '- 12 ngày đối với điều kiện làm việc bình thường.',
  '- 14 ngày đối với lao động chưa thành niên, lao động là người khuyết tật, làm việc nặng nhọc, độc hại.',
  '- 16 ngày đối với công việc đặc biệt nặng nhọc, độc hại.',
  '2. Cứ đủ 05 năm làm việc tại Công ty thì số ngày nghỉ hằng năm được tăng thêm 01 ngày.',
  '3. Thủ tục xin nghỉ phép: Phải gửi đơn xin nghỉ và thông báo trước 03 ngày (trường hợp bình thường) hoặc 01 ngày (trường hợp khẩn cấp).',
  'Điều 8. Nghỉ việc riêng có hưởng lương',
  'Người lao động được nghỉ việc riêng mà vẫn hưởng nguyên lương trong các trường hợp:',
  '- Kết hôn: Nghỉ 03 ngày.',
  '- Con đẻ, con nuôi kết hôn: Nghỉ 01 ngày.',
  '- Cha đẻ, mẹ đẻ, cha nuôi, mẹ nuôi (của bản thân hoặc của vợ/chồng); vợ/chồng; con đẻ, con nuôi chết: Nghỉ 03 ngày.',
  'Điều 9. Nghỉ không hưởng lương',
  '1. Được nghỉ 01 ngày không hưởng lương khi ông/bà nội ngoại, anh/chị/em ruột chết; cha/mẹ kết hôn; anh/chị/em ruột kết hôn.',
  '2. Ngoài ra có thể thỏa thuận với Công ty để nghỉ không hưởng lương cho các mục đích cá nhân khác.',
  'Điều 10. Chế độ nghỉ thai sản và thai sản nam',
  '1. Lao động nữ nghỉ sinh con 06 tháng theo quy định Bảo hiểm xã hội. Nếu sinh đôi trở lên, từ con thứ hai trở đi cứ mỗi con nghỉ thêm 01 tháng.',
  '2. Lao động nam có vợ sinh con được nghỉ từ 05 đến 14 ngày làm việc tùy thuộc vào sinh thường hay sinh phẫu thuật, sinh đôi/sinh ba.',
  'Điều 11. Quy định về làm thêm giờ',
  '1. Làm thêm giờ phải dựa trên sự đồng ý của người lao động, tối đa không quá 60 giờ/tháng và 300 giờ/năm.',
  '2. Tiền lương làm thêm giờ: Ngày thường tính 150%; Ngày nghỉ hằng tuần tính 200%; Ngày lễ Tết tính 300%.',
  'CHƯƠNG III: TRẬT TỰ VÀ TÁC PHONG TẠI NƠI LÀM VIỆC',
  'Điều 12. Chấp hành giờ giấc làm việc',
  'Người lao động phải có mặt đúng giờ, không đi trễ về sớm. Phải báo cáo cấp trên khi ra ngoài giao dịch hoặc vắng mặt khỏi vị trí làm việc.',
  'Điều 13. Văn hóa ứng xử và giao tiếp',
  'Người lao động phải giữ thái độ hòa nhã, lịch sự với đồng nghiệp và khách hàng; tích cực, có tinh thần trách nhiệm trong công việc; không sử dụng từ ngữ thô lỗ, khiếm nhã.',
  'Điều 14. Trang phục và diện mạo',
  'Trang phục làm việc phải lịch sự, gọn gàng (nghiêm cấm mặc quần đùi, áo dây, áo sát nách tại văn phòng). Mặc đồng phục đúng quy định vào các ngày được yêu cầu.',
  'Điều 15. Quy định về tiếp khách',
  'Tiếp khách tại các khu vực tiếp khách quy định của Công ty. Không tự ý đưa khách vào phòng làm việc, phòng họp hoặc kho lưu trữ chứng từ khi chưa được sự cho phép của cấp có thẩm quyền.',
  'Điều 16. Giữ gìn trật tự và vệ sinh chung',
  'Không làm việc riêng, không ngủ trong giờ làm việc. Không ăn uống tại khu vực làm việc gây ảnh hưởng đến môi trường chung. Tuân thủ phân loại rác và giữ không gian làm việc sạch sẽ.',
  'Điều 17. Các hành vi cấm tại văn phòng',
  '1. Hút thuốc, uống rượu bia, sử dụng chất kích thích trong giờ làm việc.',
  '2. Đánh bạc, gây gổ, đe dọa hoặc lăng mạ người khác.',
  '3. Ngồi lê đôi mách, loan tin ác ý, cản trở đồng nghiệp thực hiện nhiệm vụ.',
  'CHƯƠNG IV: AN TOÀN VÀ VỆ SINH LAO ĐỘNG',
  'Điều 18. Trách nhiệm an toàn lao động',
  'Chấp hành nghiêm chỉnh các chỉ dẫn về an toàn điện, an toàn thiết bị văn phòng. Người lao động có quyền từ chối làm việc khi thấy nguy cơ rõ ràng đe dọa trực tiếp tính mạng, sức khỏe.',
  'Điều 19. Phòng chống cháy nổ (PCCC)',
  'Tuyệt đối không đưa các chất dễ cháy nổ vào trụ sở Công ty. Tuân thủ hướng dẫn PCCC và ngắt toàn bộ thiết bị điện cá nhân trước khi rời văn phòng.',
  'Điều 20. Báo cáo sự cố an toàn',
  'Khi phát hiện sự cố rò rỉ điện, cháy nổ hoặc hỏng hóc thiết bị có rủi ro gây mất an toàn, phải ngắt nguồn và báo ngay cho bộ phận quản lý/hành chính.',
  'CHƯƠNG V: PHÒNG, CHỐNG QUẤY RỐI TÌNH DỤC TẠI NƠI LÀM VIỆC',
  'Điều 21. Khái niệm và hành vi quấy rối tình dục',
  'Quấy rối tình dục là mọi hành vi có tính chất tình dục gây ảnh hưởng đến nhân phẩm, tâm lý của người khác tại nơi làm việc dưới dạng hành vi thể chất, lời nói hoặc phi lời nói (hình ảnh, tin nhắn).',
  'Điều 22. Nghĩa vụ phòng, chống quấy rối tình dục',
  '1. Người sử dụng lao động có trách nhiệm duy trì môi trường làm việc lành mạnh và xử lý nghiêm các vi phạm.',
  '2. Người lao động có nghĩa vụ tôn trọng đồng nghiệp và chủ động ngăn chặn, tố cáo hành vi quấy rối.',
  'Điều 23. Trình tự tiếp nhận và xác minh khiếu nại',
  'Tiếp nhận thông tin khiếu nại/tố cáo bí mật, khẩn trương bảo vệ nạn nhân, thành lập bộ phận xác minh và đưa ra kết luận xử lý công bằng, kịp thời.',
  'CHƯƠNG VI: BẢO VỆ TÀI SẢN VÀ BÍ MẬT KINH DOANH',
  'Điều 24. Sử dụng tài sản Công ty',
  'Tài sản, máy tính, thiết bị được giao chỉ dùng cho mục đích phục vụ công việc chuyên môn. Không dùng tài sản công cho lợi ích cá nhân.',
  'Điều 25. Trách nhiệm bảo vệ tài sản',
  'Không mang máy móc, tài liệu, hồ sơ kế toán ra khỏi trụ sở Công ty nếu không có sự đồng ý của Giám đốc hoặc Quản lý. Làm mất mát hay hư hỏng phải bồi thường.',
  'Điều 26. Bảo mật thông tin kinh doanh và dữ liệu khách hàng',
  '1. Tuyệt đối giữ bí mật thông tin tài chính, báo cáo, dữ liệu kế toán và danh sách khách hàng của Công ty.',
  '2. Không tiết lộ dữ liệu bảo mật cho bất kỳ bên thứ ba nào khi chưa được phép.',
  'CHƯƠNG VII: KỶ LUẬT LAO ĐỘNG VÀ TRÁCH NHIỆM VẬT CHẤT',
  'Điều 27. Các hình thức xử lý kỷ luật',
  '1. Khiển trách.',
  '2. Kéo dài thời hạn nâng lương không quá 06 tháng.',
  '3. Cách chức.',
  '4. Sa thải.',
  'Điều 28. Áp dụng hình thức kỷ luật sa thải',
  'Áp dụng đối với người lao động có hành vi trộm cắp, tham ô, tiết lộ bí mật kinh doanh; đánh bạc, cố ý gây thương tích; hoặc tự ý bỏ việc 05 ngày cộng dồn trong 30 ngày (hoặc 20 ngày trong 365 ngày) mà không có lý do chính đáng.',
  'Điều 29. Trách nhiệm bồi thường thiệt hại vật chất',
  'Người lao động làm hỏng hóc thiết bị, làm mất tài sản hoặc gây thiệt hại tài chính cho Công ty do lỗi cá nhân phải chịu trách nhiệm bồi thường vật chất theo quy định của pháp luật.',
  'CHƯƠNG VIII: ĐIỀU KHOẢN THI HÀNH',
  'Điều 30. Hiệu lực thực hiện',
  'Nội quy lao động này có hiệu lực kể từ ngày đăng ký với cơ quan quản lý nhà nước về lao động. Toàn thể cán bộ, nhân viên {CÔNG TY} có trách nhiệm thi hành nghiêm chỉnh Nội quy này.',
].join('\n');

export function nqDefaults(noi: string): Record<string, string> {
  return {
    noi,
    so_qd: '',
    ngay_y_kien: '',
    co_quan_ld: noi ? `Cơ quan quản lý nhà nước về lao động tỉnh ${noi}` : 'Cơ quan quản lý nhà nước về lao động',
    kem_qd: 'ca_hai',
    qd_can_cu: NQ_QD_CAN_CU,
    qd_dieu: NQ_QD_DIEU,
    qd_noi_nhan: NQ_QD_NOI_NHAN,
    nq_can_cu: NQ_CAN_CU,
    nq_noi_dung: NQ_NOI_DUNG,
    nq_noi_nhan: NQ_NOI_NHAN,
    con_dau: '',
    gd_staff_id: '',
  };
}

/** Số Quyết định ban hành: dùng ô nhập tay nếu có, không thì đổi /NQ → /QĐ từ số Nội quy đã cấp. */
export const nqQdNumber = (nqNumber: string, customQd?: string) => {
  const s = (customQd ?? '').trim();
  if (s) return s;
  return nqNumber.replace(/\/NQ(?=-|$)/, '/QĐ');
};

export interface NqOpt {
  co: string;
  noi: string;
  number: string;
  signed: string;
  title: string;
  roleTitle: string;
  gdName: string;
  gdSig: Sign | null;
  signInner: string;
  c: Record<string, string>;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const lines = (s: string | undefined) => String(s ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
const dm = (iso: string | undefined) => {
  if (!iso) return 'ngày ..... tháng ..... năm ......';
  const [y, m, d] = iso.split('-');
  return `ngày ${d} tháng ${m} năm ${y}`;
};
const dd = (iso: string | undefined) => (iso ? iso.split('-').reverse().join('/') : '…/…/……');

const BODY_FONT = "font-family:'Times New Roman',Times,serif;font-size:13pt;line-height:1.35;color:#000";
const FRAME_STYLE = `position:relative;box-sizing:border-box;padding:8mm 3mm 8mm 18mm;${BODY_FONT};text-align:justify`;
const FRAME_X = Math.round((21 / 25.4) * 96);
const FRAME_Y = Math.round((16 / 25.4) * 96);

/** Khung A4 chuẩn NĐ 30/2020 (xem trước/PDF: +12 mm ngoài = 20/20/30/15 mm; in: styles.css .nq-doc bù đúng 20/20/30/15 mm). */
export const nqFrame = (html: string, pageNo?: number) =>
  `<div class="nq-doc" style="${FRAME_STYLE}">${pageNo ? `<div class="nq-pg" style="position:absolute;top:0.5mm;left:18mm;right:3mm;text-align:center;font-size:13pt;line-height:1">${pageNo}</div>` : ''}${html}</div>`;

/** Thay các ô {CÔNG TY}, {Công ty}, {Ngày lấy ý kiến}, {Cơ quan lao động}. */
function sub(text: string, o: NqOpt): string {
  const co = o.co || 'Công ty';
  const coQuan = (o.c.co_quan_ld ?? '').trim() || 'Cơ quan quản lý nhà nước về lao động';
  return text
    .replace(/\{CÔNG TY\}/g, co.toUpperCase())
    .replace(/\{Công ty\}/g, co)
    .replace(/\{Ngày lấy ý kiến\}/g, dd(o.c.ngay_y_kien))
    .replace(/\{Cơ quan lao động\}/g, coQuan);
}

/** Phần đầu trang theo Phụ lục I Nghị định 30/2020/NĐ-CP:
 *  cột trái 40% (tên cơ quan in hoa 12pt đậm + gạch ngang 45% + số hiệu 13pt thường);
 *  cột phải 60% (Quốc hiệu 12pt đậm 1 dòng + Tiêu ngữ 13pt đậm gạch dưới bằng chữ + địa danh ngày tháng 13pt nghiêng). */
function nqHead(o: NqOpt, docNo: string | null): string {
  const CO = esc((o.co || 'CÔNG TY').toUpperCase());
  const dia = esc(o.c.noi || o.noi || '……………');
  return `<table style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>
    <td style="width:40%;text-align:center;vertical-align:top;padding-right:6px;line-height:1.25">
      <div style="font-size:12pt;font-weight:bold">${CO}</div>
      <div style="width:45%;min-width:68px;border-top:1px solid #000;margin:3px auto 4px"></div>
      ${docNo ? `<div style="font-size:13pt">Số: ${esc(docNo)}</div>` : ''}
    </td>
    <td style="width:60%;text-align:center;vertical-align:top;line-height:1.25">
      <div style="font-size:12pt;font-weight:bold;white-space:nowrap">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div style="margin-top:2px"><span style="display:inline-block;font-size:13pt;font-weight:bold;border-bottom:1px solid #000;padding-bottom:2px">Độc lập - Tự do - Hạnh phúc</span></div>
      <div style="font-size:13pt;font-style:italic;margin-top:7px">${dia}, ${dm(o.signed)}</div>
    </td>
  </tr></table>`;
}

/** Phần cuối trang (Nơi nhận + khối ký Giám đốc) theo Phụ lục I NĐ 30/2020. */
function nqFoot(o: NqOpt, rawNoiNhan: string): string {
  const recs = lines(sub(rawNoiNhan, o))
    .map((l) => l.replace(/^[+\-•]\s*/, '').trim())
    .filter(Boolean);
  const recHtml = recs.map((l) => `<div style="font-size:11pt;line-height:1.3">- ${esc(l)}</div>`).join('');
  const role = esc((o.roleTitle || 'Giám đốc').toUpperCase());
  const show = showName(o.gdSig);
  return `<table style="width:100%;border-collapse:collapse;margin-top:18px;page-break-inside:avoid;break-inside:avoid"><tr>
    <td style="width:48%;vertical-align:top;padding-right:8px;text-align:left">
      <div style="font-size:12pt;font-weight:bold;font-style:italic;margin-bottom:2px">Nơi nhận:</div>
      ${recHtml}
    </td>
    <td style="width:52%;text-align:center;vertical-align:top;line-height:1.25">
      <div style="font-size:13pt;font-weight:bold">${role}</div>
      <div style="font-size:12pt;font-style:italic;margin-top:2px">(Ký tên, đóng dấu)</div>
      <div style="height:92px;display:flex;align-items:center;justify-content:center;position:relative">${o.signInner}</div>
      <div style="font-size:13pt;font-weight:bold">${show ? esc(o.gdName) : ''}</div>
    </td>
  </tr></table>`;
}

/** Định dạng dòng căn cứ: in nghiêng, thụt đầu dòng 1,27 cm, căn đều (chuẩn NĐ 30/2020 không dùng gạch đầu dòng). */
function canCuHtml(raw: string, o: NqOpt): string {
  return lines(sub(raw, o))
    .map((l) => `<p style="${BODY_FONT};font-style:italic;text-indent:1.27cm;text-align:justify;margin:4px 0">${esc(l.replace(/^[-•+]\s*/, ''))}</p>`)
    .join('');
}

/** Định dạng một Điều của Quyết định (tô đậm "Điều X."). */
function renderDieuLine(raw: string): string {
  const m = raw.match(/^(Điều\s+\d+\s*[.:])\s*(.*)$/i);
  if (m) return `<p style="${BODY_FONT};text-indent:1.27cm;text-align:justify;margin:7px 0"><b>${esc(m[1]!.replace(/:$/, '.'))}</b> ${esc(m[2] ?? '')}</p>`;
  return `<p style="${BODY_FONT};text-indent:1.27cm;text-align:justify;margin:7px 0">${esc(raw)}</p>`;
}

/** Phần 1: Quyết định ban hành Nội quy lao động (1 trang A4). */
export function nqQdHtml(o: NqOpt): string {
  const CO = esc((o.co || 'CÔNG TY').toUpperCase());
  const role = esc((o.roleTitle || 'Giám đốc').toUpperCase());
  const qdNo = nqQdNumber(o.number, o.c.so_qd);
  const trichYeu = esc((o.title || 'Về việc ban hành Nội quy lao động').replace(/^\(|\)$/g, '').trim());
  const dieu = lines(sub(o.c.qd_dieu || NQ_QD_DIEU, o)).map(renderDieuLine).join('');
  return nqFrame(`
    ${nqHead(o, qdNo)}
    <div style="text-align:center;font-size:14pt;font-weight:bold;margin:18px 0 3px;line-height:1.25">QUYẾT ĐỊNH</div>
    <div style="text-align:center;font-size:13.5pt;font-weight:bold;line-height:1.25">${trichYeu}</div>
    <div style="width:120px;border-top:1px solid #000;margin:5px auto 14px"></div>
    <div style="text-align:center;font-size:13.5pt;font-weight:bold;margin:0 0 10px;line-height:1.3">${role} ${CO}</div>
    ${canCuHtml(o.c.qd_can_cu || NQ_QD_CAN_CU, o)}
    <div style="text-align:center;font-size:14pt;font-weight:bold;margin:14px 0 8px">QUYẾT ĐỊNH:</div>
    ${dieu}
    ${nqFoot(o, o.c.qd_noi_nhan || NQ_QD_NOI_NHAN)}
  `);
}

/** Định dạng một dòng thuộc nội dung Nội quy lao động. */
function renderRuleLine(l: string): string {
  const ch = l.match(/^(CHƯƠNG\s+[IVXLC\d]+)\s*[:.\-–—]?\s*(.*)$/i);
  if (ch) {
    const code = ch[1]!.toUpperCase();
    const name = (ch[2] ?? '').trim().toUpperCase();
    return `<div style="${BODY_FONT};text-align:center;font-weight:bold;margin:12px 0 6px;line-height:1.3">${esc(code)}${name ? `<br>${esc(name)}` : ''}</div>`;
  }
  const art = l.match(/^(Điều\s+\d+\s*[.:])\s*(.*)$/i);
  if (art) {
    return `<p style="${BODY_FONT};text-indent:1.27cm;text-align:justify;font-weight:bold;margin:8px 0 3px">${esc(art[1]!.replace(/:$/, '.'))} ${esc(art[2] ?? '')}</p>`;
  }
  if (/^[-–•+]\s+/.test(l)) {
    const body = l.replace(/^[-–•+]\s+/, '');
    return `<p style="${BODY_FONT};padding-left:1.65cm;text-indent:-0.38cm;text-align:justify;margin:3px 0">- ${esc(body)}</p>`;
  }
  return `<p style="${BODY_FONT};text-indent:1.27cm;text-align:justify;margin:4px 0">${esc(l)}</p>`;
}

/** Tách Nội quy thành các khối không gãy giữa chừng:
 *  - Khối 0: Quốc hiệu + Tiêu đề + Dẫn chiếu QĐ + Căn cứ.
 *  - Mỗi Điều là 1 khối (tiêu đề Điều + các khoản bên dưới).
 *  - Tiêu đề Chương được gộp cùng Điều đầu tiên của Chương (không bao giờ mồ côi cuối trang).
 *  - Điều cuối cùng được gộp cùng khối Nơi nhận + Chữ ký (tránh trang cuối chỉ có mỗi chữ ký). */
export function nqRuleBlocks(o: NqOpt): string[] {
  const CO = esc((o.co || 'CÔNG TY').toUpperCase());
  const qdNo = nqQdNumber(o.number, o.c.so_qd);
  const mode = o.c.kem_qd || 'ca_hai';
  const showNo = mode !== 'kem_qd';
  const showRef = mode !== 'so_rieng';
  const roleLabel = esc(o.roleTitle || 'Giám đốc');
  const refLine = showRef
    ? `<div style="text-align:center;font-size:12.5pt;font-style:italic;margin:4px 0 0;line-height:1.3">(Ban hành kèm theo Quyết định số ${esc(qdNo)} ${dm(o.signed)}<br>của ${roleLabel} ${CO})</div>`
    : '';
  const top = `
    ${nqHead(o, showNo ? o.number : null)}
    <div style="text-align:center;font-size:14pt;font-weight:bold;margin:16px 0 3px;line-height:1.25">NỘI QUY LAO ĐỘNG</div>
    <div style="text-align:center;font-size:13.5pt;font-weight:bold;line-height:1.25">${CO}</div>
    ${refLine}
    <div style="width:120px;border-top:1px solid #000;margin:6px auto 10px"></div>
    ${canCuHtml(o.c.nq_can_cu || NQ_CAN_CU, o)}
  `;

  const rawLines = lines(sub(o.c.nq_noi_dung || NQ_NOI_DUNG, o));
  const groups: string[] = [];
  let cur: string[] = [];
  let pendingChapter = '';
  const flush = () => { if (cur.length) { groups.push(cur.join('')); cur = []; } };

  for (const l of rawLines) {
    if (/^CHƯƠNG\s+[IVXLC\d]+/i.test(l)) {
      flush();
      pendingChapter = pendingChapter ? `${pendingChapter}${renderRuleLine(l)}` : renderRuleLine(l);
    } else if (/^Điều\s+\d+\s*[.:]/i.test(l)) {
      flush();
      cur.push(pendingChapter + renderRuleLine(l));
      pendingChapter = '';
    } else {
      cur.push(pendingChapter + renderRuleLine(l));
      pendingChapter = '';
    }
  }
  if (pendingChapter) cur.push(pendingChapter);
  flush();

  const foot = nqFoot(o, o.c.nq_noi_nhan || NQ_NOI_NHAN);
  if (groups.length > 0) {
    groups[groups.length - 1] = `${groups[groups.length - 1]}${foot}`;
    return [top, ...groups];
  }
  return [top, foot];
}

function measureNq(html: string, w: number): number {
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}px;visibility:hidden;${BODY_FONT};text-align:justify`;
  box.innerHTML = sanitizeHtml(html);
  document.body.appendChild(box);
  const h = box.scrollHeight;
  box.remove();
  return h;
}

/** Chia các khối Nội quy thành các trang A4 (đo đúng cỡ chữ 13pt, line-height 1.35);
 *  trang 1 không đánh số, từ trang 2 đánh số 2, 3, 4… canh giữa lề trên. */
export function nqRulePages(o: NqOpt): string[] {
  const blocks = nqRuleBlocks(o);
  const { w, h } = pageBox(false);
  const tw = w - FRAME_X;
  const limit = (h - FRAME_Y) * 0.96;
  const pages: string[] = [];
  const close = (cur: string[]) => pages.push(nqFrame(cur.join(''), pages.length ? pages.length + 1 : undefined));
  let cur: string[] = [];
  let used = 0;
  for (const b of blocks) {
    const wrapped = `<div style="display:flow-root">${b}</div>`;
    const bh = measureNq(wrapped, tw);
    if (cur.length && used + bh > limit) { close(cur); cur = []; used = 0; }
    cur.push(wrapped);
    used += bh;
  }
  if (cur.length) close(cur);
  return pages;
}

/** Toàn bộ trang in cho mẫu Nội quy lao động: QĐ ban hành (1 trang) và/hoặc Nội quy lao động (nhiều trang). */
export function nqPages(o: NqOpt, only?: 'nq_qd' | 'nq_nd'): string[] {
  if (only === 'nq_qd') return [nqQdHtml(o)];
  if (only === 'nq_nd') return nqRulePages(o);
  return [nqQdHtml(o), ...nqRulePages(o)];
}
