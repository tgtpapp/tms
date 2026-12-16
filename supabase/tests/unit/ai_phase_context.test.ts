import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { intelligenceMetric, knowledgeContextText, knowledgeIntent, knowledgeSearchTerms, knowledgeSourceLines, loadAiIntelligenceContext, loadAiKnowledgeContext, persistKnowledgeSources } from '../../functions/_shared/ai_phase_context.ts';

Deno.test('Knowledge intent and search terms are Vietnamese-aware', () => {
  assertEquals(knowledgeIntent('Cho tôi quy trình xếp xe'), true);
  assertEquals(knowledgeIntent('Hôm nay có bao nhiêu chuyến?'), false);
  assertEquals(knowledgeSearchTerms('Hãy tìm tài liệu nội bộ về quy trình xếp xe'), 'quy trình xếp xe');
});
Deno.test('Knowledge never queries without ai.kb.read', async () => {
  let called = false;
  const db = { rpc: () => { called = true; return Promise.resolve({ data: [], error: null }); } } as unknown as SupabaseClient;
  const result = await loadAiKnowledgeContext(db, 'Quy trình xếp xe', []);
  assertEquals(called, false);
  assertStringIncludes(result.text, 'chưa có ai.kb.read');
});
Deno.test('Knowledge search returns source identifiers and citation uses exact excerpt', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const source = { document_id: 'doc', chunk_id: 'chunk', title: 'Quy trình', document_code: 'qt', version: 2, trust: 'chinh_thuc', body: 'Xếp xe theo sức chứa.' };
  const db = { rpc: (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return Promise.resolve({ data: name === 'ai_kb_search' ? [source] : 'citation', error: null }); } } as unknown as SupabaseClient;
  const result = await loadAiKnowledgeContext(db, 'Quy trình xếp xe', ['ai.kb.read']);
  assertEquals(result.sources.length, 1);
  assertStringIncludes(knowledgeContextText(result.sources), 'chunk=chunk');
  assertStringIncludes(knowledgeSourceLines(result.sources), 'qt v2');
  assertEquals((await persistKnowledgeSources(db, result.sources, 'task')).length, 1);
  assertEquals(calls[1].name, 'ai_kb_cite');
  assertEquals(calls[1].args.p_quote, source.body);
  assertEquals(calls[1].args.p_task, 'task');
});
Deno.test('Knowledge never presents sources that failed current permission checks', async () => {
  const source = { document_id: 'doc', chunk_id: 'chunk', title: 'Quy trình', document_code: 'qt', version: 1, trust: 'tham_khao', body: 'Nội dung' };
  const db = { rpc: () => Promise.resolve({ data: null, error: { message: 'denied' } }) } as unknown as SupabaseClient;
  assertEquals(await persistKnowledgeSources(db, [source]), []);
});
Deno.test('Intelligence maps fixed metrics and never queries without tenant permissions', async () => {
  assertEquals(intelligenceMetric('Phân tích doanh thu tháng này'), 'doanh_thu');
  assertEquals(intelligenceMetric('Dự báo bảo dưỡng'), 'du_bao_bao_duong');
  assertEquals(intelligenceMetric('Xin chào'), null);
  let called = false;
  const db = { rpc: () => { called = true; return Promise.resolve({ data: null, error: null }); } } as unknown as SupabaseClient;
  assertStringIncludes(await loadAiIntelligenceContext(db, 'Phân tích doanh thu', ['ai.intel.view']), 'cần ai.intel.view và ai.analyze');
  assertEquals(called, false);
});
