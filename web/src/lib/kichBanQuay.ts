// Kịch bản phục vụ tại quầy: nhân viên bán vé và hành khách đi tuyến cố định.
// Số liệu theo lịch mẫu của tuyến Biên Hòa – Vũng Tàu: mỗi giờ một chuyến, từ 5 giờ đến 18 giờ, cả hai chiều, đi khoảng 3 tiếng.
// Kịch bản thay đổi theo từng nhà xe: sửa giờ, thời gian đi và lời thoại ở đây.
// Thêm tình huống: thêm một phần tử vào KICH_BAN_QUAY (có hội thoại và chuyển động).

export type Speaker = 'Nhân viên' | 'Khách';
export interface Line { speaker: Speaker | ''; text: string; action: string }
export interface Part { caption?: string; rows: Line[] }
export interface MotionStep { time: string; text: string; tone: 'ok' | 'warn' | 'info' }
export interface Motion {
  trip: { from: string; to: string; depart: string; arrive: string };
  steps: MotionStep[];
}
export interface Scenario { id: string; title: string; summary: string; parts: Part[]; motion: Motion }

export const KICH_BAN_QUAY: Scenario[] = [
  {
    id: 'khu-hoi-gia-dinh',
    title: 'Tình huống 1: Đặt vé khứ hồi cho gia đình',
    summary: 'Khách đặt khứ hồi cho 3 người, hỏi kỹ điểm đón trung chuyển và chỗ ngồi.',
    parts: [{
      rows: [
        { speaker: 'Nhân viên', text: 'Dạ em chào chị ạ, chị cần đi tuyến nào và đi mấy người ạ?', action: 'Mỉm cười, giữ giao tiếp bằng mắt.' },
        { speaker: 'Khách', text: 'Chị đi Biên Hòa – Vũng Tàu, mai đi, 2 lớn và 1 bé, mua khứ hồi luôn.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ được ạ. Bên em mỗi giờ có một chuyến, từ 5 giờ sáng đến 18 giờ, cả hai chiều. Đi khoảng 3 tiếng là tới ạ. Chị muốn đi khoảng mấy giờ ạ?', action: 'Đọc đúng lịch trên màn hình, không đoán giờ.' },
        { speaker: 'Khách', text: 'Khoảng 9 giờ, con chị còn nhỏ nên chị không muốn đi quá sớm.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ chuyến 9 giờ sáng còn chỗ, dự kiến tới Vũng Tàu khoảng 12 giờ trưa ạ. Chị muốn cả nhà ngồi cạnh nhau không ạ? Bé có cần ngồi gần người lớn không?', action: 'Hỏi nhu cầu chỗ ngồi, nói nhẹ nhàng.' },
        { speaker: 'Khách', text: 'Dạ có, 3 người ngồi gần nhau, nếu được thì cho bé ngồi cạnh cửa sổ.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em xem sơ đồ ghế: 3 chỗ liền nhau ở hàng giữa, em giữ cho gia đình mình nhé. Chị cho em xin số điện thoại để nhà xe liên lạc khi có thay đổi ạ.', action: 'Chỉ vào sơ đồ ghế để khách cùng xem.' },
        { speaker: 'Khách', text: 'Số chị là 09xx xxx xxx. Nhà chị ở xa bến, có đón ở điểm trung chuyển được không?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ được ạ. Chị cho em biết nhà chị gần tuyến nào, em kiểm tra điểm đón trung chuyển giúp chị. Em ghi điểm đón và giờ đón dự kiến vào vé để tài xế đón đúng chỗ ạ.', action: 'Xác nhận điểm đón và giờ đón trước khi bán vé.' },
        { speaker: 'Khách', text: 'Nhà chị ở gần ngã tư đường lớn, đón ở đó được không?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em ghi "đón tại ngã tư", giờ đón trước giờ xe chạy ít nhất 15 phút. Chị kiểm tra giúp em tên và số điện thoại trên vé nhé.', action: 'Đọc lại từng dòng trên vé.' },
        { speaker: 'Khách', text: 'Ừ đúng rồi. Còn chuyến về thì sao?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ chuyến về 16 giờ từ Vũng Tàu, dự kiến về tới bến Biên Hòa khoảng 19 giờ. Em giữ luôn 3 chỗ cho chiều về nhé ạ?', action: 'Đề nghị giữ luôn chiều về để khách không phải quay lại quầy.' },
        { speaker: 'Khách', text: 'Về bến Biên Hòa là được.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ tổng cộng là vé khứ hồi 3 khách. Em in vé và đọc lại giúp chị. Chị thanh toán tiền mặt hay chuyển khoản ạ? Cảm ơn chị, chúc gia đình mình đi vui vẻ ạ!', action: 'Đưa vé, nhắc khách cầm vé khi lên xe.' },
      ],
    }],
    motion: {
      trip: { from: 'Biên Hòa', to: 'Vũng Tàu', depart: '09:00', arrive: '12:00' },
      steps: [
        { time: '09:00', text: 'Chuyến 9 giờ còn chỗ, khách chọn 3 ghế liền nhau', tone: 'ok' },
        { time: '12:00', text: 'Tới Vũng Tàu, điểm đón trung chuyển đã ghi trên vé', tone: 'info' },
        { time: '16:00', text: 'Chuyến về từ Vũng Tàu đã giữ 3 chỗ', tone: 'ok' },
        { time: '19:00', text: 'Về tới bến Biên Hòa', tone: 'info' },
      ],
    },
  },
  {
    id: 'het-ve-chuyen-ke-tiep',
    title: 'Tình huống 2: Chuyến 9 giờ hết vé, khách cần tới Vũng Tàu trước 13 giờ 30',
    summary: 'Chuyến 9 giờ hết chỗ, chuyến kế tiếp là 10 giờ, dự kiến tới khoảng 13 giờ.',
    parts: [{
      rows: [
        { speaker: 'Khách', text: 'Cho anh 1 vé đi Vũng Tàu chuyến 9 giờ sáng nay.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ anh chờ em chút. Dạ chuyến 9 giờ hiện đã hết chỗ ạ, em rất tiếc.', action: 'Kiểm tra hệ thống trước khi trả lời, xin lỗi chân thành.' },
        { speaker: 'Khách', text: 'Hết rồi à? Anh có hẹn ở Vũng Tàu lúc 13 giờ 30, phải đi cho kịp.', action: 'Khách sốt ruột.' },
        { speaker: 'Nhân viên', text: 'Dạ em hiểu anh đang gấp. Chuyến kế tiếp là 10 giờ, còn chỗ, dự kiến tới Vũng Tàu khoảng 13 giờ, sớm hơn hẹn của anh khoảng nửa tiếng ạ. Anh đi chuyến này được không ạ?', action: 'Nói rõ giờ đến dự kiến, không hứa chắc chắn.' },
        { speaker: 'Khách', text: 'Vậy 13 giờ mà lỡ kẹt xe thì sao?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em nói thật với anh là đường có thể đông, thời gian đi có thể thay đổi. Anh chủ động báo khách hàng của anh trước để an toàn hơn ạ.', action: 'Không hứa thời gian tuyệt đối, nói rõ rủi ro.' },
        { speaker: 'Khách', text: 'Ừ, cho anh chuyến 10 giờ.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em đổi sang chuyến 10 giờ cho anh. Anh cho em xin họ tên và số điện thoại để in vé ạ. Anh xuống bến Vũng Tàu luôn ạ?', action: 'Làm nhanh, giữ bình tĩnh.' },
        { speaker: 'Khách', text: 'Đến bến Vũng Tàu luôn. Cảm ơn em.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em in vé rồi ạ. Anh lên xe trước 10 giờ 10 để chọn chỗ nhé. Chúc anh đi thuận lợi!', action: 'Đưa vé, dặn giờ lên xe.' },
      ],
    }],
    motion: {
      trip: { from: 'Biên Hòa', to: 'Vũng Tàu', depart: '10:00', arrive: '13:00' },
      steps: [
        { time: '09:00', text: 'Chuyến 9 giờ hết chỗ', tone: 'warn' },
        { time: '10:00', text: 'Chuyến thay thế còn chỗ, khách lên xe', tone: 'ok' },
        { time: '13:00', text: 'Tới Vũng Tàu, kịp hẹn 13 giờ 30', tone: 'info' },
      ],
    },
  },
  {
    id: 'tre-chuyen',
    title: 'Tình huống 3: Khách đến trễ chuyến 13 giờ',
    summary: 'Khách đến bến lúc 13 giờ 5, xe đã đóng cửa. Chuyển sang chuyến 14 giờ, cách 1 tiếng.',
    parts: [
      {
        caption: 'Khách đến bến kịp lúc xe còn chờ',
        rows: [
          { speaker: 'Khách', text: 'Chị ơi, chị có vé 13 giờ đi Vũng Tàu, tên Mai. Xe còn chờ chị không?', action: 'Khách thở gấp, lo lắng.' },
          { speaker: 'Nhân viên', text: 'Dạ chị bình tĩnh, cho em kiểm tra vé với ạ. Chuyến 13 giờ sắp xuất bến rồi, chị đi ngay ra cửa số 2 giúp em, em báo tài xế chờ thêm chị ạ.', action: 'Giữ bình tĩnh, nói ngắn gọn, chỉ đường cụ thể.' },
          { speaker: 'Khách', text: 'Dạ chị đi ngay.', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ chị lên xe nhanh, cho em xin vé để em đối chiếu ạ. Chị có đồ mang theo không ạ?', action: 'Xác nhận vé và chỗ ngồi, hỏi đồ mang theo để tránh thất lạc.' },
        ],
      },
      {
        caption: 'Khi xe đã đóng cửa và không thể chờ',
        rows: [
          { speaker: 'Nhân viên', text: 'Dạ em rất tiếc chị, xe 13 giờ đã đóng cửa và xuất bến rồi ạ. Em kiểm tra ngay cho chị nhé.', action: 'Xin lỗi ngắn gọn, không đổ lỗi cho khách.' },
          { speaker: 'Khách', text: 'Vậy giờ sao? Chị phải đi hôm nay.', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ chị có thể đổi sang chuyến 14 giờ, cách 1 tiếng, dự kiến tới Vũng Tàu khoảng 17 giờ ạ. Chị đổi chuyến không ạ?', action: 'Đưa phương án cụ thể ngay tại quầy.' },
          { speaker: 'Khách', text: 'Vậy có mất phí không?', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ em cần kiểm tra quy định đổi vé của nhà xe trên hệ thống trước khi trả lời chị ạ. Chị đợi em một chút.', action: 'Không tự quyết mức phí, không hứa miễn phí khi chưa chắc.' },
          { speaker: 'Nhân viên', text: 'Dạ theo quy định hiện hành, chị đổi vé trước giờ xe chạy và được đổi chuyến cùng ngày. Em đổi sang 14 giờ cho chị, chị giữ giúp em vé cũ.', action: 'Chỉ nói đúng theo quy định đã kiểm tra.' },
          { speaker: 'Khách', text: 'Cảm ơn em.', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ em in vé mới cho chị. Chị lên xe trước 14 giờ 10 để kịp chọn chỗ ạ. Chúc chị đi thuận lợi!', action: 'Đưa vé mới, dặn giờ lên xe, tiễn khách.' },
        ],
      },
    ],
    motion: {
      trip: { from: 'Biên Hòa', to: 'Vũng Tàu', depart: '14:00', arrive: '17:00' },
      steps: [
        { time: '13:00', text: 'Xe đóng cửa và xuất bến, khách đến bến lúc 13 giờ 5', tone: 'warn' },
        { time: '14:00', text: 'Đổi sang chuyến 14 giờ, cách 1 tiếng', tone: 'ok' },
        { time: '17:00', text: 'Tới Vũng Tàu', tone: 'info' },
      ],
    },
  },
];
