// Nhà cung cấp tạo ảnh: Cloudflare Workers AI (FLUX.1 [schnell]).
// Không chứa bí mật: account và token đọc từ secret phía server (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN).
// Thiếu cấu hình thì ném lỗi, KHÔNG tạo ảnh giả.

export const CF_MODEL = '@cf/black-forest-labs/flux-1-schnell';

export interface CfGenImage { bytes: Uint8Array; mime: 'image/jpeg' }

// Lấy chuỗi base64 ảnh từ phản hồi. REST API bọc trong { result: {...} }, dạng binding trả thẳng { image }.
export function extractCfImage(body: unknown): string {
  const b = body as { result?: { image?: unknown }; image?: unknown } | null;
  const img = b?.result?.image ?? b?.image;
  if (typeof img !== 'string' || img.length === 0) throw new Error('Cloudflare không trả ảnh');
  return img;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function cloudflareUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`;
}

export function makeCloudflareProvider(
  env: { accountId: string; token: string },
  fetchFn: typeof fetch = fetch,
) {
  return {
    name: 'cloudflare',
    async generate(prompt: string): Promise<CfGenImage> {
      if (!env.accountId || !env.token) throw new Error('Thiếu CLOUDFLARE_ACCOUNT_ID hoặc CLOUDFLARE_API_TOKEN');
      const res = await fetchFn(cloudflareUrl(env.accountId), {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps: 4 }),
      });
      if (!res.ok) throw new Error(`Cloudflare lỗi HTTP ${res.status}`);
      const json = await res.json();
      return { bytes: base64ToBytes(extractCfImage(json)), mime: 'image/jpeg' };
    },
  };
}
