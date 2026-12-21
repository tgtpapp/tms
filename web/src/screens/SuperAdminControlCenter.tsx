/** Super Admin Control Center – trung tâm quản trị cấp nền tảng.
 *  Tách biệt hoàn toàn khỏi giao diện nghiệp vụ của từng nhà xe (tenant).
 *  Chỉ hiển thị khi `is_platform_admin` = true (xem App.tsx).
 */
import { useState } from 'react';
import { config } from '../config';
import { supabase } from '../lib/supabase';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';
import { SuperAdminInfrastructure } from './SuperAdminInfrastructure';
import { SuperAdminAiModels } from './SuperAdminAiModels';
import { SuperAdminMigration } from './SuperAdminMigration';
import { SuperAdminAccounts } from './SuperAdminAccounts';
import { SuperAdminAudit } from './SuperAdminAudit';

type Tab =
  | 'overview'
  | 'tenants'
  | 'infrastructure'
  | 'ai_models'
  | 'migration'
  | 'accounts'
  | 'audit';