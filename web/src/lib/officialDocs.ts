// Văn bản (công văn, quyết định, thông báo): mẫu in + lưu PDF vào Lưu trữ hồ sơ (như các mẫu quyết định của app cũ).
// Lưu: <năm ký> / Pháp lý công ty / <loại văn bản> (khớp cả thư mục "01. Pháp lý công ty"); lưu lại thì thay bản cũ.
// Căn cứ pháp lý ghi trong mẫu: theo app cũ, cần xác minh.
import { sanitizeHtml } from './sanitize';
import { TINH_MAC_DINH, congAnOf, phongCsgtOf } from './csgtUnits';
import { rpc, supabase } from './supabase';
import { boss, bossCol, company, signCol, type Boss, type Company, paperSig, BOSS_SIGN_IMG_CSS, BOSS_NAME_CSS } from './profilePapers';
import { loadSigns, type Sign } from './signatures';
import { TV_LY_DO, tvBlank, tvDonHtml, tvQdHtml, type TvPerson } from './resignation';
import { nqDefaults, nqPages, nqQdHtml } from './laborRules';
import { savePdf } from './dispatchPapers';
import { getBlob } from './fileStore';
import { officialFrame, paginate } from './pdfMaker';
import { bankName } from './vietqr';
import { loadBrand, withLogoPages } from './brand';
import { moneyWords } from './vnWords';
import { docHeader, quocHieuBlock } from './docHeader';
import { WORD_LINE, WORD_P_MARGIN } from './docSheet';

export type Template = 'qd_bo_nhiem' | 'qd_atgt' | 'qd_giam_sat' | 'cong_van' | 'quyet_dinh' | 'thong_bao' | 'thong_bao_gia_ve_tet' | 'word_qd' | 'word_cv' | 'word_tb' | 'qd_thoi_viec' | 'hd_bai_xe' | 'qd_bd_nam' | 'ke_hoach_bd' | 'giay_xac_nhan' | 'noi_quy_ld' | 'ke_khai_gia_tet';
export type DocPart = 'don' | 'qd' | 'xn' | 'gt' | 'bb' | 'nq_qd' | 'nq_nd';
export const isWord = (t: Template) => t.startsWith('word_');
export type Content = Record<string, string>;
export interface OfficialDoc {
  id: string; template: Template; code: DocCode; year: number; seq: number; number: string; signed_on: string; title: string;
  staff_id: string | null; content: Content; status: 'hieu_luc' | 'da_huy'; cancel_reason: string | null; created_at: string;
}

export type DocCode = 'QD' | 'CV' | 'TB' | 'QDTV' | 'HDBX' | 'KH' | 'GX' | 'NQ' | 'KKGC';
export const TEMPLATES: { key: Template; name: string; folder: string; code: DocCode }[] = [
  { key: 'qd_bo_nhiem', name: 'Quyết định bổ nhiệm người điều hành vận tải', folder: 'Quyết định bổ nhiệm người điều hành', code: 'QD' },
  { key: 'qd_atgt', name: 'Quyết định thành lập Ban An toàn giao thông', folder: 'Quyết định thành lập Ban ATGT', code: 'QD' },
  { key: 'qd_giam_sat', name: 'Quyết định giao nhiệm vụ giám sát, quản lý ATGT (kèm bộ hồ sơ theo dõi)', folder: 'Quyết định giao nhiệm vụ', code: 'QD' },
  { key: 'quyet_dinh', name: 'Quyết định khác', folder: 'Quyết định', code: 'QD' },
  { key: 'qd_thoi_viec', name: 'Đơn xin nghỉ việc + Quyết định thôi việc', folder: 'Nghỉ việc', code: 'QDTV' },
  { key: 'hd_bai_xe', name: 'Hợp đồng thuê bãi đậu xe', folder: 'Hợp đồng thuê bãi đậu xe', code: 'HDBX' },
  { key: 'qd_bd_nam', name: 'Quyết định ban hành kế hoạch bảo dưỡng, sửa chữa năm (HS-01)', folder: 'Quyết định', code: 'QD' },
  { key: 'ke_hoach_bd', name: 'Kế hoạch tổng thể bảo dưỡng, sửa chữa năm (HS-02)', folder: 'Kế hoạch bảo dưỡng', code: 'KH' },
  { key: 'cong_van', name: 'Công văn', folder: 'Công văn', code: 'CV' },
  { key: 'thong_bao', name: 'Thông báo', folder: 'Thông báo', code: 'TB' },
  { key: 'thong_bao_gia_ve_tet', name: 'Thông báo giá vé Tết', folder: 'Thông báo giá vé Tết', code: 'TB' },
  { key: 'giay_xac_nhan', name: 'Giấy xác nhận + giấy giới thiệu người điều khiển xe vi phạm', folder: 'Giấy xác nhận, giới thiệu', code: 'GX' },
  { key: 'noi_quy_ld', name: 'Nội quy lao động (QĐ ban hành + Nội quy)', folder: 'Nội quy lao động', code: 'NQ' },
  { key: 'word_qd', name: 'Quyết định tự soạn (từ file Word / AI)', folder: 'Quyết định', code: 'QD' },
  { key: 'word_cv', name: 'Công văn tự soạn (từ file Word / AI)', folder: 'Công văn', code: 'CV' },
  { key: 'word_tb', name: 'Thông báo tự soạn (từ file Word / AI)', folder: 'Thông báo', code: 'TB' },
  { key: 'ke_khai_gia_tet', name: 'Hồ sơ kê khai giá vé Tết (thông báo điều chỉnh giá, in để ký)', folder: 'Kê khai giá cước', code: 'KKGC' },
];
/** Các ô điền tự động trong văn bản tự soạn: gõ hoặc chèn vào văn bản, khi xem / in / lưu sẽ thay bằng thông tin thật. */
export const FIELDS: [string, string][] = [
  ['{Số văn bản}', 'Số văn bản (cấp khi lưu)'], ['{Ngày ký}', 'ngày … tháng … năm …'], ['{Ngày ký ngắn}', 'dd/mm/yyyy'], ['{Nơi ký}', 'Nơi ký'],
  ['{Trích yếu}', 'Trích yếu'], ['{Công ty}', 'Tên công ty (in hoa)'], ['{Tên công ty}', 'Tên công ty'], ['{Địa chỉ công ty}', 'Địa chỉ công ty'],
  ['{Giám đốc}', 'Họ tên giám đốc'], ['{Chữ ký giám đốc}', 'Khối ký: chức danh, chữ ký, con dấu, họ tên'],
  ['{Ông/Bà}', 'Ông / Bà'], ['{Họ tên}', 'Họ tên người được chọn'], ['{HỌ TÊN}', 'HỌ TÊN in hoa'], ['{Ngày sinh}', 'Ngày sinh'], ['{Giới tính}', 'Giới tính'],
  ['{Số CCCD}', 'Số CCCD'], ['{Ngày cấp CCCD}', 'Ngày cấp CCCD'], ['{Nơi cấp CCCD}', 'Nơi cấp CCCD'], ['{Quê quán}', 'Quê quán'],
  ['{Địa chỉ thường trú}', 'Nơi thường trú'], ['{Điện thoại}', 'Điện thoại'], ['{Chức vụ}', 'Chức vụ'], ['{Ngày vào làm}', 'Ngày vào công ty'],
  ['{Chữ ký và dấu}', 'Chữ ký giám đốc + con dấu (đặt trong ô ký)'], ['{Chữ ký người làm đơn}', 'Chữ ký của người được chọn'],
];
export const tplOf = (k: Template) => TEMPLATES.find((t) => t.key === k)!;
export const CODE_NAME: Record<string, string> = { QD: 'Quyết định', QDTV: 'Quyết định thôi việc', CV: 'Công văn', TB: 'Thông báo', HDBX: 'Hợp đồng thuê bãi đậu xe', KH: 'Kế hoạch', GX: 'Giấy xác nhận, giới thiệu', NQ: 'Nội quy lao động', KKGC: 'Kê khai giá cước' };
/** Ký hiệu in trong số văn bản */
export const codeLabel = (c: DocCode) => (c === 'QD' ? 'QĐ' : c === 'QDTV' ? 'QĐTV' : c === 'HDBX' ? 'HĐBX' : c);

/** HS-01 / HS-02: nội dung mặc định (sửa được trước khi ký). Chu kỳ theo Thông tư 53/2014 và nội bộ 4.000 km / 3 tháng: cần xác minh. */
const BD_CAN_CU = [
  'Căn cứ Luật Đường bộ số 35/2024/QH15 ngày 27 tháng 06 năm 2024;',
  'Căn cứ Luật Trật tự, an toàn giao thông đường bộ số 36/2024/QH15 ngày 27 tháng 06 năm 2024;',
  'Căn cứ Thông tư số 53/2014/TT-BGTVT ngày 20 tháng 10 năm 2014 của Bộ trưởng Bộ Giao thông vận tải quy định về bảo dưỡng kỹ thuật, sửa chữa phương tiện giao thông cơ giới đường bộ;',
  'Căn cứ Thông tư số 36/2024/TT-BGTVT ngày 15 tháng 11 năm 2024, được sửa đổi, bổ sung bởi các văn bản có liên quan và văn bản hợp nhất hiện hành, quy định về tổ chức, quản lý hoạt động vận tải bằng xe ô tô;',
  'Căn cứ tình hình quản lý, khai thác đội xe và yêu cầu bảo đảm an toàn kỹ thuật của đơn vị.',
].join('\n');
const BD_DIEU = [
  'Điều 2. Bộ phận quản lý phương tiện chịu trách nhiệm lập danh sách xe, theo dõi số km và thời gian khai thác, chủ động bố trí bảo dưỡng đúng hạn; phối hợp với lái xe, bộ phận điều hành và cơ sở bảo dưỡng để thực hiện, kiểm tra, nghiệm thu và lưu hồ sơ.',
  'Điều 3. Lái xe có trách nhiệm kiểm tra phương tiện trước, trong và sau chuyến đi; báo ngay các dấu hiệu bất thường; không tự ý tiếp tục khai thác xe có nguy cơ mất an toàn. Bộ phận điều hành không bố trí xe không bảo đảm điều kiện an toàn kỹ thuật.',
  'Điều 4. Quyết định này có hiệu lực kể từ ngày ký. Các bộ phận, cá nhân có liên quan chịu trách nhiệm thi hành.',
].join('\n');
const BD_KE_HOACH = [
  'I. MỤC ĐÍCH, YÊU CẦU',
  '1. Duy trì tình trạng kỹ thuật, an toàn và bảo vệ môi trường của phương tiện trong suốt quá trình khai thác vận tải hành khách theo tuyến cố định.',
  '2. Phòng ngừa hư hỏng, giảm nguy cơ tai nạn, hạn chế xe nằm đường và gián đoạn chuyến; kiểm soát chi phí và lịch sử bảo dưỡng.',
  '3. Tất cả phương tiện thuộc phạm vi quản lý phải được kiểm tra thường xuyên, bảo dưỡng định kỳ và sửa chữa khi phát hiện hư hỏng; hồ sơ phải phản ánh đúng việc đã làm.',
  'II. PHẠM VI, ĐỐI TƯỢNG',
  'Áp dụng cho toàn bộ xe khách từ 16 đến 45 chỗ thuộc sở hữu hoặc do đơn vị quản lý, sử dụng để kinh doanh vận tải hành khách theo tuyến cố định. Danh sách chi tiết theo HS-03 (mục Sửa chữa › Bộ hồ sơ năm).',
  'III. CĂN CỨ VÀ NGUYÊN TẮC CHU KỲ',
  '1. Thông tư số 36/2024/TT-BGTVT, Điều 4 khoản 2: đơn vị kinh doanh vận tải hành khách phải xây dựng và thực hiện kế hoạch bảo dưỡng kỹ thuật, sửa chữa; lập và cập nhật hồ sơ lý lịch phương tiện theo Phụ lục I.',
  '2. Thông tư số 53/2014/TT-BGTVT: kiểm tra trước khi bảo dưỡng/sửa chữa; bảo dưỡng thường xuyên hàng ngày hoặc trước, sau và trong chuyến; bảo dưỡng định kỳ theo quy định của nhà sản xuất; khi không có quy định của nhà sản xuất thì áp dụng chu kỳ Phụ lục II và nội dung phù hợp.',
  '3. Chu kỳ tham chiếu cho xe chở người từ 10 chỗ trở lên: 4.000–8.000 km / 3–6 tháng; lấy điều kiện đến trước. Kế hoạch nội bộ kiểm soát tại 4.000 km hoặc 03 tháng, tùy điều kiện đến trước; nếu hướng dẫn của hãng ngắn hơn thì theo hãng.',
  'Lưu ý: các con số trên theo bộ hồ sơ tham khảo; cần đối chiếu văn bản gốc và tình trạng hiệu lực trước khi ký ban hành.',
  'IV. NỘI DUNG THỰC HIỆN',
  'Kiểm tra thường xuyên: lốp, phanh, lái, đèn, còi, kính/gạt mưa, rò rỉ, dầu/nước, dây đai, cửa, búa thoát hiểm, bình chữa cháy, thiết bị an toàn. Thời điểm: hàng ngày; trước/sau và trong chuyến khi cần. Chịu trách nhiệm: lái xe; điều hành giám sát.',
  'Bảo dưỡng định kỳ: động cơ, lọc, dầu, hệ thống làm mát, truyền lực, phanh, lái, treo, lốp, điện, điều hòa, thân vỏ, thiết bị chuyên dùng. Thời điểm: theo hãng; nếu không có chu kỳ hãng thì kiểm soát tối đa 4.000 km hoặc 03 tháng. Chịu trách nhiệm: phụ trách phương tiện và cơ sở bảo dưỡng.',
  'Sửa chữa đột xuất: khắc phục hư hỏng, thay thế chi tiết, kiểm tra chạy thử. Thời điểm: ngay khi phát hiện; trước khi đưa xe trở lại khai thác. Chịu trách nhiệm: phụ trách phương tiện và cơ sở sửa chữa.',
  'Kiểm soát hồ sơ: cập nhật km, chuyến, ngày bảo dưỡng, sửa chữa, cải tạo, địa điểm và chứng từ. Thời điểm: sau mỗi lần phát sinh; tổng hợp hàng tháng. Chịu trách nhiệm: nhân viên hồ sơ phương tiện.',
  'V. TỔ CHỨC THỰC HIỆN',
  '1. Người phụ trách phương tiện lập lịch theo từng xe trên cơ sở km hiện tại, km bình quân tháng, thời hạn theo hãng và chu kỳ kiểm soát. Cập nhật số km tối thiểu hàng tuần; cảnh báo trước hạn 500 km hoặc 15 ngày.',
  '2. Lái xe ghi nhận số km đầu/cuối ngày hoặc chuyến theo quy trình nội bộ; kiểm tra xe và báo ngay khi phát hiện bất thường. Không tự ý sửa chữa các hệ thống an toàn nếu không được phân công.',
  '3. Điều hành bố trí xe dự phòng hoặc điều chỉnh kế hoạch khai thác để xe được bảo dưỡng đúng hạn; không giao xe đang có lỗi ảnh hưởng an toàn.',
  '4. Bảo dưỡng định kỳ và sửa chữa thực hiện tại cơ sở có đủ năng lực, thiết bị phù hợp; lưu phiếu kiểm tra trước/sau, lệnh sửa chữa, hóa đơn/chứng từ, biên bản nghiệm thu và bàn giao.',
  '5. Cuối mỗi tháng, phụ trách phương tiện đối chiếu số km, chuyến, công việc đã làm và kế hoạch tháng tiếp theo; báo cáo Giám đốc các trường hợp trễ hạn, phát sinh lớn hoặc xe phải dừng khai thác.',
  'VI. KINH PHÍ',
  'Kinh phí lấy từ nguồn chi phí hoạt động của đơn vị theo dự toán được duyệt. Các hạng mục thay thế lớn phải có đề xuất, báo giá/phê duyệt theo quy chế tài chính nội bộ.',
  'VII. CHẾ ĐỘ LƯU TRỮ',
  'Lưu hồ sơ theo từng xe và theo năm; tối thiểu gồm lý lịch phương tiện, lịch bảo dưỡng, phiếu kiểm tra, yêu cầu sửa chữa, phiếu công việc, nghiệm thu, bàn giao, chứng từ và tài liệu của nhà sản xuất. Thời hạn lưu theo quy định pháp luật chuyên ngành và quy chế lưu trữ của đơn vị.',
].join('\n');

/** Nội dung mặc định của Thông báo giá vé Tết; không gắn cứng tên nhà xe, tuyến hay mức giá. */
const NOTICE_TET_BODY = [
  'Nhằm phục vụ nhu cầu đi lại của hành khách trong dịp Tết và bảo đảm việc công khai giá vé, Công ty thông báo mức giá vé áp dụng theo từng tuyến vận tải, chặng và điểm đón trả như tại Phụ lục 01 kèm theo Thông báo này.',
  'Mức giá áp dụng được xác định theo bảng giá của đơn vị và phạm vi thời gian phục vụ dịp Tết. Bộ phận bán vé có trách nhiệm thông tin đầy đủ, chính xác giá vé cho hành khách trước khi xác nhận đặt vé và thu tiền.',
  'Các bộ phận điều hành, bán vé, chăm sóc khách hàng và lái xe có trách nhiệm thực hiện đúng mức giá đã công bố; niêm yết, thông tin công khai và không tự ý thu cao hơn mức giá áp dụng hoặc khoản thu chưa được Công ty phê duyệt.',
  'Trong quá trình thực hiện, nếu phát sinh vướng mắc hoặc thay đổi về lịch chạy, tuyến, chặng và giá vé, các bộ phận liên quan phải báo cáo người có thẩm quyền để xem xét, cập nhật và thông tin kịp thời đến hành khách.',
  'Thông báo này có hiệu lực theo thời gian áp dụng giá vé dịp Tết của đơn vị. Các bộ phận và cá nhân có liên quan chịu trách nhiệm thi hành.'
].join('\n');

/** Nội dung mặc định khi soạn mới (theo app cũ). */
export function defaults(t: Template, noi: string, director: string): Content {
  const base = { noi };
  if (isWord(t)) return { ...base, html: '' };
  if (t === 'qd_thoi_viec') return { ...base, ngay_don: '', ngay_nghi: '', ly_do: TV_LY_DO[0]!, ly_do_ct: '', truong_bp: '', nguoi_bg: '', ngay_bg: '', noi_dung_bg: '',
    hinh_thuc: 'don', cap_nhat: '1', noi_nhan: '- Như Điều 4;\n- Lưu: VT, HS.', html_don: '', html_qd: '' };
  if (t === 'qd_bo_nhiem') return { ...base, chuc_danh: 'Người trực tiếp điều hành hoạt động vận tải', hieu_luc: '', trinh_do: '', tham_nien: '', phu_cap: '',
    noi_nhan: '- Như Điều 4;\n- Sở GTVT (để khai hồ sơ GPKD);\n- Lưu: VT, HS.' };
  if (t === 'qd_atgt') return { ...base, ten_ban: 'Ban An toàn giao thông',
    muc_dich: 'tăng cường công tác bảo đảm trật tự, an toàn giao thông trong hoạt động kinh doanh vận tải hành khách',
    thanh_vien: `${director || '........'} | Giám đốc | Trưởng ban\n........................ | Phụ trách điều hành | Phó ban\n........................ | Kế toán | Thành viên\n........................ | Lái xe đại diện | Thành viên`,
    nhiem_vu: ['Xây dựng, tổ chức thực hiện quy chế quản lý an toàn giao thông của công ty.', 'Kiểm tra điều kiện an toàn kỹ thuật của xe, giấy tờ xe và lái xe trước khi khởi hành.',
      'Quản lý hồ sơ, sức khỏe, thời gian lái xe và tập huấn nghiệp vụ cho lái xe, nhân viên phục vụ trên xe.', 'Phổ biến, nhắc nhở lái xe chấp hành pháp luật giao thông; xử lý hoặc đề xuất xử lý vi phạm.',
      'Thống kê, báo cáo và phối hợp điều tra, giải quyết khi xảy ra tai nạn giao thông.', 'Phối hợp với cơ quan chức năng trong công tác bảo đảm an toàn giao thông.'].join('\n'), noi_nhan: '- Như Điều 4;\n- Lưu: VT.' };
  if (t === 'qd_giam_sat') return { ...base, hieu_luc: '', thoi_han_tu: '', noi_nhan: '- Như Điều 6;\n- Bộ phận điều hành, kỹ thuật, nhân sự;\n- Lưu: VT, HS.' };
  if (t === 'cong_van') return { ...base, kinh_gui: '', noi_dung: '', noi_nhan: '- Như trên;\n- Lưu: VT.' };
  if (t === 'thong_bao_gia_ve_tet') return { ...base, noi_dung: NOTICE_TET_BODY, noi_nhan: '- Các bộ phận điều hành, bán vé;\n- Lưu: VT.' };
  if (t === 'hd_bai_xe') return { ...base, vai_tro: 'thue', ben_ten: '', ben_dai_dien: '', ben_chuc_vu: '', ben_dia_chi: '', ben_mst: '', ben_dt: '', ben_tk: '',
    bai_dia_chi: '', bai_quy_mo: '', so_xe: '', gia: '', thanh_toan: 'Thanh toán hằng tháng, chậm nhất ngày 05 của tháng, bằng tiền mặt hoặc chuyển khoản.',
    tu_ngay: '', den_ngay: '', khac: '' };
  if (t === 'quyet_dinh') return { ...base, can_cu: 'Căn cứ Điều lệ tổ chức và hoạt động của Công ty;', dieu: '', noi_nhan: '- Như Điều .....;\n- Lưu: VT.' };
  if (t === 'giay_xac_nhan') return { ...base, tinh_gui: TINH_MAC_DINH, doi_gui: 'Đội CSGT Nam Sài Gòn', loai_xe: 'oto', ngay_vp: '', bien_so: '', loi_vp: '', bien_ban: '', con_dau: '', gd_staff_id: '' };
  if (t === 'noi_quy_ld') return nqDefaults(noi);
  if (t === 'qd_bd_nam') return { ...base, nam: String(new Date().getFullYear()), can_cu: BD_CAN_CU, dieu: BD_DIEU, noi_nhan: '- Như Điều 4;\n- Lưu: VT, HS.' };
  if (t === 'ke_khai_gia_tet') return { ...base, ten_tet: '', ngay_tu: '', ngay_den: '', so_tb: '', kinh_gui: '', gcn: '', nguoi_nop: '', tuyen: '', ly_do: '', noi_nhan: '- Cơ quan tiếp nhận hồ sơ kê khai ;\n- Lưu VT.' };
  if (t === 'ke_hoach_bd') return { ...base, nam: String(new Date().getFullYear()), noi_dung: BD_KE_HOACH };
  return { ...base, noi_dung: '', noi_nhan: '- Toàn thể nhân viên;\n- Lưu: VT.' };
}
/** Trích yếu tự đặt theo mẫu (người dùng vẫn sửa được). */
export const autoTitle = (t: Template, c: Content) =>
  t === 'qd_bo_nhiem' ? `Về việc bổ nhiệm ${c.chuc_danh || 'Người trực tiếp điều hành hoạt động vận tải'}`
    : t === 'qd_atgt' ? `Về việc thành lập ${c.ten_ban || 'Ban An toàn giao thông'}`
    : t === 'qd_giam_sat' ? 'Về việc giao nhiệm vụ giám sát, quản lý an toàn giao thông và bộ hồ sơ theo dõi thực hiện'
    : t === 'qd_thoi_viec' ? 'Về việc chấm dứt hợp đồng lao động'
    : t === 'giay_xac_nhan' ? 'Về việc xác nhận và giới thiệu người điều khiển phương tiện vi phạm hành chính'
    : t === 'noi_quy_ld' ? 'Về việc ban hành Nội quy lao động'
    : t === 'hd_bai_xe' ? `Thuê bãi đậu xe${c.bai_dia_chi ? ` tại ${c.bai_dia_chi}` : ''}`
    : t === 'qd_bd_nam' ? `Về việc ban hành Kế hoạch bảo dưỡng, sửa chữa phương tiện năm ${c.nam || new Date().getFullYear()}`
    : t === 'thong_bao_gia_ve_tet' ? 'Về việc thông báo giá vé áp dụng trong dịp Tết'
    : t === 'ke_khai_gia_tet' ? `Về việc điều chỉnh tăng giá cước dịp ${c.ten_tet || '……'}`
    : t === 'ke_hoach_bd' ? `Kế hoạch bảo dưỡng, sửa chữa phương tiện năm ${c.nam || new Date().getFullYear()}` : '';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const lines = (s: string | undefined) => String(s ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
const dm = (iso: string | undefined) => { if (!iso) return 'ngày ..... tháng ..... năm ......'; const [y, m, d] = iso.split('-'); return `ngày ${d} tháng ${m} năm ${y}`; };
const dd = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '......./....../..........');
const dots = (v: string | null | undefined, n = 30) => (v ? `<b>${esc(v)}</b>` : '.'.repeat(n));
const money = (n: number) => Math.round(n).toLocaleString('vi-VN');

export interface DocCtx { company: Company; boss: Boss; title: string; person: Person | null; offSat: boolean; tax?: string; phone?: string; bank?: string;
  /** CCCD giám đốc (Cài đặt › Thông tin công ty › Hồ sơ pháp lý); null nếu chưa nhập hoặc không có quyền soạn văn bản */
  dir?: { cccd: string | null; on: string | null; by: string | null } | null;
  /** Giám đốc ký giấy chọn từ nhân viên (hồ sơ nhân viên: ngày sinh, địa chỉ, CCCD); null thì lấy từ Cài đặt */
  gd?: Person | null;
  /** Logo công ty (data URL) để chèn chìm vào văn bản; null nếu chưa có */
  logo?: string | null
  /** GPKD vận tải (Cài đặt › Thông tin công ty) */
  gpkdVt?: { no: string | null; date: string | null; issuer: string | null } | null;
  /** Giá vé cũ của tuyến (bảng giá đang áp dụng, chiều đi), khóa là tên tuyến đã chuẩn hóa */
  giaCu?: Record<string, number>; }
export interface Person extends TvPerson { address: string | null; current: string | null; hometown?: string | null; gplx?: { number: string | null; issued: string | null; issuer: string | null } | null }

/** Lấy dữ liệu để in: công ty, chữ ký giám đốc + con dấu, người liên quan. */
export async function loadDocCtx(tenantId: string, me: { id: string | null; name: string }, staffId: string | null, gdStaffId: string | null = null): Promise<DocCtx> {
  const [c, b, ct, person, tn, dirRaw, gd, logo, kk] = await Promise.all([
    company(), boss(tenantId, me),
    supabase.from('tenant_settings').select('key, value').in('key', ['cong_ty.chuc_danh_ky', 'hdld.ngay_nghi', 'cong_ty.dien_thoai', 'cong_ty.hotline', 'tt.so_tai_khoan', 'tt.ngan_hang_bin', 'tt.ten_tai_khoan']),
    staffId ? loadPerson(tenantId, staffId) : Promise.resolve(null),
    supabase.from('tenants').select('tax_code').maybeSingle(),
    rpc<{ cccd: string | null; cccd_on: string | null; cccd_by: string | null } | null>('doc_company_director', {}).catch(() => null),
    gdStaffId ? loadPerson(tenantId, gdStaffId) : Promise.resolve(null),
    loadBrand().then((br) => br.logo).catch(() => null),
    loadKkData().catch(() => ({ gpkdVt: null, giaCu: {} })),
  ]);
  const set = (k: string) => String(((ct.data ?? []) as { key: string; value: unknown }[]).find((x) => x.key === k)?.value ?? '');
  const acc = set('tt.so_tai_khoan');
  return { company: c, boss: b.b, title: set('cong_ty.chuc_danh_ky') || 'Giám đốc', person, offSat: set('hdld.ngay_nghi') === 'T7CN',
    tax: (tn.data as { tax_code?: string | null } | null)?.tax_code ?? '', phone: set('cong_ty.dien_thoai') || set('cong_ty.hotline'),
    bank: acc ? [acc, set('tt.ten_tai_khoan'), set('tt.ngan_hang_bin') ? bankName(set('tt.ngan_hang_bin')) : ''].filter(Boolean).join(' - ') : '',
    dir: dirRaw ? { cccd: dirRaw.cccd, on: dirRaw.cccd_on, by: dirRaw.cccd_by } : null, gd, logo: logo ?? null, gpkdVt: kk.gpkdVt, giaCu: kk.giaCu };
}
/** Dữ liệu kê khai giá lấy từ app: GPKD vận tải và giá vé cũ của từng tuyến (cùng cách tính giá toàn tuyến ở màn Tuyến). */
async function loadKkData(): Promise<{ gpkdVt: DocCtx['gpkdVt']; giaCu: Record<string, number> }> {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const [t, rt, ft, fi, rs] = await Promise.all([
    supabase.from('tenants').select('transport_license_no, transport_license_date, transport_license_issuer').maybeSingle(),
    supabase.from('routes').select('id, name'),
    supabase.from('fare_tables').select('id, route_id, direction, valid_from, valid_to'),
    supabase.from('fare_table_items').select('table_id, from_stop_id, to_stop_id, price'),
    supabase.from('route_stops').select('route_id, seq, stop_id').order('seq'),
  ]);
  const tn = (t.data ?? null) as { transport_license_no?: string | null; transport_license_date?: string | null; transport_license_issuer?: string | null } | null;
  const gpkdVt = tn ? { no: tn.transport_license_no ?? null, date: tn.transport_license_date ?? null, issuer: tn.transport_license_issuer ?? null } : null;
  const tables = ((ft.data ?? []) as { id: string; route_id: string; direction: string; valid_from: string; valid_to: string | null }[]);
  const items = ((fi.data ?? []) as { table_id: string; from_stop_id: string | null; to_stop_id: string | null; price: number }[]);
  const stops = ((rs.data ?? []) as { route_id: string; seq: number; stop_id: string }[]);
  const giaCu: Record<string, number> = {};
  for (const r of ((rt.data ?? []) as { id: string; name: string }[])) {
    const key = normName(r.name);
    if (key in giaCu) continue;
    const cur = tables.filter((x) => x.route_id === r.id && x.direction === 'di' && x.valid_from <= today && (!x.valid_to || x.valid_to >= today))
      .sort((x, y) => y.valid_from.localeCompare(x.valid_from))[0];
    if (!cur) continue;
    const l = items.filter((x) => x.table_id === cur.id);
    const st = stops.filter((x) => x.route_id === r.id).sort((x, y) => x.seq - y.seq);
    const a = st[0]?.stop_id, z = st[st.length - 1]?.stop_id;
    const price = l.find((f) => !f.from_stop_id)?.price
      ?? l.find((f) => (f.from_stop_id === a && f.to_stop_id === z) || (f.from_stop_id === z && f.to_stop_id === a))?.price
      ?? (l.length ? Math.max(...l.map((f) => Number(f.price))) : undefined);
    if (price != null) giaCu[key] = Number(price);
  }
  return { gpkdVt, giaCu };
}
export async function loadPerson(tenantId: string, id: string): Promise<Person | null> {
  const [s, p, d, k, sg, g] = await Promise.all([
    supabase.from('staff_members').select('full_name, phone, job_title, position, joined_on, department, user_id').eq('id', id).maybeSingle(),
    supabase.from('staff_private').select('birth_date, gender, address, current_address, hometown').eq('staff_id', id).maybeSingle(),
    supabase.from('documents').select('doc_no, issued_on, issuer, data').eq('staff_id', id).eq('doc_type', 'cccd').eq('is_current', true).maybeSingle(),
    supabase.from('labor_contracts').select('number, kind, start_on, end_on').eq('staff_id', id).eq('status', 'hieu_luc').order('start_on', { ascending: false }).limit(1).maybeSingle(),
    loadSigns(tenantId, [`nv_${id}`], true).catch(() => new Map<string, Sign>()),
    supabase.from('documents').select('doc_no, issued_on, issuer').eq('staff_id', id).eq('doc_type', 'gplx').eq('is_current', true).maybeSingle(),
  ]);
  const gp = g.data as { doc_no: string | null; issued_on: string | null; issuer: string | null } | null;
  if (!s.data) return null;
  const hd = k.data as { number: string; kind: string; start_on: string; end_on: string | null } | null;
  const own = sg.get(`nv_${id}`);
  const pv = p.data as { birth_date: string | null; gender: string | null; address: string | null; current_address?: string | null; hometown?: string | null } | null;
  const sm = s.data as { full_name: string; phone: string | null; job_title: string | null; position: string; joined_on: string; department: string | null };
  const cd = d.data as { doc_no: string | null; issued_on: string | null; issuer: string | null; data: Record<string, unknown> | null } | null;
  return { hometown: pv?.hometown || String(cd?.data?.que_quan ?? '') || null, current: pv?.current_address || String(cd?.data?.['nv.noi_thuong_tru'] ?? '') || pv?.address || null,   // trống: lấy nơi cư trú trên CCCD
    phone: sm.phone, job: sm.job_title || ({ lai_xe: 'Lái xe', phu_xe: 'Phụ xe', nhan_vien: 'Nhân viên' } as Record<string, string>)[sm.position] || null,
    joined: sm.joined_on, dept: sm.department, name: sm.full_name, birth: pv?.birth_date ?? null, gender: pv?.gender === 'nu' ? 'Nữ' : pv?.gender === 'nam' ? 'Nam' : null,
    cccd: cd?.doc_no ?? null, cccdOn: cd?.issued_on ?? null, cccdBy: cd?.issuer ?? null, address: pv?.address || String(cd?.data?.['nv.noi_thuong_tru'] ?? '') || null,
    sign: own?.img ? own : null, hd: hd ? { number: hd.number, kind: hd.kind, start: hd.start_on, end: hd.end_on } : null,
    gplx: gp ? { number: gp.doc_no, issued: gp.issued_on, issuer: gp.issuer } : null };
}

const head = (x: DocCtx, number: string, signed: string, noi: string, vv?: string) => docHeader({ co: x.company.name, number, noi, date: dm(signed), vv });
/** Căn cứ ban hành (NĐ 30/2020, Phụ lục I): chữ nghiêng, không gạch đầu dòng; mỗi căn cứ kết thúc bằng dấu chấm phẩy, căn cứ cuối cùng bằng dấu chấm. */
const canCuHtml = (items: string[]) => {
  const ls = items.map((s) => s.trim().replace(/^[-–]\s*/, '').replace(/[;.]\s*$/, '')).filter(Boolean);
  return `<div style="font-style:italic;text-align:justify">${ls.map((s, i) => `<div>${esc(s)}${i === ls.length - 1 ? '.' : ';'}</div>`).join('')}</div>`;
};
/** Ô “Kính gửi” (NĐ 30/2020, Phụ lục I, ô 9a): chữ đứng cỡ 13, không đậm. Một nơi nhận: cùng dòng, không dấu chấm.
 *  Nhiều nơi nhận: mỗi nơi một dòng, gạch đầu dòng thẳng hàng sau dấu hai chấm, cuối dòng dấu chấm phẩy, dòng cuối dấu chấm. */
const kinhGuiHtml = (kg: string[]) => {
  const ls = kg.map((s) => s.trim().replace(/^[-–]\s*/, '').replace(/[;.]\s*$/, '')).filter(Boolean);
  if (ls.length <= 1) return `<div style="margin:12px 0 8px">Kính gửi: ${esc(ls[0] ?? '........')}</div>`;
  return `<table style="border-collapse:collapse;margin:12px 0 8px"><tr><td style="vertical-align:top;white-space:nowrap;padding-right:6px">Kính gửi:</td><td style="vertical-align:top">${ls.map((s, i) => `<div>- ${esc(s)}${i === ls.length - 1 ? '.' : ';'}</div>`).join('')}</td></tr></table>`;
};
const foot = (x: DocCtx, noiNhan: string, title?: string[], kyHieu = true) => `<table style="width:100%;border-collapse:collapse;margin-top:14px"><tr>
  <td style="width:50%;vertical-align:top"><span style="font-size:12pt"><b><i>Nơi nhận:</i></b></span>${lines(noiNhan).map((l) => `<br><span style="font-size:11pt">${esc(l)}</span>`).join('')}${kyHieu ? '<div style="font-size:11pt;margin-top:6px">Ký hiệu người soạn thảo: ……… · Số bản: ………</div>' : ''}</td>
  ${docSign(x, (title ?? [x.title]).map((l) => esc(l.toUpperCase())).join('<br>'), 50)}</tr></table>`;
/** Mỗi trang văn bản hành chính: khung lề NĐ 30/2020 (Phụ lục I), TNR 13 pt, căn đều hai lề. */
const wrap = (s: string) => officialFrame(s);

/** Văn bản tự soạn: thay các ô {…} bằng thông tin thật. */
export function fillFields(html: string, number: string, signed: string, title: string, c: Content, x: DocCtx): string {
  const e = x.person;
  const sign = `<table style="width:100%;border-collapse:collapse"><tr><td style="width:50%"></td>${docSign(x, esc(x.title.toUpperCase()), 50)}</tr></table>`;
  const map: Record<string, string> = {
    '{Số văn bản}': esc(number), '{Ngày ký}': dm(signed), '{Ngày ký ngắn}': dd(signed), '{Nơi ký}': esc(c.noi || '.....'), '{Trích yếu}': esc(title),
    '{Công ty}': esc(x.company.name.toUpperCase()), '{Tên công ty}': esc(x.company.name), '{Địa chỉ công ty}': esc(x.company.address),
    '{Giám đốc}': esc(x.boss.gdName), '{Chữ ký giám đốc}': sign,
    '{Ông/Bà}': e?.gender === 'Nữ' ? 'Bà' : 'Ông', '{Họ tên}': dots(e?.name), '{HỌ TÊN}': dots(e?.name.toUpperCase()), '{Ngày sinh}': dd(e?.birth),
    '{Giới tính}': dots(e?.gender, 8), '{Số CCCD}': dots(e?.cccd, 14), '{Ngày cấp CCCD}': dd(e?.cccdOn), '{Nơi cấp CCCD}': dots(e?.cccdBy, 14),
    '{Quê quán}': dots(e?.hometown, 30), '{Nơi thường trú}': dots(e?.address, 30), '{Địa chỉ thường trú}': dots(e?.address, 30), '{Chỗ ở hiện nay}': dots(e?.current, 30), '{Điện thoại}': dots(e?.phone, 12), '{Chức vụ}': dots(e?.job, 14),
    '{Ngày vào làm}': dd(e?.joined),
    '{Chữ ký và dấu}': bossInner(x.boss), '{Chữ ký người làm đơn}': e?.sign?.img ? `<img src="${e.sign.img}" alt="" style="max-height:64px;max-width:190px">` : '',
  };
  // Word hay tách chữ trong ô {…} ra nhiều đoạn định dạng: gom lại trước khi thay
  return html.replace(/\{(?:<[^>]+>|[^{}<])*\}/g, (m) => { const k = m.replace(/<[^>]+>/g, ''); return map[k] ?? m; });
}
/** Khối ký giám đốc theo mẫu GX: chức danh, dòng ký tên đóng dấu, con dấu, họ tên. */
const GX_HINT = '(ký tên, đóng dấu, ghi rõ họ tên)';
const docSign = (x: DocCtx, title: string, w: number) => signCol(title, GX_HINT, bossInner(x.boss), x.boss.gdName, x.boss.gd ?? null, w, BOSS_NAME_CSS);
/** Ô chữ ký giám đốc + con dấu (như bossCol) */
const bossInner = (b: Boss) => `${b.seal ? `<img src="${b.seal}" alt="" style="position:absolute;left:50%;top:0;height:94px;transform:translateX(-78%);opacity:.9">` : ''}${b.gd?.img ? `<img src="${b.gd.img}" alt="" style="${BOSS_SIGN_IMG_CSS}">` : ''}`;
/** Đơn / quyết định thôi việc: dựng từ mẫu (snap = bản đưa vào khung sửa tự do: ảnh chữ ký, số văn bản thành ô {…}) */
export function tvPage(which: 'don' | 'qd', number: string, signed: string, title: string, c: Content, x: DocCtx, snap = false): string {
  const p = x.person ?? tvBlank;
  const sgBoss = signCol(esc(x.title.toUpperCase()), '(Ký tên, đóng dấu)', snap ? '{Chữ ký và dấu}' : bossInner(x.boss), x.boss.gdName, x.boss.gd ?? { img: null, hasName: false }, 50, BOSS_NAME_CSS);
  const sgMe = snap ? '{Chữ ký người làm đơn}' : p.sign?.img ? `<img src="${p.sign.img}" alt="" style="max-height:64px;max-width:190px">` : '';
  const o = { co: x.company.name, number: snap ? '{Số văn bản}' : number, signed, title, c, p, offSat: x.offSat, sgBoss, sgMe };
  return wrap(which === 'don' ? tvDonHtml(o) : tvQdHtml(o));
}
/** Ảnh biên bản đính kèm: đúng khung giấy A4, giữ tỉ lệ. */
export function bienBanPage(img: string): string {
  return `<div style="text-align:center"><img src="${img}" alt="Biên bản vi phạm đính kèm" style="max-width:100%;max-height:260mm;object-fit:contain"></div>`;
}
/** Dữ liệu ảnh (data URL) của biên bản đã đính kèm trong Lưu trữ. Có tên nhưng không tải được thì báo lỗi, không in thiếu lặng lẽ. */
export async function bienBanDataUrl(name: string): Promise<string> {
  const b = await getBlob(name);
  if (!b) throw new Error('Không tải được biên bản đã đính kèm');
  return blobDataUrl(b);
}
export function blobDataUrl(b: Blob): Promise<string> {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => bad(new Error('Không đọc được ảnh'));
    r.readAsDataURL(b);
  });
}

/** Khung giấy xác nhận / giới thiệu theo Phụ lục I Nghị định số 30/2020/NĐ-CP:
 *  lề trên/dưới 20 mm, trái 30 mm, phải 15 mm (trang in đã có sẵn 12 mm nên phần đệm thêm = phần còn thiếu);
 *  phông Times New Roman, cỡ 13 (nội dung), căn đều hai lề, đầu dòng lùi 1,27 cm, giãn dòng đơn đến 1,5. */
const giayWrap = (s: string) => `<div style="font-family:'Times New Roman',serif;font-size:13pt;line-height:1.15;text-align:justify;color:#000;padding:8mm 3mm 8mm 18mm;box-sizing:border-box">${s}</div>`;
const GX_P = 'margin:8px 0';     // khoảng cách giữa các đoạn tối thiểu 6 pt
const GX_IN = 'text-indent:1.27cm';

/** Tỉnh/thành từ địa chỉ công ty (lấy phần sau dấu phẩy cuối, bỏ chữ "Thành phố"/"Tỉnh"). */
export const noiFromAddress = (addr: string | null | undefined) =>
  (addr ?? '').split(',').pop()?.trim().replace(/^(tỉnh|thành phố|tp\.?)\s*/i, '') ?? '';
const normName = (v: string | null | undefined) => (v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Giấy xác nhận (xn) / giấy giới thiệu (gt) người điều khiển xe vi phạm, theo mẫu nhà xe.
 *  Ô lấy từ app được điền sẵn; ô không có trong app hoặc chưa nhập thì để dấu chấm để điền tay. */
/** Giấy xác nhận + giấy giới thiệu dùng chung MỘT số (dãy GX của hồ sơ, lưu một lần).
 *  Hiển thị: giấy xác nhận 001/2026/GXN-<hậu tố>, giấy giới thiệu 001/2026/GGT-<hậu tố>. */
export function giayNumLabel(number: string, which: 'xn' | 'gt'): string {
  return number ? number.replace(/\/GX(?=-|$)/, which === 'xn' ? '/GXN' : '/GGT') : '';
}

export function giayPage(which: 'xn' | 'gt', signed: string, c: Content, x: DocCtx, number = ''): string {
  const p = x.person;
  const CO = esc(x.company.name.toUpperCase());
  // Tỉnh/thành nhận giấy (Công an nơi vi phạm); giấy cũ chưa có trường này thì dùng mặc định
  const congAn = congAnOf(c.tinh_gui || TINH_MAC_DINH);
  const doiRaw = c.doi_gui || 'Đội CSGT Nam Sài Gòn';
  const doi = esc(doiRaw);
  // Đơn vị nhận là Phòng CSGT thì không lặp dòng Phòng
  const isPhong = doiRaw.startsWith('Phòng');
  const ongBa = p?.gender === 'Nữ' ? 'Bà' : p?.gender === 'Nam' ? 'Ông' : 'Ông/bà';
  const xe = c.loai_xe === 'mo_to' ? 'Mô tô' : 'Ô tô';
  const vao = dd(c.ngay_vp);
  const bien = dots(c.bien_so, 16);
  const loi = dots(c.loi_vp, 40);
  const g = p?.gplx ?? null;
  const line = (l: string, v: string) => `<div style="margin:4px 0">${l}: ${v}</div>`;
  // Ô 2 (tên cơ quan, số) bên trái; ô quốc hiệu, tiêu ngữ, địa danh và ngày bên phải
  // Địa danh: tỉnh/thành theo địa chỉ công ty (Cài đặt), không lấy ô "Nơi ký" cũ
  const diaTxt = noiFromAddress(x.company.address);
  // Cột phải đủ rộng để quốc hiệu nằm trên một dòng (không xuống dòng)
  const hdr = docHeader({ co: x.company.name, number: giayNumLabel(number, which) || '....../....../......', noi: diaTxt, date: dm(signed) });
  const title = `<p style="text-align:center;font-size:14pt;font-weight:bold;margin:14px 0 6px">${which === 'xn' ? 'GIẤY XÁC NHẬN' : 'GIẤY GIỚI THIỆU'}</p>`;
  const kinhGui = `<div style="${GX_P}">Kính gửi: ${which === 'xn' ? (isPhong ? `- ${esc(phongCsgtOf(c.tinh_gui || TINH_MAC_DINH))}.` : `- ${esc(phongCsgtOf(c.tinh_gui || TINH_MAC_DINH))};<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;- ${doi}.`) : `Phòng Cảnh sát giao thông - ${esc(congAn)}`}</div>`;
  // Phần của công ty và giám đốc (ký giấy): tên, chức vụ lấy từ app; ngày sinh, CCCD, địa chỉ để trống
  // Con dấu công ty: mặc định không in (người soạn chọn trong xem trước); chữ ký giám đốc vẫn in
  const { gdP, gdName, gdSig, bossX } = resolveSigner(c, x);
  const dirI = gdP ? { cccd: gdP.cccd, on: gdP.cccdOn, by: gdP.cccdBy } : x.dir ?? null;
  const co = [
    line('Chúng tôi', `<b>${CO}</b>`),
    line('Do ông/bà', `${dots(gdName, 28)} &nbsp; Sinh ngày: ${gdP ? dd(gdP.birth) : '.'.repeat(14)}`),
    line('Căn cước công dân số', `${dots(dirI?.cccd, 18)} &nbsp; Cấp ngày: ${dd(dirI?.on)}; Nơi cấp: ${dots(dirI?.by, 20)}`),
    line('Địa chỉ thường trú', dots(gdP?.address, 50)),
    line('Chức vụ', `<b>${esc(x.title)}</b>`),
  ].join('');
  // Khối ký giám đốc nằm bên phải: bảng rộng nửa trang, lề trái 50%, ô ký chiếm hết bảng
  const sign = `<table style="width:50%;margin:10px 0 0 50%;border-collapse:collapse"><tr>${signCol(esc(x.title.toUpperCase()), '(ký tên, đóng dấu, ghi rõ họ tên)', bossInner(bossX), gdName, gdSig, 100, BOSS_NAME_CSS)}</tr></table>`;
  const cccd = `${dots(p?.cccd, 16)} &nbsp; Cấp ngày: ${dd(p?.cccdOn)}; Nơi cấp: Cục CSQLHC về TTXH.`;
  const top = `${hdr}${title}${kinhGui}${co}`;
  if (which === 'xn') {
    return giayWrap(`${top}
      <p style="${GX_P}">Xác nhận nội dung vụ việc như sau:</p>
      <div style="${GX_P}${';' + GX_IN}">Vào ngày ${vao}, Công ty chúng tôi có giao phương tiện xe ${xe} mang biển số: ${bien} cho ${ongBa}: ${dots(p?.name, 30)}</div>
      ${line('Sinh ngày', dd(p?.birth))}${line('Địa chỉ', dots(p?.address, 50))}${line('Số CCCD', cccd)}
      ${line('Chức vụ', `Tài xế; Giấy phép lái xe số: ${dots(g?.number, 16)} &nbsp; Ngày cấp: ${dd(g?.issued)} &nbsp; Nơi cấp: ${dots(g?.issuer, 16)}`)}
      ${line('Điều khiển xe vi phạm lỗi', loi)}
      <p style="margin:12px 0 8px;${GX_IN}">Nay Công ty xác nhận ${ongBa}: ${dots(p?.name, 30)} là người điều khiển phương tiện vi phạm đến liên hệ ${doi} để làm thủ tục nộp phạt vi phạm hành chính.</p>
      <p style="${GX_P};${GX_IN}">Công ty cam kết người được xác nhận đến để xử lý phương tiện vi phạm theo giấy xác nhận trên là đúng, nếu sai phía Công ty hoàn toàn chịu trách nhiệm trước pháp luật.</p>
      <p style="${GX_P};${GX_IN}">Rất mong được sự giúp đỡ của ${isPhong ? '' : `${doi} - `}Phòng Cảnh sát giao thông - ${esc(congAn)}.</p>
      ${sign}`);
  }
  return giayWrap(`${top}
    <p style="${GX_P}">Trân trọng giới thiệu:</p>
    <div style="${GX_P}">Ông/bà: ${dots(p?.name, 30)} &nbsp; Sinh ngày: ${dd(p?.birth)}</div>
    ${line('Địa chỉ', dots(p?.address, 50))}${line('Số CCCD', cccd)}
    ${line('Chức vụ', 'Tài xế điều khiển xe')}
    ${line('Giấy phép lái xe', `${dots(g?.number, 16)}, cấp ngày: ${dd(g?.issued)} tại ${dots(g?.issuer, 30)}.`)}
    <p style="margin:12px 0 8px;${GX_IN}">Nay Công ty giới thiệu ${ongBa}: ${dots(p?.name, 30)} là người điều khiển phương tiện mang biển kiểm soát ${bien} vi phạm lỗi ${loi} ngày ${vao} đến liên hệ Phòng Cảnh sát giao thông để làm thủ tục nộp phạt vi phạm hành chính.</p>
    <p style="${GX_P};${GX_IN}">Rất mong được sự giúp đỡ của Phòng Cảnh sát giao thông.</p>
    ${sign}`);
}

/** Giám đốc ký, chữ ký và con dấu (tùy chọn đóng dấu theo c.con_dau === '1', dùng chung cho giấy xác nhận & nội quy). */
function resolveSigner(c: Content, x: DocCtx) {
  const gdP = x.gd ?? null;
  const gdName = gdP?.name ?? x.boss.gdName;
  const sameBoss = !gdP || normName(gdP.name) === normName(x.boss.gdName);
  const gdSig = gdP?.sign?.img ? gdP.sign : sameBoss ? x.boss.gd : null;
  const bossX = { ...x.boss, seal: c.con_dau === '1' ? x.boss.seal : null, gd: gdSig };
  return { gdP, gdName, gdSig, bossX };
}

function nqOptOf(number: string, signed: string, title: string, c: Content, x: DocCtx) {
  const { gdName, gdSig, bossX } = resolveSigner(c, x);
  return {
    co: x.company.name,
    noi: noiFromAddress(x.company.address),
    number,
    signed,
    title,
    roleTitle: x.title,
    gdName,
    gdSig,
    signInner: bossInner(bossX),
    c,
  };
}

/** Logo chìm theo từng văn bản (ô Chèn logo chìm; chưa có khóa = bật) */
const withLogo = (pages: string[], c: Content, x: DocCtx) => withLogoPages(pages, x.logo, c.logo_chim !== '0');

/** Các trang in của văn bản: văn bản tự soạn tự chia trang A4; mẫu có sẵn 1 trang (dài thì thu nhỏ vừa trang). Có logo chìm nếu bật (xem trước, in, lưu PDF). */
export function docPages(t: Template, number: string, signed: string, title: string, c: Content, x: DocCtx, only?: DocPart, img?: string | null): string[] {
  return withLogo(docPagesRaw(t, number, signed, title, c, x, only, img), c, x);
}
/** Trang văn bản không có logo chìm */
/** Trang 1 của hồ sơ kê khai giá Tết: bìa (theo bản quét). */
function keKhaiBia(x: DocCtx, signed: string, c: Content): string {
  const [y, m] = (signed || '').split('-');
  const thang = y && m ? `Tháng ${m} năm ${y}` : 'Tháng ….. năm ……';
  return wrap(`<div style="text-align:center;padding-top:40px">
    <div style="font-weight:bold">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
    <div style="font-weight:bold;text-decoration:underline">Độc lập - Tự do - Hạnh phúc</div>
    <div style="margin-top:150px;font-weight:bold;font-size:15pt;line-height:1.5">HỒ SƠ KÊ KHAI GIÁ CƯỚC VẬN CHUYỂN HÀNH KHÁCH<br>TUYẾN CỐ ĐỊNH ${esc((c.ten_tet || '……').toUpperCase())}</div></div>
    <div style="margin-top:110px;padding-left:40px;line-height:1.9">
      <div>1. Tên đơn vị kinh doanh dịch vụ:</div>
      <div style="text-align:center;font-weight:bold;font-size:14pt">${esc(x.company.name.toUpperCase())}</div>
      <div>2. Địa chỉ: ${esc(x.company.address || '……')}</div>
      <div>3. Số điện thoại: ${esc(x.phone || '……')}</div></div>
    <div style="margin-top:150px;text-align:center;font-style:italic">${thang}</div>`);
}
/** Trang 2 của hồ sơ: công văn gửi cơ quan (theo bản quét). */
function keKhaiCongVan(number: string, signed: string, c: Content, x: DocCtx): string {
  const pp = (h: string) => `<p style="margin:8px 0;text-indent:1.27cm;text-align:justify">${h}</p>`;
  const gui = lines(c.kinh_gui);
  const nop = (c.nguoi_nop || '').trim() || x.boss.gdName || '……';
  return wrap(`${head(x, number, signed, c.noi, `Điều chỉnh giá cước vận tải bằng ô tô ${c.ten_tet || '……'}.`)}
    <div style="margin-top:10px"><b><u>Kính gửi:</u></b></div>
    ${(gui.length ? gui : ['……']).map((g) => `<div style="margin-left:1.27cm">- ${esc(g)}</div>`).join('')}
    <div style="margin-top:10px">${pp('Thực hiện quy định tại Thông tư liên tịch số 152/2014/TTLT-BTC-BGTVT ngày 15 tháng 10 năm 2014 của Bộ trưởng Bộ Tài chính và Bộ trưởng Bộ Giao thông vận tải hướng dẫn thực hiện giá cước vận tải bằng xe ô tô và giá dịch vụ hỗ trợ vận tải đường bộ;')}
    ${pp(`${esc(x.company.name)} gửi Bảng kê khai tăng giá cước vận tải bằng ô tô từ ngày ${dd(c.ngay_tu)} đến hết ngày ${dd(c.ngay_den)} (đính kèm).`)}
    ${pp(`Mức giá kê khai này thực hiện từ ngày ${dd(c.ngay_tu)}.`)}
    ${pp(`${esc(x.company.name)} xin chịu trách nhiệm trước pháp luật về tính chính xác của mức giá mà chúng tôi đã kê khai./.`)}</div>
    ${foot(x, '- Như trên;\n- Lưu VT:', undefined, false)}
    <div style="margin-top:12px;font-size:12pt">- Họ tên người nộp Biểu mẫu: <b>${esc(nop)}</b><br>- Số điện thoại liên lạc: ${esc(x.phone || '……')}</div>
    <div style="margin-top:12px;text-align:center;font-size:12pt"><b>Ghi nhận của cơ quan tiếp nhận</b><br><i>(Cơ quan tiếp nhận Biểu mẫu kê khai giá ghi ngày, tháng, năm nhận được Biểu mẫu kê khai giá và đóng dấu công văn đến)</i></div>`);
}

/** Phụ lục giá vé tự lấy từ bảng giá hiện hành của đúng tenant; snapshot được lưu cùng văn bản để tra cứu/in lại nhất quán. */
function noticeFareAppendix(number: string, c: Content, x: DocCtx): string {
  type FareRow = { route: string; direction: string; from: string; to: string; price: number };
  let rows: FareRow[] = [];
  try {
    rows = (JSON.parse(c.phu_luc_gia_ve || '[]') as FareRow[])
      // Tương thích cả văn bản cũ đã lưu snapshot gồm chiều về: chỉ in chiều đi.
      .filter((r) => r.direction === 'Chiều đi' || r.direction === 'di');
  } catch { rows = []; }
  const B = 'border:1px solid #000;padding:5px 6px;vertical-align:top';
  const fmt = (v: number) => Number(v).toLocaleString('vi-VN');
  const body = rows.length ? rows.map((r, i) => `<tr>
    <td style="${B};text-align:center">${i + 1}</td><td style="${B}">${esc(r.route)}</td>
    <td style="${B};text-align:center">${esc(r.direction || 'Hai chiều')}</td>
    <td style="${B}">${esc(r.from)} → ${esc(r.to)}</td>
    <td style="${B};text-align:right">${fmt(r.price)} đồng</td><td style="${B};text-align:right"><b>${fmt(r.price)} đồng</b></td>
  </tr>`).join('') : `<tr><td style="${B};text-align:center" colspan="6">Chưa có bảng giá vé còn hiệu lực tại ngày ${esc(dd(c.phu_luc_gia_ve_ngay))}. Vui lòng thiết lập bảng giá trong phân hệ Bảng giá vé trước khi phát hành thông báo.</td></tr>`;
  return wrap(`${head(x, number, c.phu_luc_gia_ve_ngay || '', c.noi)}
    <h2 style="text-align:center;margin:12px 0 6px;font-size:14pt">PHỤ LỤC 01</h2>
    <div style="text-align:center;font-weight:bold;margin-bottom:10px">BẢNG GIÁ VÉ ÁP DỤNG TRONG DỊP TẾT</div>
    <p style="margin:8px 0;text-align:justify">Kèm theo Thông báo của đơn vị kinh doanh vận tải. Bảng giá được tổng hợp tự động từ bảng giá vé đang có hiệu lực của <b>${esc(x.company.name)}</b> tại ngày ${esc(dd(c.phu_luc_gia_ve_ngay))}.</p>
    <table style="width:100%;border-collapse:collapse;font-size:11pt"><tr>
      <th style="${B};width:5%">STT</th><th style="${B}">Tuyến vận tải</th><th style="${B};width:10%">Chiều</th>
      <th style="${B}">Chặng / điểm đón trả</th><th style="${B};width:16%">Giá ngày thường</th><th style="${B};width:16%">Giá dịp Tết</th>
    </tr>${body}</table>
    <p style="margin:10px 0;text-align:justify"><i>Nguyên tắc áp dụng: giá vé trong dịp Tết giữ nguyên bằng giá vé ngày thường tương ứng; không tăng giá, không thu thêm phụ phí. Giá áp dụng theo đúng chặng và bảng giá hiện hành của đơn vị.</i></p>
    <p style="margin:8px 0;text-align:justify">Phụ lục này là bộ phận không tách rời của Thông báo.</p>`);
}

function docPagesRaw(t: Template, number: string, signed: string, title: string, c: Content, x: DocCtx, only?: DocPart, img?: string | null): string[] {
  if (t === 'noi_quy_ld') {
    const part = only === 'nq_qd' || only === 'nq_nd' ? only : undefined;
    return nqPages(nqOptOf(number, signed, title, c, x), part);
  }
  if (t === 'giay_xac_nhan') {
    // Tab 3 (biên bản đính kèm) chỉ có khi đã tải ảnh biên bản lên
    const ws: ('xn' | 'gt' | 'bb')[] = only === 'xn' || only === 'gt' || only === 'bb' ? [only] : img ? ['xn', 'gt', 'bb'] : ['xn', 'gt'];
    return ws.flatMap((w) => (w === 'bb' ? (img ? [wrap(bienBanPage(img))] : []) : [giayPage(w, signed, c, x, number)]));
  }
  if (t === 'qd_thoi_viec') {
    const ws: ('don' | 'qd')[] = only === 'don' || only === 'qd' ? [only] : ['don', 'qd'];
    return ws.map((w) => {
      const own = w === 'don' ? c.html_don : c.html_qd;
      return own?.replace(/<[^>]+>|&nbsp;/g, '').trim() ? wrap(fillFields(own, number, signed, title, c, x)) : tvPage(w, number, signed, title, c, x);
    });
  }
  if (t === 'hd_bai_xe') return paginate(baiXeBlocks(number, signed, c, x), false, true);
  if (t === 'qd_giam_sat') return paginate(giamSatBlocks(number, signed, title, c, x), false, true);
  if (t === 'ke_hoach_bd') return paginate(keHoachBlocks(number, signed, title, c, x), false, true);
  // Hồ sơ kê khai giá Tết gồm đủ 3 phần như bản đã nộp: bìa, công văn gửi cơ quan, thông báo điều chỉnh giá
  if (t === 'ke_khai_gia_tet') return [keKhaiBia(x, signed, c), keKhaiCongVan(number, signed, c, x), docHtml(t, number, signed, title, c, x)];
  if (t === 'thong_bao_gia_ve_tet') {
    // Luôn tạo đúng 2 trang độc lập: trang 1 là Thông báo, trang 2 là Phụ lục 01.
    // Văn bản cũ có noi_dung rỗng/space cũng phải được bổ sung nội dung mặc định.
    const noticeContent = String(c.noi_dung ?? '').trim() ? c : { ...c, noi_dung: NOTICE_TET_BODY };
    const noticePage = docHtml('thong_bao', number, signed, title, noticeContent, x);
    const appendixPage = noticeFareAppendix(number, c, x);
    return [noticePage, appendixPage];
  }
  if (!isWord(t)) return [docHtml(t, number, signed, title, c, x)];
  const filled = fillFields(c.html || '', number, signed, title, c, x);
  const box = document.createElement('div');
  box.innerHTML = sanitizeHtml(filled);
  // Mỗi khối giữ giãn dòng và khoảng cách đoạn như trình soạn (mặc định 13 pt, giãn dòng 1,3)
  const blocks = Array.from(box.childNodes).map((n) => {
    if (!(n instanceof Element)) return (n.textContent ?? '').trim() ? `<div style="line-height:${WORD_LINE}"><p style="margin:${WORD_P_MARGIN}">${esc(n.textContent ?? '')}</p></div>` : '';
    if (n instanceof HTMLElement && n.tagName === 'P' && !n.style.margin) n.style.margin = WORD_P_MARGIN;
    return `<div style="line-height:${WORD_LINE}">${n.outerHTML}</div>`;
  }).filter(Boolean);
  return paginate(blocks, false, true);
}

/** Trang in của 1 văn bản. number: số đã cấp, hoặc chữ chờ khi xem trước bản chưa lưu. */
/** HS-02: kế hoạch tổng thể, tách từng đoạn để phân trang. */
export function keHoachBlocks(number: string, signed: string, title: string, c: Content, x: DocCtx): string[] {
  const top = `${head(x, number, signed, c.noi)}<h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">KẾ HOẠCH</h2><div style="text-align:center;font-weight:bold;margin-bottom:10px">${esc(title)}</div>`;
  const body = lines(c.noi_dung).map((l) => (/^[IVX]+\.\s/.test(l)
    ? `<p style="margin:10px 0 8px;font-weight:bold">${esc(l)}</p>`
    : `<p style="margin:8px 0;text-indent:1.27cm;text-align:justify">${esc(l)}</p>`));
  const sign = `<table style="width:100%;border-collapse:collapse;margin-top:14px"><tr>${signCol('NGƯỜI LẬP KẾ HOẠCH', '(Ký, ghi rõ họ tên)', '', '', null, 50)}${bossCol(x.boss, esc(x.title.toUpperCase()), 50)}</tr></table>`;
  return [top, ...body, sign];
}

export function docHtml(t: Template, number: string, signed: string, title: string, c: Content, x: DocCtx): string {
  const co = x.company.name || 'Công ty', CO = co.toUpperCase();
  if (t === 'noi_quy_ld') return nqQdHtml(nqOptOf(number, signed, title, c, x));
  if (t === 'ke_hoach_bd') return wrap(keHoachBlocks(number, signed, title, c, x).join(''));
  if (t === 'qd_bd_nam') {
    const nam = c.nam || String(new Date().getFullYear());
    return wrap(`${head(x, number, signed, c.noi)}
      <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">QUYẾT ĐỊNH</h2><div style="text-align:center;font-weight:bold;margin-bottom:8px">${esc(title)}</div>
      <div style="text-align:center;font-weight:bold;margin-bottom:8px">GIÁM ĐỐC ${esc(CO)}</div>
      ${canCuHtml(lines(c.can_cu))}
      <div style="text-align:center;font-weight:bold;margin:12px 0 6px">QUYẾT ĐỊNH:</div>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 1.</b> Ban hành kèm theo Quyết định này “Kế hoạch bảo dưỡng kỹ thuật và sửa chữa phương tiện năm ${esc(nam)}” áp dụng đối với toàn bộ xe ô tô chở người từ 16 đến 45 chỗ thuộc quyền sở hữu hoặc quyền quản lý, sử dụng hợp pháp của ${esc(co)}.</p>
      ${lines(c.dieu).map((l) => `<p style="margin:8px 0;text-indent:1.27cm;text-align:justify">${esc(l)}</p>`).join('')}
      ${foot(x, c.noi_nhan || '- Như Điều 4;\n- Lưu: VT, HS.')}`);
  }
  if (t === 'qd_bo_nhiem') {
    const e = x.person, ong = e?.gender === 'Nữ' ? 'Bà' : 'Ông', cd = c.chuc_danh || 'Người trực tiếp điều hành hoạt động vận tải', hl = c.hieu_luc || signed;
    const li = (l: string, v: string) => `<li style="margin:8px 0"><b>${l}:</b> ${v}</li>`;
    const tasks = ['Trực tiếp tổ chức, điều hành hoạt động vận tải của phương tiện và người lái xe thuộc đơn vị, bảo đảm tuân thủ đúng quy định pháp luật.',
      'Quản lý, theo dõi dữ liệu từ thiết bị giám sát hành trình (GPS) và camera lắp trên xe; kịp thời phát hiện, nhắc nhở và chấn chỉnh lái xe vi phạm tốc độ, thời gian lái xe.',
      'Tổ chức lập và lưu trữ hồ sơ, lý lịch phương tiện, lý lịch hành nghề của lái xe; theo dõi công tác bảo dưỡng, kiểm định và an toàn kỹ thuật phương tiện.',
      'Chịu trách nhiệm trước Giám đốc và trước pháp luật về công tác quản lý an toàn giao thông và điều hành vận tải của đơn vị.'];
    return wrap(`${head(x, number, signed, c.noi)}
      <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">QUYẾT ĐỊNH</h2><div style="text-align:center;font-weight:bold;margin-bottom:10px">${esc(title)}</div>
      <div style="text-align:center;font-weight:bold;margin-bottom:8px">GIÁM ĐỐC ${esc(CO)}</div>
      <div style="font-style:italic"><div>Căn cứ Luật Đường bộ số 35/2024/QH15 ngày 27 tháng 06 năm 2024;</div><div>Căn cứ Nghị định số 158/2024/NĐ-CP ngày 18 tháng 12 năm 2024 của Chính phủ quy định về hoạt động vận tải đường bộ;</div>
        <div>Căn cứ Điều lệ tổ chức và hoạt động của Công ty;</div><div>Căn cứ năng lực, trình độ chuyên môn và nhu cầu công tác thực tế của đơn vị.</div></div>
      <div style="text-align:center;font-weight:bold;margin:12px 0 6px">QUYẾT ĐỊNH:</div>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 1.</b> Bổ nhiệm ${ong} có tên dưới đây giữ chức vụ <b>${esc(cd)}</b> của ${esc(co)}, kể từ ${dm(hl)}:</p>
      <ul style="margin:4px 0 4px 18px;padding-left:18px">${li('Họ và tên (viết in hoa)', dots(e?.name.toUpperCase()))}${li('Ngày, tháng, năm sinh', `${dd(e?.birth)} &nbsp; <b>Giới tính:</b> ${dots(e?.gender, 10)}`)}
        ${li('Số CCCD/CMND/Hộ chiếu', `${dots(e?.cccd, 14)} &nbsp; <b>Ngày cấp:</b> ${dd(e?.cccdOn)} &nbsp; <b>Nơi cấp:</b> ${dots(e?.cccdBy, 14)}`)}${li('Quê quán', dots(e?.hometown, 40))}${li('Nơi thường trú', dots(e?.address, 40))}
        ${li('Trình độ chuyên môn / Chuyên ngành đào tạo', dots(c.trinh_do))}${li('Thâm niên / Kinh nghiệm công tác trong lĩnh vực vận tải', c.tham_nien ? `<b>${esc(c.tham_nien)}</b> năm` : '....... năm')}</ul>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 2. Trách nhiệm và Quyền hạn:</b> ${ong} ${dots(e?.name, 20)} có trách nhiệm giúp Giám đốc thực hiện các nhiệm vụ sau:</p>
      <ol style="margin:2px 0;padding-left:34px">${tasks.map((r) => `<li style="margin:8px 0">${r}</li>`).join('')}</ol>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 3. Chế độ đãi ngộ:</b> ${ong} ${dots(e?.name, 20)} được hưởng lương${Number(c.phu_cap) ? `, phụ cấp trách nhiệm <b>${money(Number(c.phu_cap))} đồng/tháng</b>` : ', phụ cấp'} và chế độ chính sách theo quy định hiện hành của Công ty và quy định của pháp luật lao động.</p>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 4. Điều khoản thi hành:</b></p>
      <ol style="margin:2px 0;padding-left:34px"><li>Quyết định này có hiệu lực kể từ ${dm(hl)}.</li><li>Bộ phận nhân sự, Bộ phận kế toán, Bộ phận điều hành vận tải và ${ong} ${dots(e?.name, 20)} chịu trách nhiệm thi hành Quyết định này.</li></ol>
      ${foot(x, c.noi_nhan || '- Như Điều 4;\n- Sở GTVT (để khai hồ sơ GPKD);\n- Lưu: VT, HS.', ['Đại diện đơn vị kinh doanh vận tải', x.title])}`);
  }
  if (t === 'qd_atgt') {
    const mem = lines(c.thanh_vien).map((l) => l.split(/\s*\|\s*/));
    const b = 'border:1px solid #000;padding:3px 6px';
    return wrap(`${head(x, number, signed, c.noi)}
      <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">QUYẾT ĐỊNH</h2><div style="text-align:center;font-weight:bold;margin-bottom:8px">${esc(title)}</div>
      <div style="text-align:center;font-weight:bold;margin-bottom:8px">GIÁM ĐỐC ${esc(CO)}</div>
      <div style="font-style:italic"><div>Căn cứ Luật Đường bộ số 35/2024/QH15 và Luật Trật tự, an toàn giao thông đường bộ số 36/2024/QH15;</div><div>Căn cứ Nghị định số 158/2024/NĐ-CP của Chính phủ quy định về hoạt động vận tải đường bộ;</div>
        <div>Căn cứ Điều lệ tổ chức và hoạt động của ${esc(co)};</div><div>Xét yêu cầu ${esc(c.muc_dich)}.</div></div>
      <div style="text-align:center;font-weight:bold;margin:12px 0 6px">QUYẾT ĐỊNH:</div>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 1.</b> Thành lập <b>${esc(c.ten_ban)}</b> của ${esc(co)} gồm các thành viên sau:</p>
      <table style="width:100%;border-collapse:collapse;margin:4px 0 6px"><tr><th style="${b};width:7%">STT</th><th style="${b}">Họ và tên</th><th style="${b}">Chức vụ tại công ty</th><th style="${b}">Chức danh trong Ban</th></tr>
        ${mem.map((m, i) => `<tr><td style="${b};text-align:center">${i + 1}</td><td style="${b}">${esc(m[0] ?? '')}</td><td style="${b}">${esc(m[1] ?? '')}</td><td style="${b}">${esc(m[2] ?? '')}</td></tr>`).join('')}</table>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 2.</b> Nhiệm vụ của ${esc(c.ten_ban)}:</p>${lines(c.nhiem_vu).map((l, i) => `<p style="margin:8px 0 8px 18px">${i + 1}. ${esc(l)}</p>`).join('')}
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 3.</b> Quyết định này có hiệu lực kể từ ngày ký. Ban hoạt động theo nhiệm vụ được giao và chịu sự chỉ đạo trực tiếp của Giám đốc.</p>
      <p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 4.</b> Các ông (bà) có tên tại Điều 1, các bộ phận có liên quan chịu trách nhiệm thi hành quyết định này.</p>
      ${foot(x, c.noi_nhan || '- Như Điều 4;\n- Lưu: VT.')}`);
  }
  if (t === 'quyet_dinh') {
    return wrap(`${head(x, number, signed, c.noi)}
      <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">QUYẾT ĐỊNH</h2><div style="text-align:center;font-weight:bold;margin-bottom:8px">${esc(title)}</div>
      <div style="text-align:center;font-weight:bold;margin-bottom:8px">GIÁM ĐỐC ${esc(CO)}</div>
      ${canCuHtml(lines(c.can_cu))}
      <div style="text-align:center;font-weight:bold;margin:12px 0 6px">QUYẾT ĐỊNH:</div>
      ${lines(c.dieu).map((l, i) => `<p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều ${i + 1}.</b> ${esc(l.replace(/^Điều\s*\d+\.?\s*/i, ''))}</p>`).join('')}
      ${foot(x, c.noi_nhan)}`);
  }
  if (t === 'ke_khai_gia_tet') {
    // Thông báo điều chỉnh giá cước dịp Tết (theo bản quét). Mọi số liệu do người soạn nhập; % tăng tự tính khi có đủ giá cũ và giá mới.
    const B = 'border:1px solid #000;padding:3px 5px;vertical-align:top';
    const num = (v: string | undefined) => { const d = String(v ?? '').replace(/\D/g, ''); return d ? Number(d) : NaN; };
    const rows = lines(c.tuyen).map((l) => l.split('|').map((v) => v.trim()));
    // Các dòng liền nhau cùng tên tuyến được gộp ô STT và Tên dịch vụ, như bản quét
    let body = '';
    let stt = 0;
    for (let i = 0; i < rows.length;) {
      let j = i;
      while (j < rows.length && rows[j][0] === rows[i][0]) j++;
      stt++;
      for (let k = i; k < j; k++) {
        const r = rows[k];
        const a = x.giaCu?.[normName(r[0] ?? '')] ?? NaN; const n = num(r[2]);
        const pct = a > 0 && n > 0 ? `${Math.round(((n - a) / a) * 100)}%` : '';
        const gop = k === i ? `<td rowspan="${j - i}" style="${B};text-align:center">${stt}</td><td rowspan="${j - i}" style="${B}"><b>${esc(r[0] ?? '')}</b></td>` : '';
        body += `<tr>${gop}<td style="${B}">${esc(r[1] ?? '')}</td><td style="${B};text-align:center">Đồng</td><td style="${B};text-align:right">${a > 0 ? a.toLocaleString('vi-VN') : '……'}</td><td style="${B};text-align:right">${n > 0 ? n.toLocaleString('vi-VN') : esc(r[2] ?? '')}</td><td style="${B};text-align:center">${pct}</td><td style="${B}">${esc(r[3] ?? '')}</td></tr>`;
      }
      i = j;
    }
    if (!body) body = `<tr><td style="${B};height:60px" colspan="8"></td></tr>`;
    const pp = (h: string) => `<p style="margin:8px 0;text-indent:1.27cm;text-align:justify">${h}</p>`;
    const why = lines(c.ly_do);
    return wrap(`${head(x, c.so_tb || number, signed, c.noi)}
      <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">THÔNG BÁO ĐIỀU CHỈNH TĂNG GIÁ CƯỚC</h2>
      <div style="text-align:center;font-weight:bold;margin-bottom:10px">DỊP ${esc((c.ten_tet || '……').toUpperCase())}</div>
      ${pp(`1. Tên đơn vị thực hiện kê khai giá: <b>${esc(x.company.name)}</b>.`)}
      ${pp(`2. Trụ sở: ${esc(x.company.address || '……')}${x.phone ? ` Số điện thoại: ${esc(x.phone)} - Số Fax: ` : ''}.`)}
      ${pp(`3. Giấy chứng nhận kinh doanh số: ${esc(c.gcn || '……')}.`)}
      ${pp(`Giấy phép kinh doanh vận tải số: ${esc(x.gpkdVt?.no || '……')} ngày ${dd(x.gpkdVt?.date)}, nơi cấp ${esc(x.gpkdVt?.issuer || '……')}.`)}
      ${pp('4. Nội dung kê khai theo từng loại hình vận tải, loại hình dịch vụ:')}
      <table style="width:100%;border-collapse:collapse;margin:4px 0 6px;font-size:12pt"><tr>
        <th style="${B};width:6%">STT</th><th style="${B}">Tên dịch vụ cung ứng</th><th style="${B}">Quy cách, chất lượng</th><th style="${B};width:9%">Đơn vị tính</th><th style="${B};width:13%">Giá vé cũ</th><th style="${B};width:13%">Giá vé mới</th><th style="${B};width:8%">% tăng</th><th style="${B};width:10%">Ghi chú</th></tr>
        ${body}</table>
      ${pp(`5. Thời gian áp dụng: từ ngày ${dd(c.ngay_tu)} đến hết ngày ${dd(c.ngay_den)}.`)}
      ${pp('6. Phân tích nguyên nhân điều chỉnh tăng giá kê khai:')}
      ${(why.length ? why : ['……']).map((l) => pp(esc(l))).join('')}
      ${foot(x, c.noi_nhan, undefined, false)}`);
  }
  if (t === 'cong_van') {
    const kg = lines(c.kinh_gui);
    return wrap(`${head(x, number, signed, c.noi, title)}
            ${kinhGuiHtml(kg)}
      ${lines(c.noi_dung).map((l) => `<p style="margin:8px 0;text-indent:1.27cm">${esc(l)}</p>`).join('')}
      ${foot(x, c.noi_nhan)}`);
  }
  return wrap(`${head(x, number, signed, c.noi)}
    <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">THÔNG BÁO</h2><div style="text-align:center;font-weight:bold;margin-bottom:10px">${esc(title)}</div>
    ${lines(c.noi_dung).map((l) => `<p style="margin:8px 0;text-indent:1.27cm">${esc(l)}</p>`).join('')}
    ${foot(x, c.noi_nhan)}`);
}

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Lưu PDF văn bản vào <năm ký> / Pháp lý công ty / <loại> (QĐ giao nhiệm vụ giám sát: <năm> / An toàn giao thông / Quyết định giao nhiệm vụ). */
export async function saveDocPdf(d: OfficialDoc, x: DocCtx, sigs?: Map<string, string>): Promise<boolean> {
  const tp = tplOf(d.template);
  const img = d.template === 'giay_xac_nhan' && d.content.bien_ban ? await bienBanDataUrl(d.content.bien_ban) : null;
  // Chữ ký (sig) tính trên trang KHÔNG có logo chìm: bật/tắt logo không làm mọi văn bản cũ tự lưu lại khi đồng bộ nền
  const raw = docPagesRaw(d.template, d.number, d.signed_on, d.title, d.content, x, undefined, img);
  const sig = paperSig(raw.map((html) => ({ html, land: false })));
  const pages = withLogo(raw, d.content, x).map((html) => ({ html, land: false }));
  if (sigs && sigs.get(`vb:${d.id}`) === sig) return false;   // tự cập nhật: nội dung không đổi thì bỏ qua
  const who = d.template === 'hd_bai_xe' ? (d.content.ben_ten ? ` · ${d.content.ben_ten}` : '')
    : (d.template === 'qd_bo_nhiem' || d.template === 'qd_giam_sat' || d.template === 'qd_thoi_viec' || d.template === 'giay_xac_nhan') && x.person ? ` · ${x.person.name}` : '';
  await savePdf(d.template === 'hd_bai_xe' ? [String(d.year), '03. Phương tiện', tp.folder] : d.template === 'qd_giam_sat' ? [String(d.year), '09. An toàn giao thông', tp.folder] : d.template === 'qd_thoi_viec' || d.template === 'giay_xac_nhan' ? [String(d.year), 'Nhân sự', tp.folder] : [String(d.year), 'Pháp lý công ty', tp.folder], `${CODE_NAME[d.code]} số ${d.number}${who} · ${d.title}`.slice(0, 200), `${slug(d.number)}.pdf`,
    pages, `Lưu từ Văn bản · sig:${sig}`, `vb:${d.id}`);
  return true;
}

// ------------------------------------------------------------------ QĐ giao nhiệm vụ giám sát, quản lý ATGT (theo mẫu nhà xe cung cấp)
const GS_DIEU: [string, string[]][] = [
  ['Điều 2. Mục tiêu, nguyên tắc thực hiện', [
    'Chủ động phòng ngừa nguy cơ, bảo đảm an toàn giao thông; phát hiện, cảnh báo, chấn chỉnh vi phạm kịp thời.',
    'Giám sát dựa trên dữ liệu, hồ sơ, thông tin xác minh; ghi nhận khách quan, có thời gian và người xử lý.',
    'Không thay thế trách nhiệm của Giám đốc, người trực tiếp điều hành vận tải, lái xe hoặc bộ phận chuyên môn theo quy định.',
    'Trường hợp nguy cơ tức thời, ưu tiên cảnh báo, yêu cầu dừng tại vị trí an toàn và báo cáo cấp có thẩm quyền; không yêu cầu lái xe thao tác điện thoại khi đang điều khiển xe.',
    'Thông tin, dữ liệu cá nhân, hình ảnh, hành trình được truy cập, sử dụng, lưu trữ đúng mục đích và theo quy định pháp luật.']],
  ['Điều 3. Nhiệm vụ cụ thể của giám sát an toàn giao thông', []],
  ['#3.1. Kiểm tra, phối hợp trước khi giao chuyến', [
    'Phối hợp điều hành kiểm tra hồ sơ, điều kiện của lái xe: giấy phép lái xe phù hợp loại xe; giấy chứng nhận/điều kiện tập huấn nghiệp vụ vận tải theo quy định; tình trạng sức khỏe và các điều kiện cần thiết khác.',
    'Kiểm tra tình trạng pháp lý và điều kiện vận hành của phương tiện: đăng ký, kiểm định, bảo hiểm bắt buộc, phù hiệu và các giấy tờ/điều kiện cần thiết khác còn hiệu lực theo loại hình vận tải.',
    'Kiểm tra thông tin giao nhiệm vụ: lái xe, phương tiện, tuyến/hành trình, thời gian, điểm đi/đến, yêu cầu đặc thù và phân công liên quan.',
    'Phối hợp kiểm tra lịch sử dữ liệu giám sát hành trình/camera (đối với phương tiện thuộc diện phải lắp), các cảnh báo chưa xử lý và các nguy cơ có thể ảnh hưởng đến chuyến mới.',
    'Phối hợp xác nhận thời gian lái xe và nghỉ ngơi; không bố trí lịch có nguy cơ vi phạm giới hạn pháp luật.',
    'Kiểm tra hoặc phối hợp xác nhận tình trạng thiết bị giám sát hành trình, camera và các thiết bị bắt buộc; báo kỹ thuật/điều hành xử lý nếu lỗi.',
    'Thông tin cho điều hành và lãnh đạo khi phát hiện xe/lái xe chưa đủ điều kiện; kiến nghị không giao chuyến cho đến khi khắc phục.']],
  ['#3.2. Theo dõi, giám sát khi xe đang hoạt động', [
    'Theo dõi dữ liệu thiết bị giám sát hành trình và thiết bị ghi nhận hình ảnh người lái xe (nếu thuộc diện phải lắp), hệ thống quản lý của Công ty.',
    'Phát hiện, ghi nhận, thông báo và theo dõi khắc phục các trường hợp: vượt tốc độ; vi phạm thời gian lái xe; sai hành trình; dừng/đỗ bất thường; thiết bị mất kết nối hoặc dữ liệu gián đoạn; nguy cơ bất thường khác.',
    'Khi phát hiện vi phạm thời gian lái xe liên tục (quá 04 giờ), thời giờ làm việc trong ngày, tuần theo Bộ luật Lao động, sai hành trình hoặc thiết bị không hoạt động, kịp thời thông tin cho lái xe để điều chỉnh/khắc phục và thông báo điều hành.',
    'Không liên lạc theo cách làm lái xe mất tập trung. Nếu cần liên hệ, ưu tiên thông báo qua điều hành hoặc yêu cầu lái xe dừng tại nơi an toàn trước khi trao đổi.',
    'Đối với sự cố, thời tiết, đường sá, ùn tắc, tai nạn, nguy cơ trên tuyến: ghi nhận, cảnh báo, phối hợp điều hành phương án an toàn.',
    'Tiếp nhận phản ánh/đề xuất của lái xe về điều kiện an toàn, phương tiện, hành trình, thời gian làm việc; ghi nhận và phản hồi hoặc chuyển cấp có thẩm quyền.']],
  ['#3.3. Xử lý cảnh báo và vi phạm', [
    'Phân loại sự việc theo mức độ: (i) cảnh báo/nhắc nhở; (ii) vi phạm cần xác minh; (iii) nguy cơ nghiêm trọng cần xử lý ngay.',
    'Đối chiếu dữ liệu, xác minh với lái xe/điều hành và tài liệu liên quan trước khi lập kết luận nội bộ.',
    'Thông báo nhắc nhở, yêu cầu khắc phục; ghi nhận thời điểm thông báo, người nhận, nội dung, thời hạn khắc phục và kết quả.',
    'Đề xuất biện pháp theo quy chế Công ty: huấn luyện bổ sung, nhắc nhở, lập biên bản, xem xét kỷ luật theo quy định; hoặc tạm dừng giao nhiệm vụ khi có căn cứ và nguy cơ an toàn.',
    'Đối với nguy cơ mất an toàn nghiêm trọng hoặc khẩn cấp, báo ngay lãnh đạo/điều hành và đề xuất biện pháp bảo vệ người, phương tiện; không tự ý vượt quá thẩm quyền được giao.',
    'Định kỳ kiểm tra việc khắc phục và tái phạm; cập nhật hồ sơ lái xe.']],
  ['#3.4. Kết thúc chuyến/ca làm việc', [
    'Tổng hợp quãng đường xe đã thực hiện; phối hợp theo dõi lịch bảo dưỡng, sửa chữa và kết quả thực hiện bảo dưỡng của từng phương tiện.',
    'Thống kê vi phạm tốc độ, thời gian lái xe, sai hành trình, gián đoạn dữ liệu thiết bị giám sát hành trình/camera (nếu thuộc diện), sự cố mất an toàn.',
    'Báo cáo lãnh đạo/điều hành các vi phạm và sự cố cần xử lý; đề xuất khắc phục, bảo dưỡng, đào tạo hoặc biện pháp quản lý.',
    'Đối với xe khách, phối hợp nhắc lái xe thực hiện các trách nhiệm kết thúc ca/hành trình theo pháp luật, bao gồm kiểm tra khoang hành khách trước khi rời xe.']],
  ['#3.5. Công tác định kỳ tháng, quý, năm', [
    'Thống kê số vụ tai nạn, sự cố, nguyên nhân và mức độ theo từng lái xe và toàn đơn vị; tổng hợp xu hướng và nguy cơ.',
    'Phối hợp xây dựng, rà soát và thực hiện phương án xử lý sự cố gây mất an toàn giao thông.',
    'Đối với tai nạn từ nghiêm trọng trở lên trong hoạt động kinh doanh vận tải, phối hợp tổ chức đánh giá, rút kinh nghiệm đối với toàn bộ lái xe theo quy định.',
    'Phối hợp các bộ phận tổ chức tập huấn nghiệp vụ vận tải, phổ biến quy định mới, nội quy và các điểm nguy cơ.',
    'Kiến nghị cải thiện tuyến, lịch chạy, phân công, phương tiện, quy trình, công tác giám sát và biện pháp phòng ngừa.',
    'Định kỳ rà soát hồ sơ, đảm bảo dữ liệu và hồ sơ nhiệm vụ quản lý an toàn được lưu trữ tối thiểu 03 năm theo quy định áp dụng.']],
  ['Điều 4. Quyền hạn', [
    'Được cấp quyền truy cập cần thiết vào hệ thống giám sát hành trình, camera, hồ sơ phương tiện, hồ sơ lái xe và dữ liệu chuyến vận tải để thực hiện nhiệm vụ.',
    'Được yêu cầu các bộ phận và lái xe cung cấp thông tin, phối hợp xác minh, khắc phục vấn đề an toàn.',
    'Được phát hành cảnh báo/nhắc nhở an toàn theo quy trình nội bộ.',
    'Được đề xuất điều chỉnh lịch, đổi lái xe/xe, tạm hoãn hoặc tạm dừng giao chuyến khi phát hiện nguy cơ hoặc điều kiện không bảo đảm; việc quyết định và thực hiện theo phân quyền Công ty và quy định pháp luật.',
    'Được báo cáo trực tiếp Giám đốc khi sự việc khẩn cấp, nghiêm trọng hoặc vượt thẩm quyền.',
    'Được đề xuất đào tạo, khen thưởng, xử lý vi phạm, sửa chữa/bảo dưỡng, cải tiến quy trình và hệ thống giám sát.']],
  ['Điều 5. Trách nhiệm, phối hợp và báo cáo', [
    'Thực hiện nhiệm vụ trung thực, đầy đủ, kịp thời; không bỏ qua, sửa sai lệch hoặc che giấu vi phạm dữ liệu.',
    'Chịu trách nhiệm về việc ghi nhận, báo cáo và theo dõi xử lý trong phạm vi được giao; không chịu thay trách nhiệm pháp luật của các chủ thể khác.',
    'Điều hành vận tải chịu trách nhiệm phối hợp bố trí xe/lái xe, lịch vận hành và quyết định điều hành thuộc thẩm quyền.',
    'Phòng kỹ thuật/đơn vị phụ trách xe chịu trách nhiệm kiểm tra, sửa chữa, bảo dưỡng và xác nhận tình trạng kỹ thuật.',
    'Lái xe chịu trách nhiệm kiểm tra phương tiện trước khi khởi hành, chấp hành pháp luật, nội quy, thời gian lái xe, hành trình, tốc độ, sử dụng thiết bị theo quy định và báo cáo sự cố.',
    'Giám sát an toàn báo cáo: (a) ngay khi có sự cố/nguy cơ nghiêm trọng; (b) cuối ngày theo mẫu; (c) tuần/tháng hoặc theo yêu cầu lãnh đạo.']],
];
const GS_PL7: string[][] = [
  ['Trước khi giao chuyến', 'Rà soát điều kiện xe/lái xe, dữ liệu cảnh báo, lịch lái và nghỉ, phối hợp điều hành', 'Checklist trước chuyến; ghi nhận cảnh báo'],
  ['Trong hành trình', 'Theo dõi dữ liệu; cảnh báo; phối hợp xử lý bất thường; ghi nhận sự cố', 'Sổ giám sát; log cảnh báo'],
  ['Kết thúc chuyến/ca', 'Tổng hợp quãng đường, vi phạm, thiết bị, sự cố; phối hợp bảo dưỡng', 'Báo cáo cuối ca/ngày'],
  ['Hằng tuần', 'Rà soát vi phạm tái diễn, tồn đọng và khắc phục; trao đổi điều hành', 'Bảng tổng hợp tuần'],
  ['Hằng tháng', 'Thống kê tai nạn/sự cố, phân tích, đề xuất, tập huấn, rà soát hồ sơ', 'Báo cáo tháng'],
  ['Quý/năm hoặc theo yêu cầu', 'Đánh giá xu hướng, phương án sự cố, tập huấn, rà soát quy trình và hồ sơ', 'Báo cáo/biên bản đánh giá'],
];
const GS_PL8: string[][] = [
  ['Quyết định giao nhiệm vụ, phân công và cập nhật', 'Công ty', 'Theo quy định'],
  ['Checklist kiểm tra trước chuyến / hồ sơ xác nhận', 'Giám sát/điều hành', 'Theo quy định áp dụng'],
  ['Dữ liệu, báo cáo giám sát; bảng cảnh báo/vi phạm', 'Giám sát an toàn', 'Tối thiểu 03 năm khi thuộc hồ sơ Điều 11'],
  ['Biên bản xác minh, xử lý và khắc phục', 'Giám sát/nhân sự', 'Theo quy định áp dụng'],
  ['Báo cáo sự cố, tai nạn và đánh giá rút kinh nghiệm', 'Công ty', 'Theo quy định áp dụng'],
  ['Hồ sơ tập huấn nghiệp vụ vận tải, phổ biến nội quy', 'Nhân sự/giám sát', 'Theo quy định áp dụng'],
  ['Hồ sơ bảo dưỡng, sửa chữa, theo dõi quãng đường', 'Kỹ thuật', 'Theo quy định áp dụng'],
];
const tb = (head: string[], rows: string[][]) => { const b = 'border:1px solid #000;padding:3px 6px;font-size:12pt;vertical-align:top';
  return `<table style="width:100%;border-collapse:collapse;margin:4px 0"><tr>${head.map((h) => `<th style="${b};background:#e2e8f0">${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td style="${b}">${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`; };
/** Các khối nội dung (để tự chia trang A4). */
export function giamSatBlocks(number: string, signed: string, title: string, c: Content, x: DocCtx): string[] {
  const e = x.person, ong = e?.gender === 'Nữ' ? 'bà' : 'ông', hl = c.hieu_luc || signed, tu = c.thoi_han_tu || hl, CO = (x.company.name || 'Công ty').toUpperCase();
  const B: string[] = [];
  B.push(`${head(x, number, signed, c.noi)}<h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">QUYẾT ĐỊNH</h2><div style="text-align:center;font-weight:bold">${esc(title)}</div>
    <div style="text-align:center;font-style:italic;margin-bottom:8px">(Áp dụng cho đơn vị kinh doanh vận tải bằng xe ô tô)</div><div style="text-align:center;font-weight:bold;margin-bottom:8px">GIÁM ĐỐC ${esc(CO)}</div>`);
  B.push(`<div style="font-style:italic"><div>Căn cứ Luật Đường bộ số 35/2024/QH15 ngày 27 tháng 06 năm 2024;</div><div>Căn cứ Luật Trật tự, an toàn giao thông đường bộ số 36/2024/QH15 ngày 27 tháng 06 năm 2024;</div>
    <div>Căn cứ Nghị định số 158/2024/NĐ-CP ngày 18 tháng 12 năm 2024 của Chính phủ quy định về hoạt động vận tải đường bộ, được sửa đổi, bổ sung và hợp nhất tại Văn bản hợp nhất số 58/VBHN-BXD ngày 02 tháng 07 năm 2026;</div>
    <div>Căn cứ quy định pháp luật hiện hành, nhu cầu tổ chức quản lý và bảo đảm an toàn trong hoạt động vận tải của Công ty.</div></div>
    <div style="text-align:center;font-weight:bold;margin:12px 0 6px">QUYẾT ĐỊNH:</div>`);
  B.push(`<p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 1. Giao nhiệm vụ và thông tin người được giao</b></p>
    <p style="margin:8px 0 8px 18px">Giao ${ong}: ${dots(e?.name, 40)}</p><p style="margin:8px 0 8px 18px">Chức danh/chức vụ: ${dots(e?.job, 40)}</p>
    <p style="margin:8px 0 8px 18px">Bộ phận: ${dots(e?.dept, 40)}</p><p style="margin:8px 0 8px 18px">Thời hạn thực hiện: kể từ ngày ${dd(tu)} cho đến khi có quyết định thay thế hoặc điều chỉnh.</p>
    <p style="margin:8px 0 8px 18px">Phạm vi: toàn bộ xe, lái xe, chuyến vận chuyển và hoạt động vận tải thuộc phạm vi quản lý của Công ty; thực hiện phối hợp với điều hành, nhân sự, kỹ thuật, dịch vụ khách hàng và các bộ phận liên quan.</p>`);
  for (const [h, items] of GS_DIEU) {
    B.push(`<p style="margin:8px 0">${h.startsWith('#') ? `<b><i>${esc(h.slice(1))}</i></b>` : `<b>${esc(h)}</b>`}</p>`);
    items.forEach((t) => B.push(`<p style="margin:8px 0 8px 18px">- ${esc(t)}</p>`));
  }
  B.push(`<p style="margin:8px 0;text-indent:1.27cm;text-align:justify"><b>Điều 6. Hiệu lực và tổ chức thực hiện</b></p><p style="margin:8px 0 8px 18px">Quyết định có hiệu lực từ ngày ${dd(hl)}. Các bộ phận, cá nhân liên quan và ${ong} ${dots(e?.name, 20)} chịu trách nhiệm thực hiện.</p>`);
  B.push(`<table style="width:100%;border-collapse:collapse;margin-top:14px"><tr><td style="width:34%;vertical-align:top"><span style="font-size:12pt"><b><i>Nơi nhận:</i></b></span>${lines(c.noi_nhan).map((l) => `<br><span style="font-size:11pt">${esc(l)}</span>`).join('')}</td>
    <td style="width:30%;text-align:center;vertical-align:top"><b>NGƯỜI ĐƯỢC GIAO NHIỆM VỤ</b><br><i style="font-size:12pt">(Ký xác nhận)</i><div style="height:96px"></div><b>${esc(e?.name ?? '')}</b></td>
    ${docSign(x, esc(x.title.toUpperCase()), 36)}</tr></table>`);
  B.push(`<h3 style="margin:18px 0 4px;font-size:13pt">PHỤ LỤC 7 – LỊCH CÔNG VIỆC GỢI Ý CHO GIÁM SÁT AN TOÀN</h3>${tb(['Thời điểm', 'Việc thực hiện', 'Hồ sơ / đầu ra'], GS_PL7)}`);
  B.push(`<h3 style="margin:14px 0 4px;font-size:13pt">PHỤ LỤC 8 – DANH MỤC HỒ SƠ LƯU TRỮ</h3>${tb(['STT', 'Hồ sơ', 'Người/bộ phận lưu', 'Thời gian lưu'], GS_PL8.map((r, i) => [String(i + 1), ...r]))}
    <p style="margin:8px 0;font-size:12pt"><i>Lưu ý: Văn bản hợp nhất 58/VBHN-BXD nêu thời gian lưu trữ tối thiểu 03 năm đối với các hồ sơ, sổ sách được dẫn chiếu tại khoản 9 Điều 11; cần xác định đúng loại hồ sơ thuộc phạm vi này. Không dùng bảng này để rút ngắn thời hạn lưu trữ khác do pháp luật quy định.</i></p>
    <p style="margin:8px 0;font-size:12pt">Hồ sơ lưu tự động trên phần mềm: <b>Lưu trữ hồ sơ › Năm › An toàn giao thông</b> (Quyết định giao nhiệm vụ, Checklist trước chuyến, Sổ giám sát hằng ngày, Biên bản xác minh, Sự cố khẩn cấp, Báo cáo tuần / tháng / năm).</p>`);
  B.push(`<h3 style="margin:14px 0 4px;font-size:13pt">PHỤ LỤC 9 – CĂN CỨ VÀ LƯU Ý KHI ÁP DỤNG</h3>
    <p style="margin:8px 0">Căn cứ trọng tâm: Điều 11 Văn bản hợp nhất số 58/VBHN-BXD ngày 02 tháng 07 năm 2026 của Bộ Xây dựng, hợp nhất Nghị định số 158/2024/NĐ-CP và nội dung sửa đổi, bổ sung tại Nghị định số 218/2026/NĐ-CP.</p>
    <p style="margin:8px 0">Điều 11 tập trung yêu cầu đơn vị kinh doanh vận tải có bộ phận quản lý an toàn; nhân sự theo dõi, giám sát xe và lái xe; giao nhiệm vụ; rà soát dữ liệu trước chuyến; tiếp nhận phản ánh; phối hợp bố trí lái xe bảo đảm thời gian lái và nghỉ; giám sát trong hành trình; thống kê, báo cáo sau chuyến/ca; nhiệm vụ định kỳ tháng, quý, năm và lưu trữ.</p>
    <p style="margin:8px 0">Tài liệu này là mẫu quản trị nội bộ, không phải biểu mẫu bắt buộc của cơ quan nhà nước. Công ty cần điều chỉnh tên chức danh, phạm vi xe, loại hình vận tải, phân quyền, quy chế xử lý và quy trình ứng phó sự cố phù hợp thực tế; đối chiếu văn bản pháp luật chính thức khi ký ban hành.</p>`);
  return B;
}

/** Hợp đồng thuê bãi đậu xe: nhà xe là bên thuê (Bên B) hoặc bên cho thuê (Bên A); bên kia nhập tay, để trống thì in dòng chấm. */
function baiXeBlocks(number: string, signed: string, c: Content, x: DocCtx): string[] {
  const P = (t: string) => `<p style="margin:8px 0">${t}</p>`;
  const H = (t: string) => `<p style="margin:8px 0"><b>${t}</b></p>`;
  const v = (k: string, n = 30) => dots(c[k], n);
  const gia = Number(String(c.gia ?? '').replace(/\D/g, '')) || 0;
  const giaTxt = gia ? `<b>${money(gia)} đồng/tháng</b> (Bằng chữ: <i>${esc(moneyWords(gia))}/tháng</i>)` : '................................ đồng/tháng';
  const me = `${P(`Tên đơn vị: <b>${esc(x.company.name.toUpperCase())}</b>`)}${P(`Địa chỉ: ${dots(x.company.address, 40)}`)}${P(`Mã số thuế: ${dots(x.tax, 14)} &nbsp; Điện thoại: ${dots(x.phone, 12)}`)}
    ${P(`Người đại diện: <b>${esc(x.boss.gdName || '........')}</b> &nbsp; Chức vụ: ${esc(x.title)}`)}${P(`Tài khoản: ${dots(x.bank, 30)}`)}`;
  const other = `${P(`Tên đơn vị / cá nhân: ${c.ben_ten ? `<b>${esc(c.ben_ten.toUpperCase())}</b>` : '.'.repeat(40)}`)}${P(`Địa chỉ: ${v('ben_dia_chi', 40)}`)}
    ${P(`Mã số thuế / Số CCCD: ${v('ben_mst', 14)} &nbsp; Điện thoại: ${v('ben_dt', 12)}`)}${P(`Người đại diện: ${v('ben_dai_dien', 24)} &nbsp; Chức vụ: ${v('ben_chuc_vu', 14)}`)}${P(`Tài khoản: ${v('ben_tk', 30)}`)}`;
  const weLease = c.vai_tro !== 'cho_thue';   // nhà xe đi thuê → nhà xe là Bên B
  const A = weLease ? other : me, B = weLease ? me : other;
  const xe = lines(c.so_xe);
  const blank = (title: string) => `<td style="width:50%;text-align:center;vertical-align:top"><b>${title}</b><br><i style="font-size:12pt">(Ký, ghi rõ họ tên, đóng dấu nếu có)</i><div style="height:96px"></div><b>${esc(c.ben_dai_dien ?? '')}</b></td>`;
  const sA = weLease ? blank('ĐẠI DIỆN BÊN A') : bossCol(x.boss, 'ĐẠI DIỆN BÊN A', 50);
  const sB = weLease ? bossCol(x.boss, 'ĐẠI DIỆN BÊN B', 50) : blank('ĐẠI DIỆN BÊN B');
  return [
    `${quocHieuBlock(c.noi || '', dm(signed))}
     <h2 style="text-align:center;margin:14px 0 6px;font-size:14pt">HỢP ĐỒNG THUÊ BÃI ĐẬU XE</h2><div style="text-align:center;margin-bottom:8px">Số: ${esc(number)}</div>
     <div style="font-style:italic"><div>Căn cứ Bộ luật Dân sự số 91/2015/QH13 ngày 24 tháng 11 năm 2015;</div><div>Căn cứ Luật Thương mại số 36/2005/QH11 ngày 14 tháng 06 năm 2005;</div>
       <div>Căn cứ nhu cầu và khả năng của hai bên.</div></div>`,
    P(`Hôm nay, ${dm(signed)}, tại ${esc(c.noi || '.....')}, chúng tôi gồm:`),
    H('BÊN CHO THUÊ (Sau đây gọi tắt là Bên A):') + A,
    H('BÊN THUÊ (Sau đây gọi tắt là Bên B):') + B,
    P('Hai bên thống nhất ký kết hợp đồng thuê bãi đậu xe với các điều khoản sau:'),
    H('Điều 1. Đối tượng hợp đồng') + P(`1. Bên A đồng ý cho Bên B thuê mặt bằng bãi đậu xe tại: ${v('bai_dia_chi', 50)}.`)
      + P(`2. Diện tích / số chỗ đậu: ${v('bai_quy_mo', 30)}.`)
      + P(`3. Mục đích sử dụng: đậu, đỗ xe ô tô kinh doanh vận tải của Bên B${xe.length ? `, gồm các xe: <b>${xe.map(esc).join(', ')}</b>` : ''}.`),
    H('Điều 2. Giá thuê và phương thức thanh toán') + P(`1. Giá thuê: ${giaTxt}.`) + P(`2. ${esc(c.thanh_toan || 'Phương thức thanh toán: ........................')}`)
      + P('3. Giá thuê chưa bao gồm chi phí điện, nước, vệ sinh phát sinh riêng (nếu có) do hai bên thỏa thuận.'),
    H('Điều 3. Thời hạn hợp đồng') + P(`Hợp đồng có hiệu lực từ ngày ${dd(c.tu_ngay || signed)} đến ngày ${dd(c.den_ngay)}. Hết hạn, nếu hai bên có nhu cầu thì gia hạn hoặc ký hợp đồng mới.`),
    H('Điều 4. Quyền và nghĩa vụ của Bên A') + P('1. Bàn giao mặt bằng bãi đậu xe đúng vị trí, diện tích, thời gian đã thỏa thuận; bảo đảm Bên B sử dụng ổn định trong thời hạn hợp đồng.')
      + P('2. Bảo đảm bãi đậu xe đủ điều kiện về phòng cháy, chữa cháy và cứu nạn, cứu hộ theo quy định; có lối ra vào, chiếu sáng phù hợp.')
      + P('3. Nhận đủ tiền thuê theo Điều 2; thông báo trước cho Bên B khi có thay đổi ảnh hưởng đến việc sử dụng bãi.'),
    H('Điều 5. Quyền và nghĩa vụ của Bên B') + P('1. Sử dụng bãi đúng mục đích; chấp hành nội quy bãi, quy định về phòng cháy, chữa cháy, vệ sinh môi trường và an ninh trật tự.')
      + P('2. Thanh toán tiền thuê đầy đủ, đúng hạn theo Điều 2.')
      + P('3. Tự quản lý tài sản, phương tiện của mình trừ khi hai bên có thỏa thuận khác; không cho bên thứ ba thuê lại khi chưa có sự đồng ý của Bên A.')
      + P('4. Bồi thường thiệt hại do lỗi của mình gây ra cho mặt bằng, công trình của Bên A.'),
    H('Điều 6. Chấm dứt hợp đồng') + P('1. Hợp đồng chấm dứt khi hết thời hạn mà không gia hạn, hoặc hai bên thỏa thuận chấm dứt trước thời hạn.')
      + P('2. Bên muốn chấm dứt trước thời hạn phải thông báo bằng văn bản cho bên kia ít nhất 30 ngày; bên vi phạm nghĩa vụ gây thiệt hại thì phải bồi thường theo quy định pháp luật.'),
    H('Điều 7. Điều khoản chung') + (c.khac?.trim() ? lines(c.khac).map((l) => P(esc(l))).join('') : '')
      + P('1. Hai bên cam kết thực hiện đúng các điều khoản của hợp đồng. Mọi sửa đổi, bổ sung phải lập thành văn bản có chữ ký của hai bên.')
      + P('2. Tranh chấp phát sinh được giải quyết trên tinh thần thương lượng; không thương lượng được thì đưa ra Tòa án có thẩm quyền giải quyết.')
      + P('3. Hợp đồng lập thành 02 bản có giá trị pháp lý như nhau, mỗi bên giữ 01 bản.'),
    `<table style="width:100%;border-collapse:collapse;margin-top:14px"><tr>${sA}${sB}</tr></table>`,
  ];
}
