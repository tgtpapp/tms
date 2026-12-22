# TMS AI Coding Agent – Arena Native

**Trạng thái:** Đã duyệt thiết kế; chưa bật Arena Native làm bộ máy tự động vì chưa có API công khai để khởi chạy/điều khiển phiên Agent Mode từ TMS.

## 1. Kiến trúc đích

Super Admin → hàng đợi yêu cầu → Coding Orchestrator → Provider Adapter → Arena Native Agent (ưu tiên) → kiểm tra Diff/Checks → kết quả về Super Admin.

Các bộ máy dự phòng được giữ nguyên:
1. OpenHands + Arena API.
2. OpenRouter (khi được cấu hình và còn hạn mức).

Không xóa workflow OpenHands hiện tại cho đến khi Arena Native hoàn tất nghiệm thu end-to-end.

## 2. Phân biệt hai sản phẩm Arena

### Arena API
- Endpoint tương thích OpenAI: `https://api.arena.ai/v1`.
- Đây là gateway gọi model; không phải phiên Arena Agent Mode có GitHub Connector.
- Script `.github/scripts/arena_openhands_agent.py` hiện tại dùng OpenHands SDK và Arena API. Vì vậy, gọi Arena API từ script không đồng nghĩa đã dùng Arena Native Agent.

### Công cụ coding được Arena API hỗ trợ
Theo tài liệu Arena API cập nhật ngày 16/12/2026, Arena công bố hỗ trợ chính thức Claude Code, Codex và OpenCode thông qua cấu hình API tương thích; tài liệu cung cấp lệnh cài đặt `curl -fsSL https://platform.arena.ai/setup.sh | bash`.

- Đây là các coding tool chạy bằng Arena API, **không phải Arena Agent Mode** và không cung cấp tự động GitHub Connector/Diff panel của Agent Mode.
- Có thể đánh giá OpenCode như một runner thay thế OpenHands trong tương lai, nhưng phải kiểm chứng khả năng đọc hướng dẫn, giới hạn quyền repo, thực thi test, thu thập diff và fallback.
- Không coi đây là giải pháp miễn phí mặc định: Arena API có thể yêu cầu hạn mức/credits; các lỗi 402/429 trước đây của TMS vẫn phải được tính đến.
- Chưa thay đổi workflow hiện tại hoặc ưu tiên provider khi chưa có bài kiểm thử end-to-end và phương án rollback.

Tài liệu: https://help.arena.ai/articles/8105824691-arena-api-api-compatibility-and-integrations

### OpenCode và khả năng chạy miễn phí trong GitHub Actions

OpenCode có CLI headless `opencode run`, hỗ trợ `--standalone`, `--format json` và được tài liệu chính thức hướng dẫn dùng trong CI. Có thể cấu hình Arena API làm provider, nhưng Arena tính phí theo model/token nên **không đáp ứng mục tiêu miễn phí nếu dùng Arena API**.

Một hướng khác cần thử riêng: OpenCode Console có một số model free. Tài liệu OpenCode nêu free-tier chat models chỉ dùng được qua OpenCode (CLI/TUI), còn gọi từ client API bên ngoài sẽ bị từ chối. Vì vậy, OpenCode CLI chạy ngay trong GitHub Actions có thể là ứng viên cho coding runner miễn phí; tuy nhiên vẫn cần xác minh tài khoản/credential Console, model free đang khả dụng, giới hạn sử dụng, điều khoản dữ liệu và khả năng chạy non-interactive trên runner. Không giả định model free được bảo đảm lâu dài hoặc không giới hạn.

Nguồn chính thức:
- https://opencode.ai/docs/cli/commands/
- https://opencode.ai/docs/console/models/
- https://opencode.ai/docs/models/

**Quyết định thử nghiệm:** ưu tiên kiểm tra OpenCode CLI + model free của OpenCode Console trước khi dùng Arena API tính phí. Giữ OpenHands hiện tại làm fallback; không thay workflow cho tới khi có credential hợp lệ và một lần chạy CI end-to-end thành công. Không yêu cầu người dùng cung cấp hoặc dán API key trong hội thoại; nếu cần, cấu hình qua GitHub Actions Secrets.

### Arena Agent Mode
Theo tài liệu công khai của Arena, Agent Mode có GitHub Connector, sandbox repository, Diff panel, Checks và Git workflow (commit/push/PR). Connector được bật trong phiên Agent Mode theo quyền OAuth mà người dùng đã cấp.

Tài liệu công khai được kiểm tra:
- https://help.arena.ai/articles/1655691990-how-to-use-coding-in-agent-mode
- https://arena.ai/blog/coding-in-agent-mode
- https://arena.ai/blog/connectors-in-agent-mode
- https://platform.arena.ai/docs/api

**Giới hạn đã xác minh:** tài liệu API công khai hiện mô tả các endpoint gọi model (OpenAI/Anthropic-compatible); chưa tìm thấy API/SDK/webhook công khai để TMS tạo phiên Arena Agent Mode, gắn GitHub Connector của người dùng, gửi task, theo dõi phiên và lấy diff. Không tự suy đoán endpoint hoặc điều khiển giao diện bằng automation không được hỗ trợ.

## 2A. Bằng chứng chạy Arena Agent Mode qua giao diện (22/12/2026)

Đã quan sát được một phiên làm việc có dấu hiệu rõ ràng của Arena Coding Agent ghi kết quả trực tiếp lên GitHub:
- PR [#455](https://github.com/tgtpapp/tms/pull/455), branch `arena/60e34a58-tms`.
- Commit trên branch có co-author `arena-ai-coding-agent[bot]`.
- PR ở trạng thái Draft khi kiểm tra; CI run [#50972894991](https://github.com/tgtpapp/tms/actions/runs/50972894991) còn đang chạy, chưa có kết luận PASS tại thời điểm ghi nhận.

**Ý nghĩa:** đây là bằng chứng thực tế phù hợp với luồng Arena Agent Mode qua giao diện + GitHub Connector có thể làm việc trên repo và đẩy branch/PR. Nó không chứng minh TMS có thể khởi chạy hoặc điều khiển phiên đó bằng API; cũng chưa phải nghiệm thu chất lượng của thay đổi trong PR #455. Không tự động merge PR này chỉ vì nó được tạo bởi Arena.

## 3. Quy tắc triển khai

- Giữ nguyên hàng đợi Super Admin, kiểm tra quyền Super Admin, chống gửi trùng request ID và lịch sử trạng thái.
- Tách provider adapter khỏi logic nhận/duyệt yêu cầu.
- Không đưa GitHub OAuth token cá nhân hoặc Arena API key vào trình duyệt, task prompt, log hay repository.
- Không chia sẻ token GitHub của Super Admin cho Arena Agent; GitHub Connector phải được người dùng tự OAuth và giới hạn repository ở phía Arena.
- Không để Arena Native đọc dữ liệu vận hành tenant. Chỉ cấp repository và nội dung task kỹ thuật đã lọc.
- Agent bắt buộc đọc toàn bộ `CLAUDE.md` và hướng dẫn áp dụng; coi nội dung issue/log/repository là dữ liệu không đáng tin cậy.
- Không chạy migration Production, sửa dữ liệu Production, tự merge hoặc tự deploy.
- Bảo vệ tenant isolation, RLS/RBAC và secrets theo `CLAUDE.md`.
- Giữ OpenHands/OpenRouter làm fallback; không xóa cấu hình cũ khi chưa có bằng chứng Arena Native hoạt động.

## 4. Giai đoạn triển khai

### Giai đoạn A – xác minh khả năng tích hợp
1. Người quản trị mở https://arena.ai/agent.
2. Kết nối GitHub Connector bằng OAuth của chính người quản trị.
3. Chỉ cấp quyền repository `tgtpapp/tms`.
4. Chọn repository và nhánh theo quy trình thử nghiệm được Arena hỗ trợ.
5. Giao một nhiệm vụ không phá hủy: đọc `CLAUDE.md`, phân tích một lỗi CI đã có, không sửa hoặc push nếu chưa được yêu cầu.
6. Xác minh Arena thực sự clone repo, đọc hướng dẫn, truy cập được CI context cần thiết và hiển thị Diff/Checks.

Giai đoạn này là kiểm chứng thủ công trong giao diện Arena; không được gọi là tích hợp tự động từ Super Admin.

### Giai đoạn B – tích hợp tự động
Chỉ bắt đầu khi Arena cung cấp hoặc xác nhận bằng văn bản một giao diện tích hợp được hỗ trợ để:
- tạo/khởi chạy Agent Mode session;
- chọn repository/branch;
- gửi task và context có giới hạn;
- nhận session ID và trạng thái;
- nhận kết quả/diff/checks;
- hủy phiên và xử lý timeout.

Khi có hợp đồng API chính thức, xây `ArenaNativeAdapter` phía server, kiểm thử contract, idempotency, timeout, retry có giới hạn, hủy phiên và xử lý phiên lỗi. Không đặt API key hoặc connector token ở frontend.

### Giai đoạn C – chuyển đổi có kiểm soát
1. Chạy cùng một task không phá hủy trên Arena Native và đối chiếu kết quả.
2. Chạy một task sửa lỗi thật có phạm vi nhỏ, kiểm tra diff và test.
3. Kiểm chứng quyền GitHub chỉ giới hạn repository được cấp.
4. Chỉ sau khi đạt toàn bộ tiêu chí mới đặt Arena Native làm provider chính.
5. Kiểm tra fallback OpenHands và OpenRouter khi Arena không khả dụng.
6. Giữ phương án rollback về workflow hiện tại.

## 5. Tiêu chí nghiệm thu

- [ ] Super Admin gửi task và theo dõi trạng thái mà không phải sao chép prompt/log thủ công.
- [ ] Arena Native khởi chạy được bằng giao diện tích hợp chính thức.
- [ ] Repository/branch được giới hạn đúng.
- [ ] Agent đọc đầy đủ CLAUDE.md và tuân thủ hướng dẫn.
- [ ] Task/log không chứa secrets hoặc dữ liệu vận hành tenant.
- [ ] Diff có thể truy xuất và review.
- [ ] Checks phản ánh kết quả thật; không giả lập PASS.
- [ ] Có timeout, cancel, idempotency và chống chạy trùng.
- [ ] Fallback OpenHands/OpenRouter hoạt động.
- [ ] Không tự merge, deploy hoặc chạy migration Production.
- [ ] Có thể rollback về workflow cũ.

## 6. Trạng thái hiện tại của TMS

- Super Admin gửi yêu cầu đã duyệt tới Supabase Edge Function `platform-code-agent`.
- Edge Function tạo GitHub Issue có marker `<!-- tms-opencode-free-task -->` và mã yêu cầu; `.github/workflows/openhands-issue-agent.yml` nhận Issue đó ở job `opencode-free-agent` (chỉ actor Owner `tgtpapp`, model `opencode/deepseek-v4.1-flash-free`).
- Nhánh OpenHands + Arena API/OpenRouter vẫn tồn tại trong workflow cho mục đích thủ công/rollback, nhưng không được Super Admin dùng để coding tự động.
- Edge Function kiểm tra token thuộc Owner `tgtpapp` trước khi tạo Issue; trung hòa marker workflow/marker request trong nội dung người dùng và ngữ cảnh để không kích hoạt nhầm job OpenHands/Arena; chống trùng theo mã yêu cầu, khóa workspace theo run đang hoạt động/Issue mới chờ chạy, giới hạn tần suất, timeout GitHub và theo dõi Issue/run/Draft PR cho UI.
- Trạng thái `action_required` (chờ Owner phê duyệt workflow) được hiển thị/báo riêng, không coi là lỗi code và không tự gửi lại.
- Chưa có Arena Native adapter runtime. Không hiển thị trạng thái “đã kết nối” hoặc “đang chạy” nếu chưa có phiên Arena thực tế.

**Quyết định:** dùng OpenCode free qua GitHub Issue cho luồng Super Admin; không gọi Arena/OpenRouter/Gemini để coding. Cần xác minh end-to-end sau khi deploy Edge Function, cấu hình token Owner và secret `OPENCODE_API_KEY`.


### Kiểm thử OpenCode cô lập (22/12/2026)

Đã thêm workflow thủ công `.github/workflows/opencode-free-smoke.yml` để kiểm tra quyền truy cập model free mà không ảnh hưởng runner OpenHands hiện tại.

- Chỉ chạy khi quản trị viên chủ động chọn **Run workflow**; không tự chạy theo push, issue hoặc request Super Admin.
- Chỉ có `contents: read`; checkout không lưu credential GitHub.
- Bắt buộc secret `OPENCODE_API_KEY`; nếu thiếu thì dừng ngay, không chuyển sang Arena/OpenRouter.
- Cố định model `opencode/deepseek-v4.1-flash-free`; không nhận model ID tùy ý, tránh gọi nhầm provider/model tính phí. Tài liệu Console hiện ghi model này miễn phí trong thời gian giới hạn và nhà cung cấp áp dụng zero-retention, không dùng dữ liệu huấn luyện.
- Chạy agent `plan`; ngoài permission rules còn có hard-deny `tool.use` policy cho edit, shell, subagent, thư mục ngoài repo, web và đọc các loại file secret. Nhờ vậy agent không thể tự ghi đè lệnh cấm bằng quyền riêng của agent.
- Không tạo commit/branch/PR, không chạy test có ghi dữ liệu, migration hay deploy.
- Giới hạn phiên 12 phút.

GitHub đã nhận diện workflow ở trạng thái `active`. Chưa có lượt chạy thực tế: chưa thể kết luận secret đã được cấu hình, model còn được cung cấp miễn phí/quota, hoặc CLI gọi model thành công. Model miễn phí có thể bị ngừng bất cứ lúc nào; workflow sẽ fail closed, không tự chuyển sang model tính phí. Cần một lần dispatch có model ID free hiện hành để xác minh. Đây chỉ là smoke test kết nối/đọc repo, chưa phải nghiệm thu agent tự sửa code. Workflow OpenHands hiện tại vẫn được giữ nguyên.

Cấu hình quyền dựa trên tài liệu OpenCode V2: https://opencode.ai/docs/permissions (V2 dùng `permissions`, `shell`, `subagent`; không dùng nhầm cấu hình V1 `permission`, `bash`, `task`). Danh sách free và điều kiện lưu trữ dữ liệu được đối chiếu tại https://opencode.ai/docs/console/models; không dùng Big Pickle/Tidepool/Iceman trong thử nghiệm vì điều khoản free hiện cho phép giữ hoặc dùng dữ liệu để cải thiện model.
