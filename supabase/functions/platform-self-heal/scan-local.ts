import {
  compareScanFindings,
  isExcludedM07Path,
  isSupportedSourceFile,
  parseChangedFileList,
  scanFileLimit,
  scanTextFile,
  selectScanFiles,
  summarizeFindings,
  type ScanDepth,
  type ScanFinding,
  type ScanTreeFile,
  type OwnershipRule,
} from "./scanner.ts";

const ROOT = Deno.cwd();
const SKIP_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "coverage", ".next", ".turbo", ".wrangler", ".vercel", ".cache", ".pytest_cache", ".venv", ".temp", "vendor"]);
function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  const item = Deno.args.find(value => value.startsWith(prefix));
  return item?.slice(prefix.length);
}

async function collectSourceFiles(directory: string, rules: OwnershipRule[], relative = ""): Promise<ScanTreeFile[]> {
  const files: ScanTreeFile[] = [];
  for await (const entry of Deno.readDir(directory)) {
    if (entry.isSymlink) continue;
    const relativePath = relative ? `${relative}/${entry.name}` : entry.name;
    const fullPath = `${directory}/${entry.name}`;
    if (entry.isDirectory) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      files.push(...await collectSourceFiles(fullPath, rules, relativePath));
    } else if (entry.isFile && isSupportedSourceFile(relativePath) && !isExcludedM07Path(relativePath, rules)) {
      const stat = await Deno.stat(fullPath);
      files.push({ path: relativePath, sha: "", size: stat.size });
    }
  }
  return files;
}

async function main() {
  const depth: ScanDepth = argument("depth") === "quick" ? "quick" : "deep";
  const outputPath = argument("output");
  const baselinePath = argument("baseline");
  const changedFilesPath = argument("changed-files");
  const ownershipText = await Deno.readTextFile(`${ROOT}/.github/module-ownership.json`);
  const ownership = JSON.parse(ownershipText) as { rules?: OwnershipRule[] };
  if (!Array.isArray(ownership.rules) || !ownership.rules.some(rule => rule.scope === "M07")) {
    throw new Error("Không xác minh được quy tắc loại trừ M07; dừng quét fail-closed.");
  }

  const treeFiles = await collectSourceFiles(ROOT, ownership.rules);
  const maxFiles = scanFileLimit(depth);
  const selection = selectScanFiles(treeFiles, ownership.rules, maxFiles);
  const findings: ScanFinding[] = [];
  let failedReads = 0;
  for (const file of selection.files) {
    try {
      const source = await Deno.readTextFile(`${ROOT}/${file.path}`);
      findings.push(...scanTextFile(file.path, source, depth));
    } catch {
      failedReads++;
    }
  }
  const complete = !selection.truncated && selection.unownedSourceFiles === 0
    && selection.oversizedSourceFiles === 0 && failedReads === 0;
  const report: Record<string, unknown> = {
    scan_id: Deno.env.get("SELF_HEAL_RUN_ID") ?? null,
    commit_sha: Deno.env.get("SELF_HEAL_SOURCE_SHA") ?? Deno.env.get("GITHUB_SHA") ?? null,
    source_ref: Deno.env.get("SELF_HEAL_SOURCE_REF") ?? Deno.env.get("GITHUB_REF_NAME") ?? null,
    depth,
    scanned_at: new Date().toISOString(),
    complete,
    coverage: {
      scanned_files: selection.files.length - failedReads,
      eligible_files: selection.totalEligible,
      unowned_source_files: selection.unownedSourceFiles,
      oversized_source_files: selection.oversizedSourceFiles,
      selection_truncated: selection.truncated,
      failed_file_reads: failedReads,
      m07_excluded: true,
    },
    findings,
    summary: summarizeFindings(findings),
  };

  if (baselinePath) {
    if (!changedFilesPath) throw new Error("Thiếu danh sách tệp thay đổi để đối chiếu sau sửa.");
    const baseline = JSON.parse(await Deno.readTextFile(baselinePath)) as {
      complete?: boolean; findings?: ScanFinding[];
    };
    const changedPaths = new Set(parseChangedFileList(await Deno.readTextFile(changedFilesPath)));
    if (!changedPaths.size) throw new Error("Không có tệp thay đổi để xác minh.");
    const excludedM07Changes = [...changedPaths].filter(path => isExcludedM07Path(path, ownership.rules!));
    const uncovered = [...changedPaths].filter(path =>
      isSupportedSourceFile(path) && !isExcludedM07Path(path, ownership.rules!)
      && !selection.files.some(file => file.path === path)
    );
    const previousFindings = (baseline.findings ?? []).filter(item => changedPaths.has(item.path));
    const currentFindings = findings.filter(item => changedPaths.has(item.path));
    const comparison = compareScanFindings(previousFindings, currentFindings);
    const newBlocking = comparison.newFindings.filter(item => item.severity === "critical" || item.severity === "high").length;
    report.comparison = {
      changed_files: changedPaths.size,
      excluded_m07_changes: excludedM07Changes.length,
      uncovered_changed_source_files: uncovered.length,
      baseline_complete: baseline.complete === true,
      ...comparison,
      new_critical_or_high: newBlocking,
    };
    if (excludedM07Changes.length > 0) throw new Error("Phát hiện thay đổi thuộc M07; từ chối xác minh trong phạm vi này.");
    if (baseline.complete !== true || uncovered.length > 0) {
      throw new Error("Không thể chứng minh quét trước/sau đầy đủ cho các tệp thay đổi.");
    }
    if (newBlocking > 0) throw new Error(`Quét lại phát hiện ${newBlocking} vấn đề Critical/High mới trong tệp đã sửa.`);
  }

  if (outputPath) await Deno.writeTextFile(outputPath, JSON.stringify(report, null, 2));
  const summary = report.summary as ReturnType<typeof summarizeFindings>;
  console.log(`SELF_HEAL_SCAN ${JSON.stringify({
    complete, scanned: selection.files.length - failedReads, eligible: selection.totalEligible,
    critical: summary.critical, high: summary.high, medium: summary.medium,
    comparison: report.comparison ?? null,
  })}`);
  if (!complete) throw new Error("Lượt quét chưa đủ phạm vi; không xác nhận PASS.");
}

await main();
