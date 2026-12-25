# Quy tắc văn bản và chứng từ TMS
**Mã quy tắc:** TMS-DOC-BASELINE-01  
**Nguồn tóm tắt:** Nghị định 30/2020/NĐ-CP về công tác văn thư, bản PDF do chủ đầu tư cung cấp (76 trang).  
**Module sở hữu:** M06 – Văn bản và hồ sơ.  
**Phạm vi dùng chéo:** Mọi module TMS khi tạo, nhập, đọc/OCR, in, xuất, ký, gửi, sao, lưu hoặc tra cứu văn bản/chứng từ; M09 khi AI xử lý các tác vụ này.

> Đây là quy tắc nghiệp vụ nội bộ được tóm tắt từ tài liệu nguồn, không thay thế việc xác minh văn bản pháp luật còn hiệu lực, văn bản sửa đổi/bổ sung, quy định chuyên ngành hoặc tư vấn pháp lý. Điều 2 Nghị định 30/2020/NĐ-CP quy định phạm vi áp dụng trực tiếp; không mặc định mọi chứng từ thương mại/nội bộ của mọi doanh nghiệp đều phải trình bày y nguyên như văn bản hành chính nhà nước.

## 1. Quy tắc tải có điều kiện cho AI agent

Chỉ đọc toàn bộ tài liệu này khi nhiệm vụ có ít nhất một dấu hiệu:
- Thay đổi M06: màn hình Văn bản, Lưu trữ hồ sơ, Scan/OCR, tài liệu, biểu mẫu, in/xuất PDF/DOCX, metadata hoặc lưu trữ.
- Module khác tạo/nhập/in/xuất/ký/đính kèm/chuyển giao/tra cứu chứng từ, hồ sơ hoặc văn bản.
- M09 xây dựng/sửa AI đọc giấy tờ, phân loại tài liệu, trích xuất dữ liệu, sinh văn bản, kiểm tra thể thức hoặc hỏi đáp trên hồ sơ.
- Sửa schema/API/RPC/Edge Function/permission ảnh hưởng trực tiếp các luồng trên.

Không đọc tài liệu này cho công việc không liên quan đến văn bản/chứng từ. Khi chỉ sửa một module không sở hữu văn bản nhưng có thao tác chứng từ, chỉ đọc các mục cần dùng và các quy tắc bảo mật/metadata liên quan; không kéo toàn bộ M06 vào kiểm thử nếu không có dependency thực tế.

## 2. Phân loại tài liệu trước khi xử lý

Không dùng một mẫu chung cho tất cả. Trước khi tạo hoặc đọc tài liệu, xác định đúng loại:
1. **Văn bản hành chính:** nghị quyết, quyết định, chỉ thị, quy chế, quy định, thông báo, hướng dẫn, chương trình, kế hoạch, phương án, đề án/dự án, báo cáo, biên bản, tờ trình, hợp đồng, công điện, bản ghi nhớ, bản thỏa thuận, giấy ủy quyền, giấy mời, giấy giới thiệu, giấy nghỉ phép, phiếu gửi/chuyển/báo và các loại nêu tại Điều 7, Phụ lục III.
2. **Chứng từ nghiệp vụ vận tải/kinh doanh:** vé, phiếu gửi hàng, hợp đồng vận chuyển, phiếu thu/chi, biên nhận, lệnh vận chuyển, biên bản giao nhận, phiếu sửa chữa/nhiên liệu và biểu mẫu nghiệp vụ khác. Dùng mẫu nghiệp vụ đã được duyệt; chỉ áp dụng cấu phần của văn bản hành chính khi loại tài liệu/đơn vị phát hành yêu cầu.
3. **Hồ sơ/tài liệu đính kèm:** ảnh scan, PDF/DOCX, giấy tờ phương tiện/nhân sự, hóa đơn, tài liệu bên ngoài. Giữ bản gốc, nguồn, thời điểm nhận, liên kết hồ sơ và metadata.
4. **Bản sao:** sao y, sao lục, trích sao; phải ghi đúng hình thức sao và giữ liên kết đến bản nguồn.

Mỗi loại tài liệu phải có document profile riêng: mục đích, mẫu, trường bắt buộc, quy tắc đánh số, người có thẩm quyền, chữ ký, nơi nhận, trạng thái, thời hạn lưu và quyền truy cập. Không suy ra loại tài liệu chỉ từ tên file.

## 3. Thể thức văn bản hành chính – áp dụng đúng đối tượng

Theo Điều 8–9 và Phụ lục I của tài liệu nguồn, văn bản hành chính có các thành phần chính:
- Quốc hiệu, Tiêu ngữ.
- Tên cơ quan/tổ chức ban hành.
- Số, ký hiệu.
- Địa danh, ngày tháng năm ban hành.
- Tên loại và trích yếu nội dung.
- Nội dung.
- Chức vụ, họ tên, chữ ký người có thẩm quyền.
- Dấu hoặc chữ ký số của cơ quan/tổ chức.
- Nơi nhận.

Thành phần bổ sung khi cần: phụ lục; dấu chỉ độ mật/mức độ khẩn; chỉ dẫn phạm vi lưu hành; ký hiệu người soạn thảo và số lượng bản phát hành; địa chỉ, email, website, điện thoại, fax. Chỉ hiển thị thành phần phù hợp loại văn bản; không tạo nội dung giả để lấp chỗ trống.

### Quy cách trình bày hành chính trong Phụ lục I
- Khổ A4 (210 × 297 mm), thường trình bày theo chiều dài.
- Lề: trên/dưới 20–25 mm; trái 30–35 mm; phải 15–20 mm.
- Times New Roman, Unicode theo TCVN 6909:2001, màu đen.
- Cỡ chữ nội dung thường 13–14; thành phần khác theo bảng mẫu/loại thành phần ở Phụ lục I.
- Đánh số trang bằng chữ số Ả Rập, bắt đầu từ 1; không hiển thị số ở trang đầu.
- Bố cục phần/chương/mục/điều/khoản/điểm theo đúng thứ bậc; giữ cấu trúc và đánh số nhất quán.
- Quốc hiệu, Tiêu ngữ, cơ quan, số/ký hiệu, ngày tháng, tên loại, trích yếu, chữ ký, dấu và nơi nhận phải đặt đúng vị trí theo sơ đồ và mẫu của Phụ lục I.

Các thông số trên là profile cho văn bản hành chính theo Nghị định; không ép vé nhiệt, phiếu gửi hàng, hóa đơn hoặc biểu mẫu nghiệp vụ lên khổ A4/Times New Roman nếu profile chuyên ngành/thiết bị của chúng khác.

## 4. Nội dung, căn cứ và chữ ký

- Nội dung phải đúng chức năng, nhiệm vụ, thẩm quyền, mục đích và sự việc; bố cục rõ ràng, có căn cứ khi cần.
- Khi viện dẫn lần đầu, ghi đủ tên loại, số/ký hiệu, thời gian ban hành, cơ quan ban hành và trích yếu theo yêu cầu của Phụ lục I; các lần sau có thể rút gọn theo quy tắc nguồn.
- Chỉ người có thẩm quyền hoặc người được ủy quyền hợp lệ mới được ký. Phải thể hiện đúng quyền hạn/chức vụ và họ tên; không tự điền tên/chức danh người ký.
- Chữ ký số của người có thẩm quyền và chữ ký số cơ quan/tổ chức phải được kiểm tra theo quy định áp dụng. Theo Điều 5, văn bản điện tử được ký số hợp lệ có giá trị pháp lý như bản gốc giấy.
- Không tạo ảnh chữ ký, con dấu, chữ ký số, dấu đến, dấu mật hoặc dấu khẩn giả. Nếu app chưa tích hợp chữ ký số/con dấu hợp lệ, thể hiện trạng thái “chưa ký/chưa phát hành”, không mô phỏng là đã ký.
- Độ mật và mức độ khẩn là metadata/nhãn có thẩm quyền; chỉ đặt khi người có thẩm quyền xác định. Không tự phân loại “Mật/Tối mật/Tuyệt mật”, “Hỏa tốc/Thượng khẩn/Khẩn”.

## 5. Đánh số, phát hành và quản lý vòng đời

### Văn bản đi
Quy trình Điều 14–19: cấp số và ngày; đăng ký; nhân bản/đóng dấu hoặc ký số; phát hành và theo dõi chuyển phát; lưu bản đi.
- Số văn bản lấy theo trình tự đăng ký trong năm; thống nhất giấy/điện tử theo sổ và quy tắc của cơ quan.
- Không tự sinh số phát hành chính thức khi chưa có cơ chế cấp số/đăng ký của tenant. Bản nháp phải phân biệt với văn bản đã ban hành.
- Ghi nhận ngày phát hành, người ký, nơi nhận, số lượng, phương thức gửi, thời điểm gửi và trạng thái chuyển phát.
- Sai sót sau phát hành phải xử lý bằng văn bản sửa đổi/thay thế/đính chính/thu hồi phù hợp; không âm thầm sửa bản đã phát hành. Giữ lịch sử và phiên bản.

### Văn bản đến
Quy trình Điều 20–24: tiếp nhận; đăng ký; trình/chuyển giao; giải quyết và theo dõi/đôn đốc.
- Ghi nhận nguồn gửi, ngày nhận, số đến, số/ký hiệu văn bản, ngày văn bản, cơ quan ban hành, trích yếu, mức khẩn/mật nếu có, người/đơn vị nhận và tệp đính kèm.
- Kiểm tra tính xác thực, toàn vẹn, tình trạng tệp và nơi nhận; tài liệu sai/không hợp lệ/bất thường phải chuyển xử lý, không coi là đã đăng ký hợp lệ.
- Theo dõi người chủ trì, đơn vị phối hợp, ý kiến chỉ đạo, hạn xử lý, trạng thái, lịch sử chuyển giao và kết quả giải quyết.
- Văn bản khẩn phải được ưu tiên theo quy trình được cấu hình.

## 6. Sao văn bản và số hóa

Theo Điều 25–27 và Phụ lục I:
- Phân biệt đúng **sao y**, **sao lục**, **trích sao**; không gắn nhãn sao nếu chưa thực hiện đúng quy trình.
- Bản sao được lập đúng thể thức/kỹ thuật theo mẫu; chỉ chủ thể có thẩm quyền mới quyết định sao.
- Bản sao điện tử theo Phụ lục I: PDF phiên bản 1.4 trở lên, ảnh màu, độ phân giải tối thiểu 200 dpi, tỷ lệ số hóa 100%; thực hiện chữ ký số cơ quan/tổ chức theo quy định.
- Lưu bản nguồn, bản số hóa, loại bản sao, người thực hiện, thời điểm, kết quả kiểm tra và quan hệ nguồn–bản sao.
- Không tự cắt bỏ trang, phụ lục, mặt sau có nội dung, dấu hoặc chữ ký. Nếu scan thiếu/mờ/lệch/trùng trang, phải cảnh báo và yêu cầu xử lý.

## 7. Lập hồ sơ, thời hạn lưu và bàn giao

Theo Điều 28–31, Phụ lục V:
- Hồ sơ phản ánh đúng chức năng/nhiệm vụ; tài liệu trong một hồ sơ phải liên quan chặt chẽ đến cùng công việc/vụ việc và phản ánh trình tự giải quyết.
- Danh mục hồ sơ gồm đề mục, số/ký hiệu hồ sơ, tiêu đề hồ sơ, thời hạn bảo quản và người lập.
- Thu thập/cập nhật đầy đủ văn bản, tài liệu và dữ liệu phát sinh; tránh thiếu, trùng, bản nháp không cần thiết.
- Kết thúc hồ sơ khi công việc hoàn tất; rà soát thành phần, loại bản trùng/bản nháp, hoàn thiện tiêu đề, số/ký hiệu và thời hạn bảo quản.
- Thời hạn nộp lưu theo Điều 30 của nguồn: hồ sơ/tài liệu xây dựng cơ bản trong 03 tháng kể từ ngày công trình được quyết toán; hồ sơ/tài liệu khác trong 01 năm kể từ ngày công việc kết thúc. Phải cấu hình theo loại hồ sơ và kiểm tra quy định chuyên ngành hiện hành trước khi áp dụng.
- Khi bàn giao, lập biên bản, danh mục/mục lục, số lượng hồ sơ/tệp, tình trạng và chữ ký bên giao/nhận.
- Không tự đặt thời hạn bảo quản pháp lý nếu chưa có căn cứ. Cho phép trạng thái “chưa xác định/cần xác minh”.

## 8. Yêu cầu hệ thống tài liệu điện tử

Phụ lục VI yêu cầu hệ thống hỗ trợ tối thiểu các nhóm năng lực:
- Tạo/chuyển đổi định dạng văn bản; đính kèm; cấp mã định danh; hiển thị mức khẩn; cấp số theo thứ tự/thời gian; thông báo nhận và trạng thái xử lý.
- Quản lý quyền truy cập theo hồ sơ/văn bản; xác thực, tin cậy, toàn vẹn, khả năng truy cập và sử dụng; kiểm tra/xác minh khi có yêu cầu.
- Liên kết văn bản, hồ sơ và metadata; hỗ trợ tìm kiếm, thống kê, xuất dữ liệu và lịch sử truy cập.
- Lưu lịch sử xử lý: ý kiến chỉ đạo, phân phối, dự thảo, góp ý, phê duyệt, chữ ký, phát hành, thu hồi và các tác động lên văn bản.
- Bảo quản theo thời hạn; sao lưu/khôi phục; chống thay đổi trái phép; lưu dữ liệu metadata và mối liên kết.
- Thu hồi phải khóa/ngăn sử dụng bản đã thu hồi theo thẩm quyền, nhưng vẫn lưu dấu vết quá trình thu hồi.

### Metadata chuẩn tham chiếu
Các bảng ở Phụ lục VI nêu nhóm trường:
- Văn bản đi/đến: mã hồ sơ, mã cơ quan, năm hồ sơ, số/ký hiệu hồ sơ, thứ tự văn bản, loại văn bản, số, ký hiệu, ngày văn bản, cơ quan ban hành, trích yếu, ngôn ngữ, số trang, ghi chú, người ký/chức vụ, nơi nhận; văn bản đến thêm ngày đến, số đến, ý kiến phân phối/trạng thái xử lý và hạn giải quyết; văn bản đi có số lượng phát hành và hạn trả lời.
- Hồ sơ: mã hồ sơ, mã cơ quan, năm hình thành, số/ký hiệu, tiêu đề, thời hạn bảo quản, chế độ sử dụng, người lập, ngôn ngữ, ngày bắt đầu/kết thúc, tổng số văn bản/trang và ghi chú.
- Khi triển khai DB/API, dùng tên trường/kiểu dữ liệu phù hợp schema hiện hành; không bắt buộc dùng nguyên tên tiếng Anh trong phụ lục nếu gây phá vỡ hợp đồng hiện có. Phải lưu được ý nghĩa và tính toàn vẹn dữ liệu.

## 9. Quy tắc bắt buộc cho AI đọc/OCR/sinh chứng từ

1. Chỉ trích xuất thông tin nhìn thấy/đọc được từ tài liệu hoặc nguồn được phép. Không suy diễn số văn bản, ngày, tên, số tiền, biển số, người ký, cơ quan, chữ ký, dấu, nội dung bị che hoặc trang bị thiếu.
2. Mỗi trường trích xuất phải có giá trị, nguồn/trang/vùng bằng chứng và mức tin cậy; trường không chắc chắn để null/“cần xác minh”, không tự điền.
3. Phân biệt dữ liệu gốc, dữ liệu OCR, dữ liệu người dùng xác nhận và dữ liệu AI đề xuất. Không ghi đè bản gốc bằng kết quả OCR/AI.
4. Nếu nhiều trường xung đột (ví dụ số/ngày trên trang đầu khác phụ lục), đánh dấu xung đột và yêu cầu người có thẩm quyền xác nhận; không tự chọn một giá trị.
5. Không tự tạo văn bản đã ban hành, số đăng ký, trạng thái đã ký/đóng dấu/đã gửi/đã nhận hoặc kết quả nghiệp vụ nếu chưa có hành động/hệ thống xác nhận.
6. Khi sinh bản nháp, gắn trạng thái **DỰ THẢO – CHỜ KIỂM TRA/PHÊ DUYỆT**; chỉ phát hành sau bước duyệt và ký đúng quyền.
7. Giữ nguyên ngôn ngữ, số liệu, đơn vị, dấu âm, ngày tháng và nội dung pháp lý nguồn. Không tự sửa nội dung gốc; đề xuất sửa phải thể hiện riêng.
8. Khi tài liệu có thông tin cá nhân, giấy tờ định danh, tài chính hoặc dữ liệu nhạy cảm, chỉ xử lý theo quyền tối thiểu; không đưa nội dung nhạy cảm vào log, prompt không cần thiết, dữ liệu huấn luyện hoặc tenant khác.
9. Mọi thao tác tạo/sửa/xóa, xác nhận OCR, duyệt, ký, phát hành, thu hồi, sao và tải xuống phải có phân quyền, audit trail và tenant isolation.
10. AI chỉ hỗ trợ; người có thẩm quyền chịu trách nhiệm kiểm tra và quyết định. Không tuyên bố “đúng pháp luật/đã xác thực” chỉ dựa trên OCR hoặc hình thức tài liệu.

## 10. Nguyên tắc kỹ thuật cho mọi module TMS

- Tách **document type/profile**, **business data**, **render template**, **workflow state** và **archive metadata**; không nhúng quy tắc của một loại chứng từ vào component dùng chung cho mọi loại.
- Mỗi tài liệu có ID ổn định, tenant_id, loại, phiên bản, trạng thái, nguồn, created_at/issued_at/received_at phù hợp, người tạo/duyệt/ký, liên kết hồ sơ và audit history.
- Bản đã phát hành/ký là bất biến về nội dung; thay đổi tạo phiên bản/văn bản thay thế/đính chính theo quy trình. Không hard-delete tài liệu có giá trị chứng cứ hoặc lịch sử nghiệp vụ; dùng thu hồi/void/archive có lý do và audit.
- Kiểm soát tenant ở backend/database bằng RLS/RBAC; không tin tenant_id từ client. Không chia sẻ tệp, OCR, prompt context hoặc kết quả AI giữa tenant.
- File gốc và file xuất phải có checksum/metadata phù hợp; kiểm tra loại tệp, kích thước, virus/malware nếu pipeline hỗ trợ; quyền tải xuống phải giống quyền xem.
- UI phải phân biệt rõ: nháp, chờ duyệt, đã duyệt, đã ký, đã phát hành, đã gửi, đã nhận, đã xử lý, bị thu hồi/lưu trữ. Không dùng một nhãn “hoàn tất” cho mọi trạng thái.
- Mẫu in phải có phiên bản; kiểm tra xem trước và đối chiếu nội dung dữ liệu trước khi phát hành. Không để CSS/UI làm thay đổi số tiền, ngày, dấu âm, mã hoặc nội dung pháp lý.
- Kiểm thử theo loại tài liệu: trường bắt buộc, định dạng, đánh số, render/in, trang/phụ lục, chữ ký, OCR uncertainty, quyền tenant, lịch sử sửa, phát hành/thu hồi, lưu trữ/khôi phục.

## 11. Danh mục mẫu/đối chiếu trong tài liệu nguồn

- Phụ lục I: thể thức, kỹ thuật trình bày văn bản hành chính và bản sao.
- Phụ lục II: viết hoa trong văn bản hành chính.
- Phụ lục III: chữ viết tắt tên loại văn bản và các mẫu nghị quyết, quyết định, văn bản có tên loại, công văn, công điện, giấy mời, giấy giới thiệu, biên bản, giấy nghỉ phép, phụ lục và bản sao.
- Phụ lục IV: sổ đăng ký văn bản đi/đến, bì văn bản, sổ gửi bưu điện, sổ sử dụng bản lưu, dấu đến và phiếu giải quyết/theo dõi văn bản đến.
- Phụ lục V: danh mục hồ sơ, mục lục hồ sơ/tài liệu và biên bản giao nhận.
- Phụ lục VI: yêu cầu hệ thống quản lý tài liệu điện tử và chuẩn thông tin đầu vào.

## 12. Checklist trước khi hoàn thành thay đổi liên quan

- [ ] Đã phân loại đúng loại tài liệu và profile áp dụng.
- [ ] Không áp thể thức văn bản hành chính lên chứng từ nghiệp vụ không thuộc loại đó.
- [ ] Đủ trường bắt buộc; số/ngày/người ký/nơi nhận không bị AI tự bịa.
- [ ] Đúng thẩm quyền, trạng thái nháp/duyệt/ký/phát hành và lịch sử.
- [ ] Đúng định dạng, mẫu in, phụ lục, số trang và chữ ký/dấu hợp lệ nếu áp dụng.
- [ ] OCR có nguồn bằng chứng, độ tin cậy, xử lý null/xung đột/thiếu trang.
- [ ] Tenant isolation, quyền xem/tải/sửa/ký và audit trail được kiểm tra.
- [ ] Liên kết hồ sơ, thời hạn bảo quản, bàn giao/thu hồi/khôi phục được xử lý.
- [ ] Đã kiểm tra đúng module owner và dependency thực tế; không chạy test không liên quan.

## 13. Điều khoản nguồn và giới hạn

Tóm tắt này phản ánh nội dung Nghị định 30/2020/NĐ-CP trong bản PDF được cung cấp. Các điều, phụ lục được dùng làm căn cứ nội dung chính: Điều 2–5 (phạm vi, khái niệm, nguyên tắc, giá trị văn bản điện tử); Điều 7–13 (loại, thể thức, trình bày, soạn thảo, duyệt, kiểm tra, ký); Điều 14–27 (quản lý văn bản đi/đến và sao); Điều 28–33 (lập hồ sơ, nộp lưu, con dấu/thiết bị lưu khóa bí mật); Phụ lục I–VI.

Không suy diễn tài liệu này là danh mục đầy đủ mọi luật áp dụng cho vận tải, kế toán, hóa đơn, lao động, thuế, bảo vệ dữ liệu cá nhân hoặc chứng từ chuyên ngành. Trước khi ban hành mẫu có tuyên bố tuân thủ pháp luật, phải xác minh văn bản hiện hành và quy định chuyên ngành tương ứng.
