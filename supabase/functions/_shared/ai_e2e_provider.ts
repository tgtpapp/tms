/**
 * Deterministic Gemini-compatible response used only by local CI E2E.
 *
 * The switch is supplied through a temporary `supabase functions serve --env-file`
 * file. It is deliberately unusable against hosted Supabase URLs. No database,
 * auth, RLS, Vault, task RPC, or collaboration RPC is stubbed by this helper.
 */
const isLocalSupabaseUrl = (url: URL): boolean =>
  (url.hostname === 'kong' && url.port === '8000')
  || (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.port === '54321');

export function createWorkerAiFetch(
  enabled: string | undefined,
  supabaseUrl: string,
): typeof fetch {
  if (enabled !== '1') return fetch;

  let local: URL;
  try {
    local = new URL(supabaseUrl);
  } catch {
    throw new Error('TMS AI E2E provider refused: Supabase URL is not a valid local URL.');
  }
  if (
    local.protocol !== 'http:'
    || !isLocalSupabaseUrl(local)
    || local.username
    || local.password
  ) {
    throw new Error('TMS AI E2E provider refused: only the local Supabase stack is allowed.');
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = new URL(input instanceof Request ? input.url : String(input));
    if (
      target.protocol !== 'https:'
      || target.hostname !== 'generativelanguage.googleapis.com'
      || !/^\/v1beta\/models\/[^/]+:generateContent$/.test(target.pathname)
    ) {
      throw new Error('TMS AI E2E provider refused an unexpected outbound destination.');
    }

    const headers = new Headers(init?.headers);
    if (!headers.has('x-goog-api-key')) {
      throw new Error('TMS AI E2E provider expected the tenant Vault key header.');
    }
    if (init?.method !== 'POST' || typeof init.body !== 'string') {
      throw new Error('TMS AI E2E provider expected a Gemini generateContent POST.');
    }

    let payload: {
      systemInstruction?: { parts?: Array<{ text?: string }> };
      contents?: Array<{ parts?: Array<{ text?: string }> }>;
    };
    try {
      payload = JSON.parse(init.body);
    } catch {
      throw new Error('TMS AI E2E provider received malformed Gemini input.');
    }
    const systemPrompt = (payload.systemInstruction?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('\n');
    const taskPrompt = (payload.contents ?? [])
      .flatMap((turn) => turn.parts ?? [])
      .map((part) => part.text ?? '')
      .join('\n');
    if (!systemPrompt || !taskPrompt) {
      throw new Error('TMS AI E2E provider received an incomplete Gemini prompt.');
    }

    // Echo the actual server-built prompt so E2E can verify direct dependency handoff.
    const deterministicReply = `TMS_E2E_RESULT:${JSON.stringify({
      system_prompt: systemPrompt,
      task_prompt: taskPrompt,
    }).slice(0, 12_000)}`;
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: deterministicReply }] } }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
