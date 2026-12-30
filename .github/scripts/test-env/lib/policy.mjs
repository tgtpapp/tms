// Project policy contract for the reusable TMS test environment.
// The canonical rules remain in CLAUDE.md, AGENTS.md and the module registry.
// This module makes those sources mandatory inputs to every environment run.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const POLICY_VERSION = 'tms-project-policy-v5';

// Vòng lặp sửa lỗi là hợp đồng bắt buộc cho agent/worker và người vận hành.
// Đây là quy trình điều phối; CLI kiểm tra và công bố hợp đồng, không tự cấp
// quyền ghi mã nguồn hoặc tự triển khai Production.
export const REPAIR_LOOP = Object.freeze({
  name: 'TMS A-to-Z Repair Loop',
  version: 2,
  steps: [
    'READ_POLICY: đọc toàn văn CLAUDE.md, AGENTS.md, MODULE-REGISTRY.md, TEST_ENVIRONMENT.md và hướng dẫn module trước khi làm',
    'SCAN_A_TO_Z: quét toàn bộ phạm vi module được giao, đối chiếu registry và acceptance criteria',
    'CLASSIFY: phân loại từng phát hiện theo module, mức độ, tầng lỗi và dependency',
    'ROOT_CAUSE: truy nguyên nguyên nhân gốc bằng log, code, dữ liệu test và bằng chứng tái hiện',
    'FIX: sửa nguyên nhân gốc trong đúng ownership/scope; không sửa lan ngoài phạm vi',
    'RETEST_A_TO_Z: chạy lại toàn bộ bộ test A→Z bắt buộc của module bị ảnh hưởng',
    'VERIFY_REGRESSION: chạy lại test phụ thuộc/shared scope khi thay đổi có thể ảnh hưởng chúng',
    'EVIDENCE: ghi PASS/FAIL/NOT RUN cho từng tiêu chí cùng log, commit và lý do',
    'ITERATE: còn lỗi thì quay lại CLASSIFY/ROOT_CAUSE/FIX/RETEST; chỉ thoát khi PASS hoặc BLOCKED',
    'CONTINUE_OR_CHECKPOINT: không báo cáo vụn vặt hoặc tự dừng; tiếp tục khi còn bước khả thi, lưu checkpoint và resume khi chạm giới hạn'
  ],
  rules: [
    'Không đọc/sửa source, chạy lệnh hoặc giao worker trước khi hoàn tất read-set bắt buộc; ghi read-set, app/module scope và tier test dự kiến trước source edit đầu tiên.',
    'Một worker/repair branch mặc định chỉ sở hữu một module; 2–3 module chỉ khi có dependency chứng minh được; trên 3 module phải xin chủ đầu tư duyệt.',
    'Quét và nghiệm thu tuần tự từng module; module chưa PASS không được tuyên bố hoàn tất.',
    'KHÓA PASS: phần đã sửa và kiểm thử PASS phải được giữ nguyên; không tự ý sửa, viết lại, refactor hoặc tối ưu hóa phần đó trong các vòng lặp sau.',
    'Chỉ được mở khóa PASS khi có lỗi mới được tái hiện, bằng chứng cho thấy kết quả PASS không còn hợp lệ, hoặc thay đổi khác ảnh hưởng trực tiếp; phải ghi rõ lý do, phạm vi bị mở khóa và test cần chạy lại.',
    'Giữ nguyên kết quả PASS còn hợp lệ; chỉ chạy lại khi code, dữ liệu, cấu hình, dependency hoặc phạm vi phụ thuộc bị thay đổi.',
    'Không bỏ test, vô hiệu hóa assertion, hạ tiêu chuẩn, che lỗi hoặc biến SKIP/NOT RUN thành PASS.',
    'Không tự tạo PR mới nếu chưa được chủ đầu tư cho phép; theo luồng cập nhật main đã được duyệt.',
    'Khi cần quyền, secret, dữ liệu, hạ tầng hoặc phê duyệt ngoài phạm vi thì dừng đúng điểm và báo BLOCKED; không giả lập kết quả.',
    'Quick check/typecheck/build chỉ là preflight; chỉ kết luận PASS khi TEST tier phù hợp và required CI gate của đúng SHA đều PASS.',
    'Nếu CI chưa chạy, không có kết quả hoặc timeout thì BLOCKED/NOT RUN; không coi skipped là PASS.',
    'Không triển khai Production trước khi tất cả cổng bắt buộc PASS và có phê duyệt triển khai rõ ràng.',
    'Sau triển khai được duyệt phải chạy smoke test/post-deploy verification; lỗi hậu triển khai thì rollback theo quy trình được duyệt.',
    'Không tự ý kết thúc task hoặc yêu cầu người dùng nhắc tiếp khi còn việc an toàn/khả thi; chỉ báo cáo cuối, blocker có bằng chứng, phê duyệt an toàn bắt buộc hoặc giới hạn vận hành thực tế.',
    'Lưu checkpoint có task/scope/read-set/SHA/file/log/test/trạng thái/bước kế tiếp; resume đúng điểm, không làm lại mù hoặc tạo task trùng.',
    'Giới hạn nền tảng không thể bị vô hiệu hóa bằng policy; không tuyên bố chạy nền sau khi lượt chat kết thúc; muốn tiếp tục tự động cần worker/scheduler bền vững.',
    'TMS worker phải dùng durable state, retry/backoff có giới hạn, deduplication, loop detection và emergency stop.'
  ],
  exit: ['PASS: mọi tiêu chí bắt buộc có bằng chứng đạt', 'BLOCKED: nêu rõ blocker, chủ thể cần cấp quyền/phê duyệt và bước tiếp theo']
});

export const POLICY_SOURCES = Object.freeze([
  'CLAUDE.md',
  'AGENTS.md',
  'docs/MODULE-REGISTRY.md',
  'docs/TEST_ENVIRONMENT.md',
  'docs/rules/TMS-DOC-BASELINE-01.md'
]);

const REQUIRED_MARKERS = Object.freeze({
  'CLAUDE.md': [
    '## 0.', '## 1.', '## 2.', '## 3.', '## 4.', '## 5.', '## 6.',
    '## 7A.', '## 12.', '## 15.', '## 19.', '## 20.', '## 20.7.', '## 20.8.', '## 20.9.', '## 21.', '## 22.', '## 23.'
  ],
  'AGENTS.md': ['CLAUDE.md', 'docs/MODULE-REGISTRY.md', 'Mandatory read-before-work and TEST gate', 'Do not guess'],
  'docs/MODULE-REGISTRY.md': ['M01', 'M10', 'SA11'],
  'docs/TEST_ENVIRONMENT.md': ['Tái sử dụng', 'Cô lập dữ liệu', 'Bảo vệ Production', 'Cổng đọc quy tắc và nghiệm thu TEST', 'Không ngắt quãng và khôi phục công việc', 'Vòng lặp sửa lỗi A→Z'],
  'docs/rules/TMS-DOC-BASELINE-01.md': ['TMS-DOC-BASELINE-01']
});

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Read and fingerprint every canonical project-policy source.
 * Missing or incomplete policy is a hard failure: a test environment must
 * never silently run with only a partial rule set.
 */
export function loadProjectPolicy(repoRoot) {
  const files = {};
  const errors = [];
  for (const relativePath of POLICY_SOURCES) {
    const absolutePath = path.resolve(repoRoot, relativePath);
    if (!fs.existsSync(absolutePath)) {
      errors.push(`Thiếu tài liệu quy tắc bắt buộc: ${relativePath}`);
      continue;
    }
    const content = fs.readFileSync(absolutePath, 'utf8');
    if (!content.trim()) {
      errors.push(`Tài liệu quy tắc rỗng: ${relativePath}`);
      continue;
    }
    const missing = (REQUIRED_MARKERS[relativePath] ?? []).filter((marker) => !content.includes(marker));
    if (missing.length) {
      errors.push(`${relativePath} thiếu mục bắt buộc: ${missing.join(', ')}`);
    }
    files[relativePath] = { sha256: digest(content), bytes: Buffer.byteLength(content) };
  }

  const claude = fs.existsSync(path.resolve(repoRoot, 'CLAUDE.md'))
    ? fs.readFileSync(path.resolve(repoRoot, 'CLAUDE.md'), 'utf8')
    : '';
  const registry = fs.existsSync(path.resolve(repoRoot, 'docs/MODULE-REGISTRY.md'))
    ? fs.readFileSync(path.resolve(repoRoot, 'docs/MODULE-REGISTRY.md'), 'utf8')
    : '';
  const tmsModules = Array.from({ length: 10 }, (_, index) => `M${String(index + 1).padStart(2, '0')}`);
  const adminModules = Array.from({ length: 11 }, (_, index) => `SA${String(index + 1).padStart(2, '0')}`);
  const missingTms = tmsModules.filter((id) => !registry.includes(id));
  const missingAdmin = adminModules.filter((id) => !claude.includes(id));
  if (missingTms.length) errors.push(`Danh mục TMS thiếu module: ${missingTms.join(', ')}`);
  if (missingAdmin.length) errors.push(`Danh mục Super Admin thiếu module: ${missingAdmin.join(', ')}`);

  const canonical = POLICY_SOURCES
    .map((relativePath) => `${relativePath}:${files[relativePath]?.sha256 ?? 'MISSING'}`)
    .join('\n');
  return {
    version: POLICY_VERSION,
    ok: errors.length === 0,
    errors,
    sources: files,
    fingerprint: digest(`${POLICY_VERSION}\n${canonical}`),
    modules: { tms: tmsModules, superAdmin: adminModules },
    repairLoop: REPAIR_LOOP,
    domains: [
      'quyền chủ đầu tư và thứ tự ưu tiên',
      'phạm vi module/app và ownership',
      'multi-tenant, RLS/RBAC, Auth và secrets',
      'vé, ghế, tiền và tính toàn vẹn giao dịch',
      'cách ly môi trường, cache và tái sử dụng',
      'Production guard, migration và rollback',
      'Vòng lặp sửa lỗi A→Z: scan, classify, root-cause, fix, retest, evidence, iterate, khóa PASS',
      'root-cause, fail-fast và giữ kết quả PASS hợp lệ',
      'SV1/SV2 parity, replication, fencing và failover',
      'deploy, smoke test và giám sát hậu triển khai',
      'Super Admin Self-Healing và giới hạn AI worker'
    ]
  };
}

export function assertProjectPolicy(repoRoot) {
  const policy = loadProjectPolicy(repoRoot);
  if (!policy.ok) {
    throw new Error('Không thể chạy môi trường TMS vì bộ quy tắc dự án chưa đầy đủ:\n- ' + policy.errors.join('\n- '));
  }
  return policy;
}
