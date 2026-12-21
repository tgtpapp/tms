// Helpers gọi RPC / Edge Function dành cho Super Admin (platform level).
// Mọi hàm đều kiểm tra is_platform_admin phía database trước khi thực hiện.
import { supabase, rpc, adminUsers, errMsg } from './supabase';

export interface PlatformAiModel {
  id: string;
  provider: string;
  model_id: string;
  capability: 'text' | 'image' | 'audio' | 'embedding';
  free_tier: boolean;
  enabled: boolean;
  fallback_priority: number;
  free_source_url: string | null;
  free_verified_at: string | null;
  free_verified_by: string | null;