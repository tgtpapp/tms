/** Quản lý hạ tầng (Infrastructure Management) - Giai đoạn 2.
 *  Provider-independent: mỗi nhà cung cấp kết nối qua adapter/lớp tích hợp.
 *  Bí mật (credentials) không đọc trực tiếp từ frontend; chỉ gửi qua Edge Function.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import {
  invokeInfra,
  listInfrastructure,
  platformWriteAudit,
  type InfraRow,
  type InfraHealthResult,
} from '../lib/superAdmin';