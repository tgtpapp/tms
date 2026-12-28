// SA05 — Upload File Scanner: phân tích tĩnh byte của tệp tải lên (không bao giờ thực
// thi). Nhận diện loại tệp thật theo magic bytes thay vì đuôi/MIME khai báo, phát hiện
// tệp giả mạo/script trá hình, khóa chặt ZIP bomb/path traversal/archive lồng nhau bằng
// cách đọc header mà không giải nén sâu. Module thuần (không I/O) để unit-test bằng
// fixture tổng hợp an toàn và tái sử dụng ở Edge/scan-local.

import { stableId, type ScanFinding, type ScanSeverity, type ScanTreeFile } from "./scanner.ts";

const EVIDENCE = "Nội dung khớp quy tắc đã được ẩn để tránh lộ credential.";

export const MAX_UPLOAD_BYTES = 25_000_000;
const ZIP_BOMB_MIN_UNCOMPRESSED = 10_000_000;
const ZIP_BOMB_RATIO = 100;
const ZIP_MAX_ENTRIES = 10_000;

export type UploadScanIssue = { rule: string; severity: ScanSeverity; message: string };
export type UploadScanResult = { kind: UploadKind; issues: UploadScanIssue[] };

export type UploadKind =
  | "jpeg" | "png" | "gif" | "pdf" | "zip" | "gzip" | "elf" | "pe"
  | "svg-or-xml" | "script" | "text" | "unknown";

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < Math.min(bytes.length, start + length); i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export function sniffUploadKind(bytes: Uint8Array): UploadKind {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")) return "gif";
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === "%PDF") return "pdf";
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "zip";
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return "gzip";
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return "elf";
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return "pe";
  const head = ascii(bytes, 0, Math.min(bytes.length, 1024));
  const trimmed = head.replace(/^\s+/, "");
  if (trimmed.startsWith("#!")) return "script";
  if (/^<\?(?:xml|XML)|^<svg[\s>]/i.test(trimmed) || trimmed.startsWith("<")) return "svg-or-xml";
  // văn bản thuần: không có byte điều khiển lạ trong 512 byte đầu
  const sample = bytes.subarray(0, Math.min(bytes.length, 512));
  const controlBytes = sample.filter(b => b < 9 || (b > 13 && b < 32)).length;
  if (bytes.length > 0 && controlBytes === 0) return "text";
  return "unknown";
}

type ZipEntryInfo = { name: string; compressedSize: number; uncompressedSize: number; flags: number };

export function parseZipLocalHeaders(bytes: Uint8Array): { entries: ZipEntryInfo[]; unverifiable: boolean } {
  const entries: ZipEntryInfo[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let unverifiable = false;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break; // PK\x03\x04
    const flags = view.getUint16(offset + 6, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const uncompressedSize = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.length) { unverifiable = true; break; }
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameEnd));
    entries.push({ name, compressedSize, uncompressedSize, flags });
    if (flags & 0x08) { unverifiable = true; break; } // data descriptor: size khai báo không tin cậy để nhảy tiếp
    offset = nameEnd + extraLen + compressedSize;
    if (entries.length > ZIP_MAX_ENTRIES + 100) break;
  }
  return { entries, unverifiable };
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

const EXECUTABLE_EXTENSIONS = new Set(["exe", "dll", "so", "dylib", "com", "scr", "msi", "elf", "bin"]);
const SCRIPT_EXTENSIONS = new Set(["sh", "bash", "zsh", "ps1", "bat", "cmd", "vbs", "js", "mjs", "cjs", "php", "phtml", "jsp", "asp", "aspx", "py", "pl", "rb", "jar", "war"]);
const IMAGE_DOC_KINDS: Record<string, UploadKind> = {
  png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", pdf: "pdf", zip: "zip",
};

export function scanUploadFile(name: string, bytes: Uint8Array, opts?: { maxBytes?: number }): UploadScanResult {
  const issues: UploadScanIssue[] = [];
  const push = (rule: string, severity: ScanSeverity, message: string) => {
    if (!issues.some(item => item.rule === rule && item.message === message)) issues.push({ rule, severity, message });
  };
  const kind = sniffUploadKind(bytes);
  const ext = extensionOf(name);
  const maxBytes = opts?.maxBytes ?? MAX_UPLOAD_BYTES;

  if (bytes.length > maxBytes) {
    push("upload-oversized", "medium", `Tệp tải lên vượt giới hạn ${maxBytes} byte (${bytes.length} byte).`);
  }
  if (EXECUTABLE_EXTENSIONS.has(ext)) {
    push("upload-executable-extension", "critical", `Phần mở rộng tệp thuộc nhóm thực thi nhị phân (.${ext}) không được phép tải lên.`);
  }
  if (SCRIPT_EXTENSIONS.has(ext)) {
    push("upload-script-extension", "high", `Phần mở rộng tệp thuộc nhóm script/chương trình (.${ext}) cần cách ly và rà soát.`);
  }
  if (ext === "html" || ext === "htm" || ext === "xhtml" || ext === "shtml") {
    push("upload-html-content-risk", "high", "Tệp HTML tải lên có nguy cơ stored XSS; cần cách ly hoặc chuyển đổi an toàn.");
  }
  const baseName = name.split(/[\\/]/).pop() ?? name;
  const doubleExt = baseName.match(/\.([a-z0-9]{1,10})\.([a-z0-9]{1,10})$/i);
  if (doubleExt && (EXECUTABLE_EXTENSIONS.has(doubleExt[2].toLowerCase()) || SCRIPT_EXTENSIONS.has(doubleExt[2].toLowerCase()))) {
    push("upload-double-extension", "medium", "Tên tệp có hai phần mở rộng, phần cuối thuộc nhóm nguy hiểm — nghi ngờ đánh lừa nhận diện.");
  }

  if (kind === "elf" || kind === "pe") {
    push("upload-executable-binary", "critical", "Magic bytes nhận diện tệp nhị phân thực thi (ELF/PE) dù mang tên/đuôi bất kỳ.");
  }
  if (kind === "script" && !SCRIPT_EXTENSIONS.has(ext)) {
    push("upload-script-disguised", "high", "Nội dung là script (shebang) nhưng mang đuôi tệp khác — nghi ngờ trá hình.");
  }
  const expectedKind = IMAGE_DOC_KINDS[ext];
  if (expectedKind && kind !== "unknown" && kind !== expectedKind && kind !== "text") {
    push("upload-magic-mismatch", "high", `Loại tệp thật (${kind}) không khớp phần mở rộng (.${ext}).`);
  }
  if (ext === "svg" || kind === "svg-or-xml") {
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 200_000)));
    const looksLikeSvg = ext === "svg" || /<svg[\s>]/i.test(head);
    if (looksLikeSvg && (/<script[\s>]/i.test(head) || /\son\w+\s*=/i.test(head) || /javascript\s*:/i.test(head) || /<foreignObject[\s>]/i.test(head))) {
      push("upload-svg-active-content", "high", "SVG chứa script/event handler — nguy cơ stored XSS khi hiển thị.");
    }
  }
  if ((kind === "png" || kind === "jpeg" || kind === "gif") && bytes.length > 4) {
    // polyglot: chữ ký ZIP xuất hiện sau header ảnh
    let polyglot = false;
    for (let i = 4; i + 3 < bytes.length; i++) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) { polyglot = true; break; }
    }
    if (polyglot) push("upload-polyglot-archive", "high", "Tệp mang header ảnh nhưng chứa cấu trúc ZIP — nghi ngờ polyglot trá hình.");
  }
  if (kind === "pdf") {
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 200_000)));
    if (/\/(?:JavaScript|OpenAction|AA)(?=[\s\/<>\[\]])/.test(head)) {
      push("upload-pdf-active-content", "medium", "PDF chứa JavaScript/OpenAction — cần cách ly khỏi trình hiển thị mặc định.");
    }
  }

  if (kind === "zip" || ext === "zip" || ext === "jar" || ext === "war") {
    const { entries, unverifiable } = parseZipLocalHeaders(bytes);
    let totalCompressed = 0;
    let totalUncompressed = 0;
    let nestedCount = 0;
    let traversalCount = 0;
    for (const entry of entries) {
      totalCompressed += entry.compressedSize;
      totalUncompressed += entry.uncompressedSize;
      const normalized = entry.name.replace(/\\/g, "/");
      if (normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
        traversalCount++;
        if (traversalCount <= 5) {
          push("upload-zip-path-traversal", "critical", `Entry trong archive chứa đường dẫn traversal/tuyệt đối: "${entry.name.slice(0, 80)}".`);
        }
      }
      if (/\.(?:zip|jar|war|tar|gz|tgz|7z|rar)$/i.test(normalized)) nestedCount++;
    }
    if (entries.length > ZIP_MAX_ENTRIES) {
      push("upload-zip-too-many-entries", "medium", `Archive có ${entries.length} entry — vượt giới hạn an toàn ${ZIP_MAX_ENTRIES}.`);
    }
    if (nestedCount > 0) {
      push("upload-zip-nested-archive", "medium", `Archive chứa ${nestedCount} archive lồng nhau — cần kiểm tra đệ quy trước khi giải nén.`);
    }
    if (!unverifiable && totalUncompressed > ZIP_BOMB_MIN_UNCOMPRESSED && totalCompressed > 0
      && totalUncompressed / totalCompressed > ZIP_BOMB_RATIO) {
      push("upload-zip-bomb-suspect", "high", `Tỉ lệ giải nén bất thường (${totalUncompressed} byte từ ${totalCompressed} byte nén) — nghi ngờ ZIP bomb.`);
    }
    if (unverifiable) {
      push("upload-zip-unverifiable", "medium", "Archive không đọc được toàn vẹn bằng header (data descriptor/hỏng) — không xác minh được đầy đủ.");
    }
    if (entries.length === 0 && kind === "zip") {
      push("upload-zip-unverifiable", "medium", "Tệp mang magic ZIP nhưng không đọc được entry nào từ local header.");
    }
  }

  return { kind, issues };
}

// Rủi ro tệp trong cây mã nguồn (theo tên + kích thước từ Git tree, không tải nội dung):
// archive/executable xuất hiện trong repo là tín hiệu chuỗi cung ứng đáng ngờ.
const REPO_ARCHIVE_EXTENSIONS = new Set(["zip", "jar", "war", "tar", "gz", "tgz", "7z", "rar"]);
export function scanTreeUploadRisks(files: ScanTreeFile[]): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const file of files) {
    const ext = extensionOf(file.path);
    const size = file.size ?? 0;
    const push = (rule: string, severity: ScanSeverity, message: string) => {
      findings.push({
        id: stableId(`${rule}: ${file.path}`), rule, severity,
        path: file.path, line: 1, message, evidence: EVIDENCE,
      });
    };
    if (EXECUTABLE_EXTENSIONS.has(ext)) {
      push("repo-executable-binary", "high", "File nhị phân thực thi trong cây mã nguồn cần rà soát nguồn gốc.");
    } else if (REPO_ARCHIVE_EXTENSIONS.has(ext)) {
      if (size > 50_000_000) push("repo-archive-oversized", "high", `Archive lớn trong mã nguồn (${size} byte) có nguy cơ chứa payload không kiểm soát.`);
      else if (size > 5_000_000) push("repo-archive-oversized", "medium", `Archive trong mã nguồn (${size} byte) cần rà soát nội dung trước khi phân phối.`);
    }
  }
  return findings;
}

// Quyết định xử lý tệp tải lên: reject (từ chối hẳn) khi có critical; quarantine
// (cách ly chờ rà soát) khi có high; allow khi chỉ có medium/low hoặc sạch.
// Hàm thuần — nơi tiếp nhận tệp phải thực thi quyết định này và TUYỆT ĐỐI không
// thực thi nội dung tệp trong mọi trường hợp (mọi phân tích chỉ đọc byte tĩnh).
export type UploadDisposition = "allow" | "quarantine" | "reject";
export function decideUploadDisposition(result: UploadScanResult): { disposition: UploadDisposition; reason: string } {
  if (result.issues.some(issue => issue.severity === "critical")) {
    return { disposition: "reject", reason: "Phát hiện chỉ dấu nguy hiểm mức critical — từ chối tệp tải lên." };
  }
  if (result.issues.some(issue => issue.severity === "high")) {
    return { disposition: "quarantine", reason: "Phát hiện chỉ dấu mức high — cách ly tệp chờ rà soát trước mọi xử lý tiếp theo." };
  }
  return { disposition: "allow", reason: "Không có chỉ dấu critical/high." };
}
