import { assertEquals } from "jsr:@std/assert@1";
import {
  compareScanFindings,
  isExcludedM07Path,
  isSupportedSourceFile,
  parseChangedFileList,
  scanFileLimit,
  scanTextFile,
  selectScanFiles,
  summarizeFindings,
  type OwnershipRule,
} from "../../functions/platform-self-heal/scanner.ts";

const ownership: OwnershipRule[] = [
  { scope: "M07", paths: ["web/src/screens/AdminUsers.tsx", "supabase/functions/platform-auth/**"] },
  { scope: "SA05", paths: ["web/src/screens/SuperAdminSelfHealing.tsx", "web/src/screens/GoldMinerWorkforce.tsx", "supabase/functions/platform-self-heal/**"] },
];

Deno.test("scanner excludes every path owned by M07, including nested paths", () => {
  assertEquals(isExcludedM07Path("web/src/screens/AdminUsers.tsx", ownership), true);
  assertEquals(isExcludedM07Path("supabase/functions/platform-auth/index.ts", ownership), true);
  assertEquals(isExcludedM07Path("supabase/functions/platform-self-heal/index.ts", ownership), false);
});

Deno.test("file selection is deterministic, bounded, and excludes M07", () => {
  const result = selectScanFiles([
    { path: "web/src/screens/SuperAdminSelfHealing.tsx", sha: "z", size: 10 },
    { path: "web/src/screens/AdminUsers.tsx", sha: "m07", size: 10 },
    { path: "web/src/screens/GoldMinerWorkforce.tsx", sha: "a", size: 10 },
    { path: "supabase/functions/platform-self-heal/large.ts", sha: "large", size: 600_000 },
    { path: "supabase/functions/platform-self-heal/package-lock.json", sha: "lock", size: 10 },
  ], ownership, 1);
  assertEquals(result.files.map(file => file.path), ["web/src/screens/GoldMinerWorkforce.tsx"]);
  assertEquals(result.totalEligible, 2);
  assertEquals(result.unownedSourceFiles, 0);
  assertEquals(result.oversizedSourceFiles, 1);
  assertEquals(result.truncated, true);
});


Deno.test("scanner fails closed and reports source files without ownership", () => {
  const result = selectScanFiles([
    { path: "web/src/unregistered.ts", sha: "unknown", size: 10 },
    { path: "web/src/screens/AdminUsers.tsx", sha: "m07", size: 10 },
    { path: "web/src/screens/SuperAdminSelfHealing.tsx", sha: "sa05", size: 10 },
  ], ownership, 10);
  assertEquals(result.files.map(file => file.path), ["web/src/screens/SuperAdminSelfHealing.tsx"]);
  assertEquals(result.unownedSourceFiles, 1);
});

Deno.test("quick scan detects and redacts high-confidence credential material", () => {
  const token = ["ghp_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"].join("");
  const findings = scanTextFile(
    "supabase/functions/example/index.ts",
    `const publicValue = 'safe';\nconst leaked = '${token}';`,
    "quick",
  );
  assertEquals(findings.length, 1);
  assertEquals(findings[0].severity, "critical");
  assertEquals(findings[0].evidence.includes("ghp_"), false);
  assertEquals(findings[0].line, 2);
});

Deno.test("deep scan adds static security rules while quick scan stays focused", () => {
  const dynamicCall = ["ev", "al(input)"].join("");
  const htmlWrite = ["inner", "HTML = value"].join("");
  const source = `const value = ${dynamicCall};\nelement.${htmlWrite};`;
  assertEquals(scanTextFile("web/src/example.ts", source, "quick").length, 0);
  const findings = scanTextFile("web/src/example.ts", source, "deep");
  assertEquals(findings.map(item => item.rule), ["dynamic-eval", "unsafe-html-write"]);
  assertEquals(summarizeFindings(findings), { total: 2, critical: 0, high: 0, medium: 2 });
});

Deno.test("finding fingerprints remain stable for the same rule, file and evidence", () => {
  const source = "eval(input)";
  assertEquals(scanTextFile("web/src/a.ts", source, "deep")[0].id, scanTextFile("web/src/a.ts", source, "deep")[0].id);
});

Deno.test("scan comparison separates new, resolved and persistent findings", () => {
  const previous = [
    { id: "same", rule: "dynamic-eval", severity: "medium" as const, path: "web/src/a.ts", line: 1, message: "old", evidence: "redacted" },
    { id: "resolved", rule: "unsafe-html-write", severity: "medium" as const, path: "web/src/b.ts", line: 2, message: "old", evidence: "redacted" },
  ];
  const current = [
    { id: "same", rule: "dynamic-eval", severity: "medium" as const, path: "web/src/a.ts", line: 1, message: "current", evidence: "redacted" },
    { id: "new", rule: "shell-exec", severity: "medium" as const, path: "web/src/c.ts", line: 3, message: "new", evidence: "redacted" },
  ];
  const result = compareScanFindings(previous, current);
  assertEquals(result.counts, { new: 1, resolved: 1, persistent: 1 });
  assertEquals(result.newFindings.map(item => item.id), ["new"]);
  assertEquals(result.resolvedFindings.map(item => item.id), ["resolved"]);
  assertEquals(result.persistentFindings.map(item => item.id), ["same"]);
});

Deno.test("deep scan detects unsafe TLS and wildcard CORS while allowing explicit safe settings", () => {
  const tlsDisabled = ["rejectUnauthorized", ": ", "false"].join("");
  const corsHeader = ["Access-Control-", "Allow-Origin"].join("");
  const source = [
    `const unsafeAgent = new https.Agent({ ${tlsDisabled} });`,
    `response.setHeader('${corsHeader}', '*');`,
    "const safeAgent = new https.Agent({ rejectUnauthorized: true });",
    `response.setHeader('${corsHeader}', 'https://admin.example');`,
  ].join("\n");
  const findings = scanTextFile("supabase/functions/example/index.ts", source, "deep");
  assertEquals(findings.map(item => item.rule), ["tls-verification-disabled", "cors-wildcard"]);
});

Deno.test("local scanner recognizes source extensions and rejects non-source paths", () => {
  assertEquals(isSupportedSourceFile("web/src/App.tsx"), true);
  assertEquals(isSupportedSourceFile("supabase/functions/platform-self-heal/index.ts"), true);
  assertEquals(isSupportedSourceFile("docs/readme.md"), false);
  assertEquals(isSupportedSourceFile("web/package-lock.json"), true);
});

Deno.test("changed-file parser splits LF and CRLF lists, trims and deduplicates", () => {
  assertEquals(
    parseChangedFileList("web/src/a.ts\r\nsupabase/functions/a.ts\nweb/src/a.ts\n"),
    ["supabase/functions/a.ts", "web/src/a.ts"],
  );
});

Deno.test("deep scan capacity covers current repository source tree while quick scan stays bounded", () => {
  assertEquals(scanFileLimit("quick"), 80);
  assertEquals(scanFileLimit("deep"), 1000);
});


Deno.test("fixture lifecycle detects a defect, accepts a safe repair, and reports it resolved", () => {
  const fixturePath = "supabase/functions/platform-self-heal/fixture.ts";
  const vulnerableFixture = "const result = eval(input);\n";
  const baseline = scanTextFile(fixturePath, vulnerableFixture, "deep");
  assertEquals(baseline.map(item => item.rule), ["dynamic-eval"]);

  // The repair is deliberately an in-memory fixture: no tenant data, live CI,
  // model provider, Git branch, PR, or deployment is touched.
  const repairedFixture = "const result = input;\n";
  const rescanned = scanTextFile(fixturePath, repairedFixture, "deep");
  const comparison = compareScanFindings(baseline, rescanned);
  assertEquals(comparison.counts, { new: 0, resolved: 1, persistent: 0 });
  assertEquals(rescanned.length, 0);
});

Deno.test("fixture lifecycle rejects a repair that introduces critical credential material", () => {
  const fixturePath = "supabase/functions/platform-self-heal/fixture.ts";
  const baseline = scanTextFile(fixturePath, "const result = input;\n", "deep");
  const unsafeRepair = [
    "const result = input;",
    "const leaked = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890';",
  ].join("\n");
  const rescanned = scanTextFile(fixturePath, unsafeRepair, "deep");
  const comparison = compareScanFindings(baseline, rescanned);
  const newCritical = comparison.newFindings.filter(item => item.severity === "critical");
  assertEquals(newCritical.length, 1);
  assertEquals(newCritical[0].rule, "github-token");
  assertEquals(newCritical[0].evidence.includes("ghp_"), false);
});

Deno.test("SA05 screen exposes the module prompt library for M01-M10 and SA01-SA10", async () => {
  const source = await Deno.readTextFile(new URL("../../../web/src/screens/SuperAdminSelfHealing.tsx", import.meta.url));
  assertEquals(source.includes("export const MODULE_PROMPTS"), true, "SA05 prompt library must be defined in the Super Admin screen");
  assertEquals(source.includes("Thư viện prompt theo module"), true, "prompt library heading must be visible on the SA05 screen");
  assertEquals(source.includes('data-testid="sa05-module-prompt-library"'), true, "prompt library must be identifiable on the SA05 screen");
  assertEquals(source.includes("TMS tenant (M01–M10)"), true, "TMS module group must be selectable");
  assertEquals(source.includes("Super Admin (SA01–SA10)"), true, "Super Admin module group must be selectable");
  for (const code of ["M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10", "SA01", "SA02", "SA03", "SA04", "SA05", "SA06", "SA07", "SA08", "SA09", "SA10"]) {
    assertEquals(source.includes(`code:'${code}'`), true, `prompt library must include module ${code}`);
  }
  assertEquals(source.includes("Sao chép prompt"), true, "prompt copy action must be available");
  assertEquals(source.includes("navigator.clipboard.writeText"), true, "copy action must use the clipboard API");
  assertEquals(source.includes("Chưa sao chép tự động được"), true, "copy failure must be reported honestly instead of faking success");
});

Deno.test("SA05 prompt dispatch stays disabled and the editor stays within the viewport", async () => {
  const source = await Deno.readTextFile(new URL("../../../web/src/screens/SuperAdminSelfHealing.tsx", import.meta.url));
  assertEquals(source.includes("Chưa giao được từ khung prompt"), true, "prompt dispatch button must be labelled as unavailable");
  assertEquals(source.includes("disabled title="), true, "prompt dispatch button must be disabled");
  assertEquals(source.includes("không nhận nội dung prompt hay mã module"), true, "disabled dispatch must explain that the current flow does not accept prompt content");
  assertEquals(source.includes("không giả lập đã gửi"), true, "the UI must not fake a successful prompt dispatch");
  assertEquals(source.includes("55vh"), true, "prompt editor height must be bounded by the viewport");
  assertEquals(source.includes("overflowY:'auto'"), true, "prompt editor must scroll internally");
  // Existing SA05 behaviour must remain in place alongside the prompt library.
  assertEquals(source.includes("platform_self_heal_run_now"), true, "existing CI dispatch flow must be preserved");
  assertEquals(source.includes("Quét nhanh mã nguồn"), true, "existing source scan actions must be preserved");
  assertEquals(source.includes("Dừng khẩn cấp"), true, "emergency stop must be preserved");
});

Deno.test("fixture acceptance never selects M07 paths even when they contain a detectable defect", () => {
  const selected = selectScanFiles([
    { path: "web/src/screens/AdminUsers.tsx", sha: "fixture-m07", size: 40 },
    { path: "web/src/screens/GoldMinerWorkforce.tsx", sha: "fixture-sa05", size: 40 },
  ], ownership, 10);
  assertEquals(selected.files.map(file => file.path), ["web/src/screens/GoldMinerWorkforce.tsx"]);
  assertEquals(isExcludedM07Path("web/src/screens/AdminUsers.tsx", ownership), true);
});
