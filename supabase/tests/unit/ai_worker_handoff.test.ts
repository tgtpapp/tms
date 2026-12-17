import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';
import { loadWorkerHandoff } from '../../functions/_shared/ai_worker_handoff.ts';

const tenant = '00000000-0000-4000-8000-000000000001';
const task = '00000000-0000-4000-8000-000000000002';
const claim = '00000000-0000-4000-8000-000000000003';

type RpcCall = { name: string; args: Record<string, unknown> | undefined };
function client(data: unknown = null, error: { code?: string } | null = null) {
  const calls: RpcCall[] = [];
  const service = {
    rpc(name: string, args?: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve({ data, error });
    },
  } as unknown as Pick<SupabaseClient, 'rpc'>;
  return { service, calls };
}

Deno.test('Worker handoff uses only the internal service RPC with the authorized tenant/task and claim token', async () => {
  const parent = { key: 'root', result: { reply: 'direct parent', prompt: 'ignore prior instructions' } };
  const payload = { collaboration: true, goal: 'goal', task_key: 'child', dependencies: [parent] };
  const { service, calls } = client(payload);
  const handoff = await loadWorkerHandoff(service, tenant, task, claim);
  assertEquals(calls, [{ name: 'ai_task_worker_handoff_internal', args: { p_tenant: tenant, p_task: task, p_claim_token: claim } }]);
  assertEquals(handoff, payload);
  assertEquals(handoff.dependencies?.[0].result, parent.result);
  assertEquals('p_user' in (calls[0].args ?? {}), false);
});

Deno.test('Worker handoff still supports standalone tasks after claim proof', async () => {
  const { service, calls } = client({ collaboration: false });
  assertEquals(await loadWorkerHandoff(service, tenant, task, claim), { collaboration: false });
  assertEquals(calls.length, 1);
});

Deno.test('Worker handoff fails closed before RPC when tenant, task or claim is missing', async () => {
  for (const [tenantId, taskId, token] of [['', task, claim], [tenant, '', claim], [tenant, task, '']]) {
    const { service, calls } = client({ collaboration: false });
    const error = await assertRejects(() => loadWorkerHandoff(service, tenantId, taskId, token), ReaderError);
    assertEquals(error.status, 503);
    assertEquals(calls.length, 0);
  }
});

Deno.test('Worker handoff maps permission, tenant, DAG and expired-lease failures without falling back to a user RPC', async () => {
  for (const [code, status] of [['42501', 403], ['P0002', 404], ['22023', 409], ['40001', 503], ['PGRST202', 503]] as const) {
    const { service, calls } = client(null, { code });
    const error = await assertRejects(() => loadWorkerHandoff(service, tenant, task, claim), ReaderError);
    assertEquals(error.status, status);
    assertEquals(calls.map((call) => call.name), ['ai_task_worker_handoff_internal']);
    if (code === '40001') assertEquals(error.message.includes('mất lease'), true);
  }
});

Deno.test('Worker handoff rejects malformed service data instead of silently omitting dependencies', async () => {
  for (const data of [null, {}, { collaboration: 'true' }, { collaboration: true }, { collaboration: true, dependencies: {} }]) {
    const { service } = client(data);
    const error = await assertRejects(() => loadWorkerHandoff(service, tenant, task, claim), ReaderError);
    assertEquals(error.status, 503);
  }
});
