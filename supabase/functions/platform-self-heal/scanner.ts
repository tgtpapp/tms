export type ScanDepth = "quick" | "deep";
export type ScanSeverity = "critical" | "high" | "medium";
export type ScanFinding = {
  id: string;
  rule: string;
  severity: ScanSeverity;
  path: string;
  line: number;
  message: string;
  evidence: string;
};
export type OwnershipRule = { scope: string; paths: string[] };
export type ScanTreeFile = { path: string; sha: string; size?: number };

export function scanFileLimit(depth: ScanDepth): number {
  return depth === "quick" ? 80 : 1000;
}


const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|sql|sh|py|go|rs)$/i;

export function isSupportedSourceFile(path: string): boolean {
  return SOURCE_EXTENSIONS.test(path);
}

export function parseChangedFileList(content: string): string[] {
  return [...new Set(content.split(/\r?\n/).map(path => path.trim()).filter(Boolean))].sort();
}

const SECRET_RULES: Array<{ id: string; severity: ScanSeverity; pattern: RegExp; message: string }> = [
  { id: "private-key-material", severity: "critical", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, message: "Phát hiện khối private key trong mã nguồn." },
  { id: "github-token", severity: "critical", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/, message: "Phát hiện token GitHub có hình dạng credential." },
  { id: "cloud-access-key", severity: "critical", pattern: /\bAKIA[0-9A-Z]{16}\b/, message: "Phát hiện access key cloud có hình dạng credential." },
  { id: "stripe-live-secret", severity: "critical", pattern: /\bsk_live_[A-Za-z0-9]{20,}\b/, message: "Phát hiện khóa bí mật thanh toán môi trường live." },
  { id: "supabase-secret", severity: "critical", pattern: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/, message: "Phát hiện Supabase secret có hình dạng credential." },
  { id: "frontend-service-role", severity: "critical", pattern: /SUPABASE_SERVICE_ROLE_KEY|service_role_key/i, message: "Tên khóa service role xuất hiện trong bundle frontend; cần xác minh không có credential bị nhúng." },
];

const DEEP_RULES: Array<{ id: string; severity: ScanSeverity; pattern: RegExp; message: string }> = [
  { id: "dynamic-eval", severity: "medium", pattern: /\beval\s*\(/, message: "Sử dụng eval() cần được rà soát nguồn dữ liệu đầu vào." },
  { id: "dynamic-function", severity: "medium", pattern: /\bnew\s+Function\s*\(/, message: "Tạo hàm động cần được rà soát nguồn dữ liệu đầu vào." },
  { id: "unsafe-html-write", severity: "medium", pattern: /\.innerHTML\s*=/, message: "Gán trực tiếp innerHTML cần được rà soát nguy cơ injection." },
  { id: "shell-exec", severity: "medium", pattern: /(?:child_process|Deno\.Command)\s*\.?(?:exec|Command)\s*\(/, message: "Thực thi lệnh hệ thống cần được rà soát ranh giới tin cậy." },
  { id: "tls-verification-disabled", severity: "medium", pattern: /\brejectUnauthorized\s*:\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0["']?/i, message: "Tắt xác minh chứng thư TLS làm suy yếu bảo vệ kết nối." },
  { id: "cors-wildcard", severity: "medium", pattern: /(?:Access-Control-Allow-Origin|access-control-allow-origin)\s*["']?\s*[:=]\s*["']\*["']|setHeader\s*\(\s*["']Access-Control-Allow-Origin["']\s*,\s*["']\*["']\s*\)/i, message: "CORS wildcard cần được rà soát theo ranh giới origin." },
];

function escapeRegex(value: string): string {
  return value.replace(/[.+^$(){}|[\]\\]/g, "\\$&");
}

function globMatches(pattern: string, path: string): boolean {
  const expression = "^" + pattern.split("**").map(part => part.split("*").map(escapeRegex).join("[^/]*")).join(".*") + "$";
  return new RegExp(expression).test(path);
}

export function isExcludedM07Path(path: string, rules: OwnershipRule[]): boolean {
  return rules.some(rule => rule.scope === "M07" && rule.paths.some(pattern => globMatches(pattern, path)));
}

export function selectScanFiles(
  files: ScanTreeFile[],
  rules: OwnershipRule[],
  maxFiles: number,
): { files: ScanTreeFile[]; totalEligible: number; unownedSourceFiles: number; oversizedSourceFiles: number; truncated: boolean } {
  const sourceCandidates = files
    .filter(file => SOURCE_EXTENSIONS.test(file.path))
    .filter(file => !file.path.startsWith("node_modules/") && !file.path.includes("/node_modules/"))
    .filter(file => !/(?:^|[/])(?:package-lock|pnpm-lock|yarn)[.]json$/.test(file.path) && !file.path.endsWith(".lock"));
  const oversizedSourceFiles = sourceCandidates.filter(file =>
    !isExcludedM07Path(file.path, rules) && (file.size ?? 0) > 500_000
  ).length;
  const sourceFiles = sourceCandidates.filter(file => (file.size ?? 0) <= 500_000);
  const eligible = sourceFiles
    .filter(file => !isExcludedM07Path(file.path, rules))
    .filter(file => rules.some(rule => rule.scope !== "M07" && rule.paths.some(pattern => globMatches(pattern, file.path))))
    .sort((a, b) => a.path.localeCompare(b.path));
  const unownedSourceFiles = sourceCandidates.filter(file =>
    !isExcludedM07Path(file.path, rules) &&
    !rules.some(rule => rule.paths.some(pattern => globMatches(pattern, file.path)))
  ).length;
  return {
    files: eligible.slice(0, Math.max(0, maxFiles)),
    totalEligible: eligible.length,
    unownedSourceFiles,
    oversizedSourceFiles,
    truncated: eligible.length > maxFiles,
  };
}

function stableId(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function scanTextFile(path: string, content: string, depth: ScanDepth): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const rules = depth === "deep" ? [...SECRET_RULES, ...DEEP_RULES] : SECRET_RULES;
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    for (const rule of rules) {
      if (rule.id === "frontend-service-role" && !path.startsWith("web/")) continue;
      if (!rule.pattern.test(line)) continue;
      const fingerprint = stableId(`${rule.id}: ${path}: ${line.trim()}`);
      if (findings.some(item => item.id === fingerprint)) continue;
      findings.push({
        id: fingerprint,
        rule: rule.id,
        severity: rule.severity,
        path,
        line: index + 1,
        message: rule.message,
        evidence: "Nội dung khớp quy tắc đã được ẩn để tránh lộ credential.",
      });
    }
  }
  return findings;
}

export function compareScanFindings(previous: ScanFinding[], current: ScanFinding[]) {
  const previousById = new Map(previous.map(finding => [finding.id, finding]));
  const currentById = new Map(current.map(finding => [finding.id, finding]));
  return {
    newFindings: current.filter(finding => !previousById.has(finding.id)),
    resolvedFindings: previous.filter(finding => !currentById.has(finding.id)),
    persistentFindings: current.filter(finding => previousById.has(finding.id)),
    counts: {
      new: current.filter(finding => !previousById.has(finding.id)).length,
      resolved: previous.filter(finding => !currentById.has(finding.id)).length,
      persistent: current.filter(finding => previousById.has(finding.id)).length,
    },
  };
}

export function summarizeFindings(findings: ScanFinding[]) {
  return {
    total: findings.length,
    critical: findings.filter(item => item.severity === "critical").length,
    high: findings.filter(item => item.severity === "high").length,
    medium: findings.filter(item => item.severity === "medium").length,
  };
}
