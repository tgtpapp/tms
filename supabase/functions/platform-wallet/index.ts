// SA11: Super Admin-only wallet API. The database RPCs are the authority for balances,
// deposit intents, ledger writes and idempotency. No service-role key is used here.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': 'https://tmsadmin.pages.dev',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, idempotency-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store, private',
  'Vary': 'Origin',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });
  if (!SUPABASE_URL || !ANON_KEY) return json(503, { error: 'Máy chủ ví chưa được cấu hình' });

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập Super Admin' });

  const client = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: context, error: contextError } = await client.rpc('my_account_context').single();
    if (contextError || !context || (context as { is_platform_admin?: boolean }).is_platform_admin !== true) {
      return json(403, { error: 'Chỉ Super Admin được quản lý ví nền tảng' });
    }

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    const action = typeof body?.action === 'string' ? body.action : '';
    switch (action) {
      case 'summary': {
        const { data, error } = await client.rpc('platform_wallet_summary');
        if (error) return json(503, { error: 'Backend ví SA11 chưa sẵn sàng', code: error.code });
        return json(200, data);
      }
      case 'ledger': {
        const { data, error } = await client.rpc('platform_wallet_ledger_list', {
          p_limit: Math.min(100, Math.max(1, Number(body?.limit) || 50)),
        });
        if (error) return json(503, { error: 'Chưa đọc được sổ cái SA11', code: error.code });
        return json(200, data ?? []);
      }
      case 'create_deposit_intent': {
        const amount = Number(body?.amount_vnd);
        const idempotencyKey = req.headers.get('Idempotency-Key') ?? '';
        if (!Number.isSafeInteger(amount) || amount < 10000 || amount > 500000000 || !idempotencyKey || idempotencyKey.length > 128) {
          return json(400, { error: 'Số tiền nạp hoặc Idempotency-Key không hợp lệ' });
        }
        const { data, error } = await client.rpc('platform_wallet_deposit_intent_create', {
          p_amount_vnd: amount,
          p_idempotency_key: idempotencyKey,
        });
        if (error) return json(400, { error: 'Không tạo được yêu cầu nạp tiền', code: error.code });
        return json(200, data);
      }
      case 'sms_pricing': {
        const { data, error } = await client.rpc('platform_wallet_sms_pricing_get');
        if (error) return json(503, { error: 'Chưa có cấu hình cước SMS SA11', code: error.code });
        return json(200, data);
      }
      case 'sms_pricing_update': {
        const price = Number(body?.price_per_otp_vnd);
        if (!Number.isSafeInteger(price) || price < 1 || price > 100000) {
          return json(400, { error: 'Đơn giá OTP phải là số nguyên từ 1 đến 100.000 VND' });
        }
        const { data, error } = await client.rpc('platform_wallet_sms_pricing_set', {
          p_price_per_otp_vnd: price,
          p_reason: typeof body?.reason === 'string' ? body.reason.trim().slice(0, 240) : 'Cập nhật đơn giá OTP',
        });
        if (error) return json(400, { error: 'Không cập nhật được đơn giá SMS', code: error.code });
        return json(200, data ?? { ok: true });
      }
      default:
        return json(400, { error: 'Thao tác ví không hợp lệ' });
    }
  } catch {
    // Avoid logging request bodies, authorization headers, OTPs or financial payloads.
    return json(500, { error: 'Không thể xử lý yêu cầu ví lúc này' });
  }
});
