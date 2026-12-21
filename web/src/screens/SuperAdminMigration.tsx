/** Trung tâm di dời server (Host Migration Center) - Giai đoạn 3.
 *  Quy trình 8 bước: chọn nguồn/đích → kiểm tra tương thích → lập kế hoạch
 *  → backup & dry run → di dời → kiểm thử → cutover → rollback.
 *  Phạm vi di dời: frontend, backend, database, storage, auth, tenant được chọn, hoặc toàn nền tảng.
 */
import { useCallback, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import { invokeInfra, platformWriteAudit } from '../lib/superAdmin';