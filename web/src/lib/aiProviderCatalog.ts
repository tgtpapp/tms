// SA04 – Danh mục nhà cung cấp & model AI cấp nền tảng (chỉ dữ liệu hiển thị, không chứa khóa).
//
// Danh mục này là nguồn chọn model trong giao diện Super Admin: quản trị viên chọn từ danh sách
// theo nhà cung cấp thay vì tự nhập mã model. Trạng thái chi phí ở đây chỉ là gợi ý ban đầu;
// model chỉ được coi là miễn phí để chạy tự động khi Super Admin xác minh trên registry
// (cost_status='free_verified' kèm URL nguồn giá trong database).
// Mirror của seed trong migration 20270120000000_sa04_ai_platform_center.sql.

export type AiProviderCode = 'gemini' | 'groq' | 'cloudflare' | 'mistral';
export type AiCapability = 'text' | 'image' | 'audio' | 'embedding';
export type AiCostStatus = 'free_verified' | 'free_quota' | 'paid' | 'trial_quota' | 'unknown';

export interface AiCatalogModel {
  modelId: string;
  displayName: string;
  capability: AiCapability;
  /** Gợi ý trạng thái chi phí ban đầu; giá trị thật nằm ở registry database. */
  costStatus: Exclude<AiCostStatus, 'free_verified'>;
  pricingSourceUrl: string;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface AiProviderInfo {
  code: AiProviderCode;
  displayName: string;
  endpoint: string;
  apiType: string;
  authDescription: string;
  fallbackSupported: boolean;
  docsUrl: string;
  /** Các secret_key cấp nền tảng cần có trong Vault (không bao giờ hiển thị giá trị). */
  secretKeys: string[];
  models: AiCatalogModel[];
}

const GEMINI_PRICING = 'https://ai.google.dev/gemini-api/docs/pricing';
const GROQ_PRICING = 'https://console.groq.com/docs/models';
const CF_PRICING = 'https://developers.cloudflare.com/workers-ai/platform/pricing';
const MISTRAL_PRICING = 'https://docs.mistral.ai/inference/pricing';

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    code: 'gemini',
    displayName: 'Google Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    apiType: 'Gemini REST (generateContent)',
    authDescription: 'API Key qua header x-goog-api-key',
    fallbackSupported: true,
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    secretKeys: ['api_key'],
    models: [
      { modelId: 'gemini-helium', displayName: 'Gemini Helium', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-3.6-flash', displayName: 'Gemini 3.6 Flash', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-flash-latest', displayName: 'Gemini Flash (latest)', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
      { modelId: 'gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image', capability: 'image', costStatus: 'unknown', pricingSourceUrl: GEMINI_PRICING },
    ],
  },
  {
    code: 'groq',
    displayName: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1',
    apiType: 'OpenAI-compatible (chat/completions)',
    authDescription: 'API Key qua header Authorization: Bearer',
    fallbackSupported: true,
    docsUrl: 'https://console.groq.com/docs',
    secretKeys: ['api_key'],
    models: [
      { modelId: 'openai/gpt-oss-120b', displayName: 'GPT OSS 120B (Groq)', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GROQ_PRICING },
      { modelId: 'openai/gpt-oss-20b', displayName: 'GPT OSS 20B (Groq)', capability: 'text', costStatus: 'unknown', pricingSourceUrl: GROQ_PRICING },
    ],
  },
  {
    code: 'cloudflare',
    displayName: 'Cloudflare Workers AI',
    endpoint: 'https://api.cloudflare.com/client/v4',
    apiType: 'Workers AI REST (/accounts/{id}/ai/run/{model})',
    authDescription: 'API Token + Account ID',
    fallbackSupported: true,
    docsUrl: 'https://developers.cloudflare.com/workers-ai/',
    secretKeys: ['api_token', 'account_id'],
    models: [
      { modelId: '@cf/meta/llama-3.1-8b-instruct', displayName: 'Llama 3.1 8B Instruct (Workers AI)', capability: 'text', costStatus: 'free_quota', pricingSourceUrl: CF_PRICING },
      { modelId: '@cf/black-forest-labs/flux-1-schnell', displayName: 'FLUX.1 Schnell (Workers AI)', capability: 'image', costStatus: 'free_quota', pricingSourceUrl: CF_PRICING },
    ],
  },
  {
    code: 'mistral',
    displayName: 'Mistral AI',
    endpoint: 'https://api.mistral.ai/v1',
    apiType: 'Mistral REST (chat/completions)',
    authDescription: 'API Key qua header Authorization: Bearer',
    fallbackSupported: true,
    docsUrl: 'https://docs.mistral.ai/',
    secretKeys: ['api_key'],
    models: [
      { modelId: 'mistral-small-latest', displayName: 'Mistral Small (latest)', capability: 'text', costStatus: 'paid', pricingSourceUrl: MISTRAL_PRICING },
      { modelId: 'mistral-medium-latest', displayName: 'Mistral Medium (latest)', capability: 'text', costStatus: 'paid', pricingSourceUrl: MISTRAL_PRICING },
    ],
  },
];

export function isAiProviderCode(value: string): value is AiProviderCode {
  return AI_PROVIDERS.some((p) => p.code === value);
}

export function providerInfo(code: string): AiProviderInfo | undefined {
  return AI_PROVIDERS.find((p) => p.code === code);
}

export function catalogModel(provider: string, modelId: string): AiCatalogModel | undefined {
  return providerInfo(provider)?.models.find((m) => m.modelId === modelId);
}

export const COST_STATUS_LABEL: Record<AiCostStatus, string> = {
  free_verified: 'Miễn phí đã xác minh',
  free_quota: 'Miễn phí theo hạn mức',
  paid: 'Có phí theo lượt dùng',
  trial_quota: 'Hạn mức dùng thử',
  unknown: 'Chưa xác minh chi phí',
};
