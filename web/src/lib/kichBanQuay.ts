// Kịch bản hội thoại tại quầy vé / tổng đài: nhân viên bán vé và hành khách đi tuyến cố định.
// Ví dụ tuyến Biên Hòa – Vũng Tàu (giờ 09:00 và 09:30 có trong lịch chạy). Thay tên điểm và giá theo thực tế nhà xe.

export type Line = { speaker: 'Nhân viên' | 'Khách' | ''; text: string; action: string };
export interface Part { caption?: string; rows: Line[] }
export interface Scenario { title: string; summary: string; parts: Part[] }

export const KICH_BAN_QUAY: Scenario[] = [
  {
    title: 'Tình huống 1: Đặt vé khứ hồi cho gia đình',
    summary: 'Khách đặt khứ hồi cho 3 người, hỏi kỹ điểm đón trung chuyển và chỗ ngồi.',
    parts: [{
      rows: [
        { speaker: 'Nhân viên', text: 'Dạ em chào chị ạ, chị cần đi tuyến nào và đi mấy người ạ?', action: 'Mỉm cười, giữ giao tiếp bằng mắt, chờ khách nói hết.' },
        { speaker: 'Khách', text: 'Chị đi Biên Hòa – Vũng Tàu, sáng mai, 2 lớn và 1 bé, mua khứ hồi luôn.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ được ạ. Chị đi chuyến mấy giờ là hợp với gia đình mình ạ? Bên em có các chuyến từ 5 giờ sáng đến 6 giờ chiều.', action: 'Mở màn hình lịch chạy, đọc đúng giờ, không bịa giờ.' },
        { speaker: 'Khách', text: 'Khoảng 9 giờ, con chị còn nhỏ, chị muốn đi giờ không quá sớm.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ chuyến 9 giờ sáng còn chỗ ạ. Cho em hỏi chị có muốn ngồi cạnh nhau cả nhà không ạ? Bé nhà chị có cần ngồi gần người lớn không ạ?', action: 'Hỏi rõ nhu cầu chỗ ngồi, nói nhỏ nhẹ, không gây áp lực.' },
        { speaker: 'Khách', text: 'Dạ có, chị muốn 3 người ngồi gần nhau, nếu được thì ghế cạnh cửa sổ cho bé.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em xem sơ đồ ghế: 3 chỗ liền nhau ở hàng giữa, em giữ cho gia đình mình nhé. Chị cho em xin số điện thoại để nhà xe liên lạc khi có thay đổi ạ.', action: 'Chỉ vào sơ đồ ghế trên màn hình để khách cùng xem.' },
        { speaker: 'Khách', text: 'Số chị là 09xx xxx xxx. Chị hỏi thêm, có đón được ở điểm trung chuyển không? Nhà chị ở xa bến.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ được ạ. Nhà xe có điểm đón trung chuyển, chị cho em biết khu vực nhà chị gần tuyến nào, em kiểm tra giúp chị ạ. Em ghi điểm đón vào vé để tài xế đón đúng chỗ ạ.', action: 'Hỏi cụ thể địa điểm đón, xác nhận lại giờ đón trước khi bán vé.' },
        { speaker: 'Khách', text: 'Nhà chị ở gần ngã tư đường lớn, có thể đón ở đó không?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em ghi "đón tại ngã tư" và giờ đón dự kiến. Chị đón trước giờ xe chạy ít nhất 15 phút. Chị kiểm tra lại giúp em tên và số điện thoại trên vé nhé.', action: 'Đọc lại từng dòng: họ tên, số điện thoại, điểm đón, giờ đón.' },
        { speaker: 'Khách', text: 'Ừ đúng rồi. Còn chuyến về thì sao?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ chuyến về từ Vũng Tàu lúc 16 giờ, chị muốn về chuyến này không ạ? Em giữ luôn 3 chỗ, và điểm trả về là bến Biên Hòa hay chỗ khác ạ?', action: 'Đề nghị giữ luôn chiều về để khách không phải quay lại quầy.' },
        { speaker: 'Khách', text: 'Về bến Biên Hòa là được.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ tổng cộng là vé khứ hồi 3 khách, em in vé và đọc lại giúp chị. Chị thanh toán tiền mặt hay chuyển khoản ạ? Cảm ơn chị đã tin tưởng nhà xe, chúc gia đình mình một chuyến đi vui vẻ ạ!', action: 'Đưa vé, nhắc khách cầm vé khi lên xe, tiễn khách bằng nụ cười.' },
      ],
    }],
  },
  {
    title: 'Tình huống 2: Chuyến đã hết vé, chuyển sang chuyến sau 30 phút',
    summary: 'Chuyến 9 giờ hết chỗ, nhân viên đề nghị chuyến 9 giờ 30 cho khách đang gấp.',
    parts: [{
      rows: [
        { speaker: 'Khách', text: 'Cho anh 1 vé đi Vũng Tàu chuyến 9 giờ sáng nay.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ anh chờ em chút. Dạ chuyến 9 giờ hiện đã hết chỗ ạ, em rất tiếc.', action: 'Kiểm tra hệ thống trước khi trả lời, nói xin lỗi chân thành.' },
        { speaker: 'Khách', text: 'Hết rồi à? Anh có việc lúc 11 giờ ở Vũng Tàu, phải đi cho kịp.', action: 'Khách có vẻ sốt ruột.' },
        { speaker: 'Nhân viên', text: 'Dạ em hiểu việc của anh gấp, anh đừng lo. Chuyến 9 giờ 30 hiện vẫn còn chỗ, xe cũng xuất bến 30 phút sau, thời gian đến Vũng Tàu vẫn kịp trước 11 giờ ạ. Anh đi chuyến này được không ạ?', action: 'Đưa ra phương án cụ thể, nói thời gian rõ ràng, không nói "chắc chắn".' },
        { speaker: 'Khách', text: 'Chuyến 9 giờ 30 đến Vũng Tàu lúc mấy giờ?', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ khoảng 10 giờ 30 đến nơi, còn cách 11 giờ khoảng 30 phút ạ. Em nói trước là thời gian đi có thể thay đổi theo giao thông, anh chủ động đi sớm một chút sẽ an toàn hơn ạ.', action: 'Nói thật về rủi ro giao thông, không hứa chắc chắn.' },
        { speaker: 'Khách', text: 'Ừ, vậy cho anh chuyến 9 giờ 30.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em đổi sang chuyến 9 giờ 30 cho anh. Anh cho em xin họ tên và số điện thoại để in vé ạ. Anh có muốn xuống xe ở địa điểm nào không, hay đi đến bến Vũng Tàu luôn ạ?', action: 'Làm nhanh, giữ bình tĩnh, không để khách chờ lâu.' },
        { speaker: 'Khách', text: 'Đến bến Vũng Tàu luôn. Cảm ơn em.', action: '' },
        { speaker: 'Nhân viên', text: 'Dạ em in vé cho anh rồi ạ. Anh có thể lên xe lúc 9 giờ 15 để chọn chỗ, xe xuất bến đúng 9 giờ 30 ạ. Chúc anh đi thuận lợi!', action: 'Đưa vé, nói rõ giờ lên xe, tiễn khách.' },
      ],
    }],
  },
  {
    title: 'Tình huống 3: Khách đến trễ hoặc đổi giờ sát giờ xuất bến',
    summary: 'Khách đến bến sát giờ xe chạy, hoặc xin đổi chuyến khi xe đã đóng cửa.',
    parts: [
      {
        caption: 'Khách đến bến kịp lúc xe còn chờ',
        rows: [
          { speaker: 'Khách', text: 'Chị ơi, chị có vé 13 giờ đi Vũng Tàu, tên Mai. Xe còn chờ chị không?', action: 'Khách thở gấp, có vẻ lo.' },
          { speaker: 'Nhân viên', text: 'Dạ chị bình tĩnh, cho em kiểm tra vé với ạ. Chuyến 13 giờ sắp xuất bến rồi, chị đi ngay ra cửa số 2 giúp em, em báo tài xế chờ thêm chị ạ.', action: 'Giữ bình tĩnh, nói ngắn gọn, chỉ đường cụ thể.' },
          { speaker: 'Khách', text: 'Dạ chị đi ngay.', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ chị lên xe nhanh, cho em xin vé để em đối chiếu ạ. Chị có đồ mang theo không ạ?', action: 'Xác nhận vé và chỗ ngồi, hỏi đồ mang theo để tránh thất lạc.' },
        ],
      },
      {
        caption: 'Khi xe đã đóng cửa và không thể chờ',
        rows: [
          { speaker: 'Nhân viên', text: 'Dạ em rất tiếc, xe 13 giờ đã đóng cửa và xuất bến rồi chị ạ. Chị có muốn đổi sang chuyến 13 giờ 30 không ạ? Em kiểm tra còn chỗ không.', action: 'Thông báo rõ ràng, không đổ lỗi cho khách, đưa ngay phương án.' },
          { speaker: 'Khách', text: 'Chị muốn đổi sang 13 giờ 30. Vậy có mất phí không?', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ đổi chuyến trong cùng ngày, chị vui lòng để em kiểm tra quy định đổi vé cụ thể của nhà xe trên hệ thống ạ. Em đổi sang 13 giờ 30 cho chị, chị giữ giúp em vé cũ.', action: 'Không tự quyết mức phí, kiểm tra quy định đúng với nhà xe, không hứa miễn phí nếu chưa chắc.' },
          { speaker: 'Khách', text: 'Cảm ơn em.', action: '' },
          { speaker: 'Nhân viên', text: 'Dạ em in vé mới cho chị, chị lên xe lúc 13 giờ 15 để kịp chọn chỗ ạ. Chúc chị đi thuận lợi!', action: 'Đưa vé mới, dặn giờ lên xe, tiễn khách.' },
        ],
      },
    ],
  },
];
