/** Helpers for the Super Admin AI Code Agent UI (OpenCode free via GitHub Issue). */

interface EdgeFunctionErrorLike {
  message?: string;
  context?: { json?: () => Promise<unknown> } | null;
}

/**
 * Supabase wraps non-2xx Edge Function responses in FunctionsHttpError with a
 * generic `message`; the real Vietnamese error is in its JSON response body.
 */
export async function edgeFunctionErrorMessage(
  error: unknown,
  fallback = "Không gọi được máy chủ.",
): Promise<string> {
  if (error && typeof error === "object") {
    const context = (error as EdgeFunctionErrorLike).context;
    if (context && typeof context.json === "function") {
      try {
        const payload = await context.json() as { error?: unknown } | null;
        if (typeof payload?.error === "string" && payload.error.trim()) return payload.error.trim();
      } catch {
        // Fall back to the error message/fallback below.
      }
    }
    const message = (error as EdgeFunctionErrorLike).message;
    if (typeof message === "string" && message.trim() && !/non-2xx status code/i.test(message)) {
      return message.trim();
    }
  }
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

const RETRYABLE_CONCLUSIONS = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "stale",
  "neutral",
  "skipped",
]);

export function isApprovalRequiredConclusion(conclusion: string | null | undefined): boolean {
  return conclusion === "action_required";
}

export function isApprovalRequiredRun(
  status: string | null | undefined,
  conclusion: string | null | undefined,
): boolean {
  return status === "action_required" || isApprovalRequiredConclusion(conclusion);
}

export function canRetryRun(status: string | undefined, conclusion: string | null | undefined): boolean {
  if (isApprovalRequiredRun(status, conclusion)) return false;
  if (status !== "completed") return false;
  return typeof conclusion === "string" && RETRYABLE_CONCLUSIONS.has(conclusion);
}
