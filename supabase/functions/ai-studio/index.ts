// Edge Function: AI Studio — tạo & chỉnh sửa hình ảnh bằng Gemini (Nano Banana) với khóa riêng từng nhà xe.
// - Khóa AI CHỈ nằm trên máy chủ (Vault qua RPC service_role), không bao giờ trả về client.
// - Tạo ảnh mới: chỉ tạo NỀN quảng cáo (không vẽ xe/chữ/logo) — xe thật do Canvas ghép lớp riêng.
// - Chỉnh sửa ảnh: dùng ảnh tham chiếu thật từ Thư viện ảnh nhà xe; AI chỉ chỉnh ánh sáng/phông nền/
//   bố cục/chất lượng, giữ nguyên màu sơn, logo, tem, biển số, nhận diện phương tiện.
// - Không bao giờ dựng kết quả giả khi nhà cung cấp lỗi; lỗi được ánh xạ thành câu chữ rõ ràng.
// - Lịch sử tạo ảnh lưu theo tenant (ai_studio_creations); đọc qua RLS, ghi chỉ do máy chủ thực hiện.
// - Dựng yêu cầu/đọc phản hồi/ánh xạ lỗi tách vào _shared/studio_logic.ts để `deno test` được (fetch giả).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from '../_shared/doc_reader.ts';
import { finalizeTenantAiQuota, reserveTenantAiQuota, resolveTenantAiRuntime, TenantAiPolicyError } from '../_shared/tenant_ai.ts';
import { imageMime, MAX_IMAGE_BYTES } from '../_shared/ai_image.ts';
import { base64ToBytes, bytesToBase64, callGeminiImageWithFallback, exceededDbRateBrake, isGeminiImageModel, isStudioAspect, MAX_RESULT_BYTES, normalizeStudioPrompt, type RefImage, type RefImages, type StudioBrand, type StudioMode, StudioProviderExecutionError, type VariantResult } from '../_shared/studio_logic.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
// Không còn model ảnh mặc định ẩn trong mã: model ảnh do Super Admin cấp cho từng nhà xe
// (danh mục platform_ai_models) và runtime đọc qua svc_tenant_ai_runtime_config.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });

// Giới hạn tần suất trong bộ nhớ mỗi worker: 3 lượt tạo/chỉnh sửa mỗi phút mỗi người dùng.
const WINDOW_MS = 60_000;
const MAX_PER_MIN = 3;
const hits = new Map<string, number[]>();
function allow(uid: string): boolean {
  const now = Date.now();
  const recent = (hits.get(uid) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_MIN) {
    hits.set(uid, recent);
    return false;
  }
  recent.push(now);
  hits.set(uid, recent);
  if (hits.size > 500) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

interface AuthContext {
  userId: string;
  tenantId: string;
  permissionCodes: string[];
  userClient: SupabaseClient;
  svc: SupabaseClient;
}

/** Xác thực JWT, kiểm quyền ai.use và xác định nhà xe của người dùng. */
async function requireAuth(req: Request): Promise<AuthContext> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) {
    throw new ReaderError(401, 'Vui lòng đăng nhập để dùng AI Studio.');
  }
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: uData, error: uErr } = await userClient.auth.getUser();
  if (uErr || !uData?.user) {
    throw new ReaderError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }
  const { data: permissionRows, error: permErr } = await userClient.rpc(
    'my_permissions',
  );
  if (permErr || !Array.isArray(permissionRows)) {
    throw new ReaderError(403, 'Không xác minh được quyền AI Studio.');
  }
  const permissionCodes = permissionRows
    .map((row: { permission_code?: unknown }) => String(row?.permission_code ?? ''))
    .filter(Boolean);
  if (!permissionCodes.includes('ai.use')) {
    throw new ReaderError(
      403,
      'Tài khoản chưa được cấp quyền Sử dụng AI. Vui lòng liên hệ quản trị viên.',
    );
  }
  const { data: tenantIdRow, error: tenantIdError } = await userClient.rpc(
    'my_tenant_id',
  );
  if (tenantIdError) {
    throw new ReaderError(503, 'Không xác định được nhà xe để dùng AI Studio.');
  }
  const tenantId = typeof tenantIdRow === 'string' ? tenantIdRow.trim() : '';
  if (!tenantId) {
    throw new ReaderError(503, 'Tài khoản chưa được gắn với nhà xe hợp lệ.');
  }
  if (!SERVICE_KEY) {
    throw new ReaderError(
      503,
      'Máy chủ chưa cấu hình quyền ghi kết quả AI Studio.',
    );
  }
  const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { userId: uData.user.id, tenantId, permissionCodes, userClient, svc };
}

interface AssetRow {
  id: string;
  original_path: string;
  processed_path: string | null;
  original_mime: string;
  original_size: number;
}

/**
 * Nạp ảnh AI đã tạo trước đó (chỉnh sửa nhiều lượt): dùng kết quả của một lượt trước làm ảnh cơ sở.
 * Chỉ nhận dòng "done" thuộc ĐÚNG nhà xe (RLS + bộ lọc tenant); dòng của nhà xe khác → không thấy.
 */
async function loadReferenceCreation(
  ctx: AuthContext,
  id: unknown,
): Promise<RefImage | null> {
  if (id === undefined || id === null || id === '') return null;
  const creationId = String(id);
  const { data: rowData, error } = await ctx.userClient
    .from('ai_studio_creations')
    .select('id, output_path, output_mime')
    .eq('id', creationId)
    .eq('tenant_id', ctx.tenantId)
    .eq('status', 'done')
    .maybeSingle();
  if (error || !rowData?.output_path) {
    throw new ReaderError(
      403,
      'Ảnh AI cần chỉnh tiếp không thuộc lịch sử nhà xe của bạn.',
    );
  }
  const { data: blob, error: dlErr } = await ctx.svc.storage.from(
    'company-photos',
  ).download(rowData.output_path as string);
  if (dlErr || !blob) {
    throw new ReaderError(502, 'Không đọc được tệp ảnh AI cần chỉnh tiếp.');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
    throw new ReaderError(400, 'Ảnh AI cần chỉnh tiếp vượt giới hạn 12 MiB.');
  }
  const mime = imageMime(bytes) ?? String(rowData.output_mime ?? '');
  if (!mime.startsWith('image/')) {
    throw new ReaderError(
      400,
      'Ảnh AI cần chỉnh tiếp không phải tệp ảnh hợp lệ.',
    );
  }
  return { mime, data: bytesToBase64(bytes) };
}

/** Nạp ảnh tham chiếu thật từ Thư viện ảnh nhà xe; RLS quyết định người dùng được thấy ảnh nào. */
async function loadReferenceImages(
  ctx: AuthContext,
  ids: unknown,
): Promise<RefImages> {
  if (ids === undefined || ids === null) return { images: [], ids: [] };
  if (!Array.isArray(ids) || ids.length === 0) return { images: [], ids: [] };
  if (ids.length > 3) {
    throw new ReaderError(
      400,
      'Tối đa 3 ảnh tham chiếu cho mỗi lượt chỉnh sửa.',
    );
  }
  const wanted = [...new Set(ids.map((v) => String(v)))];
  const { data: rowsData, error } = await ctx.userClient
    .from('company_photo_assets')
    .select('id, original_path, processed_path, original_mime, original_size')
    .eq('tenant_id', ctx.tenantId)
    .in('id', wanted);
  if (error) {
    throw new ReaderError(
      403,
      'Không đọc được ảnh tham chiếu từ thư viện nhà xe.',
    );
  }
  const rows = (Array.isArray(rowsData) ? rowsData : []) as unknown as AssetRow[];
  const found = new Map<string, AssetRow>();
  for (const row of rows) {
    if (row && typeof row.id === 'string') found.set(row.id, row);
  }
  for (const id of wanted) {
    if (!found.has(id)) {
      throw new ReaderError(
        403,
        'Một ảnh tham chiếu không thuộc thư viện nhà xe của bạn.',
      );
    }
  }
  const images: RefImage[] = [];
  for (const id of wanted) {
    const row = found.get(id);
    if (!row) {
      throw new ReaderError(
        403,
        'Một ảnh tham chiếu không thuộc thư viện nhà xe của bạn.',
      );
    }
    const path = row.processed_path ?? row.original_path;
    const { data: blob, error: dlErr } = await ctx.svc.storage.from(
      'company-photos',
    ).download(path);
    if (dlErr || !blob) {
      throw new ReaderError(
        502,
        'Không đọc được tệp ảnh tham chiếu trong kho ảnh nhà xe.',
      );
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
      throw new ReaderError(400, 'Ảnh tham chiếu vượt giới hạn 12 MiB.');
    }
    const mime = imageMime(bytes) ?? row.original_mime;
    if (!mime || !mime.startsWith('image/')) {
      throw new ReaderError(400, 'Ảnh tham chiếu không phải tệp ảnh hợp lệ.');
    }
    images.push({ mime, data: bytesToBase64(bytes) });
  }
  return { images, ids: wanted };
}

/** Đọc bảng màu thương hiệu của nhà xe (nếu người dùng có quyền xem) để định hướng màu nền. */
async function loadBrand(ctx: AuthContext): Promise<StudioBrand | undefined> {
  try {
    const [paletteRow, tenantRow] = await Promise.all([
      ctx.userClient.from('tenant_settings').select('value').eq(
        'key',
        'creative.palette',
      ).maybeSingle(),
      ctx.userClient.from('tenants').select('name').maybeSingle(),
    ]);
    const palette = (paletteRow.data as { value?: Record<string, unknown> } | null)?.value;
    return {
      name: (tenantRow.data as { name?: unknown } | null)?.name,
      palette: {
        background: palette?.background,
        accent: palette?.accent,
        ink: palette?.ink,
      },
    };
  } catch {
    return undefined; // không đọc được bảng màu thì bỏ qua, không chặn việc tạo ảnh
  }
}

const OUTPUT_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

interface SavedCreation {
  id: string;
  kind: StudioMode;
  aspect: string;
  prompt: string;
  mime: string;
  image: string;
  bytes: number;
  model: string;
  fallbackAttempts: number;
  fallbackReason: string | null;
  savedToLibrary: boolean;
}

/** Lưu một ảnh kết quả vào kho riêng tư của nhà xe + ghi dòng lịch sử. Chỉ máy chủ ghi. */
async function persistCreation(
  ctx: AuthContext,
  kind: StudioMode,
  aspect: string,
  prompt: string,
  refIds: string[],
  providerModel: string,
  variant: VariantResult,
  seq: number,
  fallbackAttempts = 0,
  fallbackReason: string | null = null,
  configuredModel: string,
): Promise<SavedCreation> {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(
    /\..+$/,
    '',
  ).replace('T', '-');
  const ext = OUTPUT_EXT[variant.mime] ?? 'png';
  // Hậu tố ngẫu nhiên ngắn: hai lượt chạy trong cùng một giây không ghi đè tệp của nhau (upsert:false).
  const nonce = crypto.randomUUID().slice(0, 8);
  const path = `${ctx.tenantId}/ai-studio/${stamp}-${seq}-${nonce}.${ext}`;
  const body = base64ToBytes(variant.data);
  const { error: uploadError } = await ctx.svc.storage
    .from('company-photos')
    .upload(path, body, { contentType: variant.mime, upsert: false });
  if (uploadError) {
    throw new ReaderError(
      503,
      'Không lưu được ảnh kết quả vào kho ảnh nhà xe.',
    );
  }

  const { data: inserted, error: insertError } = await ctx.svc
    .from('ai_studio_creations')
    .insert({
      tenant_id: ctx.tenantId,
      created_by: ctx.userId,
      kind,
      aspect,
      prompt,
      reference_asset_ids: refIds,
      provider: 'gemini',
      model: providerModel,
      configured_model: configuredModel,
      fallback_attempts: fallbackAttempts,
      fallback_reason: fallbackReason,
      status: 'done',
      output_path: path,
      output_mime: variant.mime,
      output_bytes: variant.bytes,
    })
    .select('id, saved_to_library')
    .single();
  if (insertError || !inserted) {
    throw new ReaderError(503, 'Không ghi được lịch sử tạo ảnh.');
  }
  return {
    id: String(inserted.id),
    kind,
    aspect,
    prompt,
    mime: variant.mime,
    image: variant.data,
    bytes: variant.bytes,
    model: providerModel,
    fallbackAttempts,
    fallbackReason,
    savedToLibrary: Boolean(inserted.saved_to_library),
  };
}

/** Lưu trạng thái thất bại theo tenant, không ghi khóa, payload provider hay nội dung ảnh vào log. */
async function persistStudioFailure(
  ctx: AuthContext,
  kind: StudioMode,
  aspect: string,
  prompt: string,
  refIds: string[],
  configuredModel: string,
  failureReason: string,
  fallbackAttempts = 0,
  fallbackReason: string | null = null,
): Promise<void> {
  await ctx.svc.from('ai_studio_creations').insert({
    tenant_id: ctx.tenantId,
    created_by: ctx.userId,
    kind,
    aspect,
    prompt,
    reference_asset_ids: refIds,
    provider: 'gemini',
    model: configuredModel,
    configured_model: configuredModel,
    fallback_attempts: Math.max(0, Math.min(2, fallbackAttempts)),
    fallback_reason: fallbackReason,
    status: 'failed',
    failure_reason: failureReason.slice(0, 500),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST' });
  try {
    const ctx = await requireAuth(req);
    const body = await req.json().catch(() => null) as
      | Record<string, unknown>
      | null;
    const action = typeof body?.action === 'string' ? body.action : '';

    // Đọc lại ảnh của một lượt tạo trong lịch sử (xem trước / tải về). RLS quyết định thấy dòng nào.
    if (action === 'open') {
      const id = typeof body?.id === 'string' ? body.id : '';
      if (!id) throw new ReaderError(400, 'Thiếu mã ảnh cần mở.');
      const { data: row, error } = await ctx.userClient
        .from('ai_studio_creations')
        .select('id, output_path, output_mime, kind, created_at')
        .eq('id', id)
        .eq('status', 'done')
        .maybeSingle();
      if (error || !row?.output_path) {
        throw new ReaderError(404, 'Không tìm thấy ảnh trong lịch sử nhà xe.');
      }
      const { data: blob, error: dlErr } = await ctx.svc.storage.from(
        'company-photos',
      ).download(row.output_path as string);
      if (dlErr || !blob) {
        throw new ReaderError(502, 'Không đọc được tệp ảnh kết quả trong kho.');
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_RESULT_BYTES) {
        throw new ReaderError(502, 'Tệp ảnh kết quả không hợp lệ.');
      }
      return json(200, {
        id: row.id,
        kind: row.kind,
        mime: imageMime(bytes) ?? (row.output_mime as string),
        image: bytesToBase64(bytes),
        name: `ai-studio-${String(row.created_at).slice(0, 19).replace(/[-:T]/g, '')}.${OUTPUT_EXT[imageMime(bytes) ?? 'image/png']}`,
      });
    }

    // Lưu ảnh đã chọn vào Thư viện ảnh nhà xe (company_photo_assets) để dùng lại trong Canvas/Infographic.
    if (action === 'save_library') {
      if (!ctx.permissionCodes.includes('settings.edit')) {
        throw new ReaderError(
          403,
          'Chỉ người có quyền chỉnh sửa cài đặt nhà xe mới được lưu ảnh vào thư viện.',
        );
      }
      const id = typeof body?.id === 'string' ? body.id : '';
      const category = typeof body?.category === 'string' ? body.category : '';
      if (!id) throw new ReaderError(400, 'Thiếu mã ảnh cần lưu.');
      const allowedCategories = [
        'xe',
        'van_phong',
        'ben_bai',
        'noi_that',
        'tien_ich',
        'nhan_dien',
      ];
      if (!allowedCategories.includes(category)) {
        throw new ReaderError(400, 'Nhóm ảnh không hợp lệ.');
      }
      const { data: row, error } = await ctx.userClient
        .from('ai_studio_creations')
        .select(
          'id, output_path, output_mime, output_bytes, prompt, saved_to_library',
        )
        .eq('id', id)
        .eq('status', 'done')
        .maybeSingle();
      if (error || !row?.output_path) {
        throw new ReaderError(404, 'Không tìm thấy ảnh trong lịch sử nhà xe.');
      }
      if (row.saved_to_library) {
        return json(200, { ok: true, alreadySaved: true });
      }
      // Ghi qua RLS client (không phải service role): policy của company_photo_assets tự chốt
      // settings.edit + đúng tenant + created_by = auth.uid() ngay trong database.
      const { data: asset, error: assetError } = await ctx.userClient
        .from('company_photo_assets')
        .insert({
          tenant_id: ctx.tenantId,
          category,
          original_path: row.output_path,
          original_mime: row.output_mime,
          original_size: row.output_bytes,
          original_name: `AI Studio · ${String(row.prompt).slice(0, 60)}`,
          created_by: ctx.userId,
        })
        .select('id')
        .single();
      if (assetError || !asset) {
        throw new ReaderError(
          503,
          'Không lưu được ảnh vào thư viện nhà xe. Ảnh vẫn còn trong lịch sử AI Studio.',
        );
      }
      await ctx.svc.from('ai_studio_creations').update({
        saved_to_library: true,
      }).eq('id', id).eq('tenant_id', ctx.tenantId);
      return json(200, { ok: true, assetId: String(asset.id) });
    }

    // Tạo ảnh mới hoặc chỉnh sửa ảnh tham chiếu.
    if (action !== 'tao_moi' && action !== 'chinh_sua') {
      throw new ReaderError(
        400,
        'Hành động không hợp lệ. Chỉ hỗ trợ tạo mới, chỉnh sửa, mở và lưu ảnh.',
      );
    }
    if (!allow(ctx.userId)) {
      throw new ReaderError(
        429,
        'Bạn tạo ảnh hơi nhanh, tối đa 3 lượt mỗi phút. Vui lòng chờ rồi thử lại.',
      );
    }
    // Phanh thứ hai tập trung trong DB (hiệu lực cả khi nhiều instance Edge Function chạy song song):
    // mỗi người dùng tối đa ~12 ảnh thành công mỗi phút (3 lượt × 4 phương án). Đếm qua RLS của chính
    // người dùng (tenant + ai.use); lỗi đọc thì fail-open, phanh in-memory vẫn hoạt động.
    if (await exceededDbRateBrake(ctx.userClient, ctx.userId)) {
      throw new ReaderError(
        429,
        'Bạn đã tạo quá nhiều ảnh trong một phút. Vui lòng chờ khoảng một phút rồi thử lại.',
      );
    }

    const normalized = normalizeStudioPrompt(body?.prompt);
    if (!normalized.ok) throw new ReaderError(400, normalized.error);
    const aspect = isStudioAspect(body?.aspect) ? body.aspect : '16:9';
    const rawVariants = Number(body?.variants ?? 2);
    const variants = Number.isFinite(rawVariants) ? Math.max(1, Math.min(4, Math.trunc(rawVariants))) : 2;

    const refs = action === 'chinh_sua' ? await loadReferenceImages(ctx, body?.referenceAssetIds) : { images: [], ids: [] };
    // Chỉnh sửa nhiều lượt: ảnh cơ sở là kết quả AI của lượt trước (nếu có), cộng ảnh thật từ thư viện.
    const baseCreation = action === 'chinh_sua' ? await loadReferenceCreation(ctx, body?.referenceCreationId) : null;
    if (baseCreation && refs.images.length > 2) {
      throw new ReaderError(
        400,
        'Khi chỉnh tiếp một ảnh AI, chỉ thêm tối đa 2 ảnh tham chiếu từ thư viện (tổng 3 ảnh).',
      );
    }
    const refImages = baseCreation ? [baseCreation, ...refs.images] : refs.images;
    if (action === 'chinh_sua' && refImages.length === 0) {
      throw new ReaderError(
        400,
        'Chỉnh sửa ảnh cần chọn ít nhất một ảnh thật từ Thư viện ảnh nhà xe, hoặc một ảnh AI đã tạo trước đó.',
      );
    }

    // Cấu hình cấp phát AI của đúng nhà xe (Super Admin gán): khóa Vault + model ảnh được cấp.
    // Không dùng khóa dùng chung, không tự chọn model ngoài danh sách được cấp.
    let runtime: Awaited<ReturnType<typeof resolveTenantAiRuntime>>;
    try {
      runtime = await resolveTenantAiRuntime(
        SERVICE_KEY,
        ctx.tenantId,
        'image',
        async (tid, capability) =>
          await ctx.svc.rpc('svc_tenant_ai_runtime_config', {
            p_tenant: tid,
            p_capability: capability,
          }),
      );
    } catch (error) {
      if (error instanceof TenantAiPolicyError) {
        throw new ReaderError(error.status, error.message);
      }
      throw error;
    }
    const model = runtime.configuredModel;
    if (!isGeminiImageModel(model)) {
      throw new ReaderError(
        503,
        'Model tạo ảnh được cấp cho nhà xe không thuộc nhóm Gemini image đã hỗ trợ.',
      );
    }
    // Vòng xoay dự phòng: chỉ model ảnh miễn phí đã xác minh trong tập được cấp.
    const approvedImageModels = runtime.fallbackModels;
    const brand = await loadBrand(ctx);

    const results: SavedCreation[] = [];
    const failures: string[] = [];
    let firstFailureStatus = 502;
    let failedFallbackAttempts = 0;
    let failedFallbackReason: string | null = null;
    for (let i = 0; i < variants; i++) {
      let reservationId: string | null = null;
      let quotaFinalized = false;
      try {
        reservationId = await reserveTenantAiQuota(
          SERVICE_KEY, ctx.tenantId, 'image', runtime.provider, model,
          async (tenant, capability, provider, modelId, units) => await ctx.svc.rpc('svc_tenant_ai_quota_reserve', {
            p_tenant: tenant, p_capability: capability, p_provider: provider, p_model_id: modelId, p_units: units, p_ttl_seconds: 1800,
          }),
        );
        const generated = await callGeminiImageWithFallback(
          runtime.apiKey, model, approvedImageModels, action, normalized.prompt, aspect, i,
          refImages, brand, !!baseCreation,
        );
        await finalizeTenantAiQuota(
          SERVICE_KEY, reservationId, true, runtime.provider, generated.model,
          async (id, success, provider, modelId, units) => await ctx.svc.rpc('svc_tenant_ai_quota_finalize', {
            p_reservation_id: id, p_success: success, p_provider: provider, p_model_id: modelId, p_consumed_units: units,
          }),
        );
        quotaFinalized = true;
        results.push(
          await persistCreation(
            ctx,
            action,
            aspect,
            normalized.prompt,
            refs.ids,
            generated.model,
            generated.variant,
            i + 1,
            generated.fallbackAttempts,
            generated.fallbackReason,
            model,
          ),
        );
      } catch (e) {
        if (reservationId && !quotaFinalized) {
          const failedModel = e instanceof StudioProviderExecutionError
            ? e.telemetry.attemptedModels[0] ?? model
            : model;
          await finalizeTenantAiQuota(
            SERVICE_KEY, reservationId, false, runtime.provider, failedModel,
            async (id, success, provider, modelId, units) => await ctx.svc.rpc('svc_tenant_ai_quota_finalize', {
              p_reservation_id: id, p_success: success, p_provider: provider, p_model_id: modelId, p_consumed_units: units,
            }),
          );
        }
        const message = e instanceof ReaderError ? e.message : 'Không tạo được ảnh từ nhà cung cấp AI.';
        if (failures.length === 0 && e instanceof ReaderError) {
          firstFailureStatus = e.status;
        }
        if (e instanceof StudioProviderExecutionError) {
          failedFallbackAttempts = e.telemetry.fallbackAttempts;
          failedFallbackReason = e.telemetry.fallbackReason;
        }
        failures.push(message);
        break; // lỗi nhà cung cấp thì dừng, không thử tiếp để tránh đốt hạn mức
      }
    }
    if (results.length === 0) {
      try {
        await persistStudioFailure(
          ctx,
          action,
          aspect,
          normalized.prompt,
          refs.ids,
          model,
          failures[0] ?? 'Nhà cung cấp AI không tạo được ảnh nào.',
          failedFallbackAttempts,
          failedFallbackReason,
        );
      } catch {
        /* preserve provider failure; history persistence is best-effort */
      }
      throw new ReaderError(
        firstFailureStatus,
        failures[0] ?? 'Nhà cung cấp AI không tạo được ảnh nào.',
      );
    }
    return json(200, {
      ok: true,
      provider: 'gemini',
      model: results[0]?.model ?? model,
      configuredModel: model,
      mode: action,
      aspect,
      variantsRequested: variants,
      creations: results,
      warnings: [
        ...results.filter((item) => item.fallbackAttempts > 0)
          .map((item) => `Một phương án đã dùng model dự phòng ${item.model} (${item.fallbackReason ?? 'provider failure'}).`),
        ...failures,
      ],
    });
  } catch (e) {
    const status = e instanceof ReaderError ? e.status : 500;
    const message = e instanceof Error ? e.message.slice(0, 400) : 'Lỗi máy chủ khi tạo ảnh.';
    return json(status, { error: message });
  }
});
