import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KB_CHUNK_SIZE, knowledgeDraftScope, knowledgeFileType, knowledgeMimeType, knowledgePath, splitKnowledgeContent, validKnowledgeDraft } from '../../src/lib/aiKnowledge.ts';

test('chỉ nhận TXT, Markdown, DOCX và PDF; kiểm tra phần mở rộng', () => {
  assert.equal(knowledgeFileType('QUY-TRINH.PDF'), 'pdf');
  assert.equal(knowledgeFileType('quy-trinh.docx'), 'docx');
  assert.equal(knowledgeFileType('quy-trinh.txt'), 'txt');
  assert.equal(knowledgeFileType('quy-trinh.md'), 'md');
  assert.equal(knowledgeFileType('quy-trinh.exe'), null);
});
test('đường dẫn tệp không bao giờ rời tenant/ai_kb/user', () => {
  const p = knowledgePath('tenant-id', 'user-id', '../../quy trình xếp xe.PDF');
  assert.match(p, /^tenant-id\/ai_kb\/user-id\/[a-f0-9-]+-quy-trinh-xep-xe\.pdf$/);
  assert.throws(() => knowledgePath('a', 'b', 'file.exe'), /Chỉ nhận/);
});
test('nội dung rỗng không tạo chỉ mục; 200k là giới hạn tổng', () => {
  assert.deepEqual(splitKnowledgeContent('  '), []);
  assert.throws(() => splitKnowledgeContent('x'.repeat(200001)), /200\.000/);
});
test('tách nhiều đoạn dưới 8k và giữ nội dung có ý nghĩa', () => {
  const body = Array.from({ length: 1800 }, (_, i) => `Dòng ${i}: nội dung tài liệu vận tải.`).join('\n');
  const chunks = splitKnowledgeContent(body);
  assert.ok(chunks.length > 1 && chunks.length <= 64);
  assert.ok(chunks.every((c) => c.length > 0 && c.length <= KB_CHUNK_SIZE));
  assert.ok(chunks[0].startsWith('Dòng 0'));
  assert.ok(chunks.at(-1)?.includes('Dòng 1799'));
});


test('MIME tri thức khớp bucket và không phụ thuộc MIME do trình duyệt đoán', () => {
  assert.equal(knowledgeMimeType('quy-trinh.TXT'), 'text/plain');
  assert.equal(knowledgeMimeType('quy-trinh.md'), 'text/markdown');
  assert.equal(knowledgeMimeType('quy-trinh.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(knowledgeMimeType('quy-trinh.pdf'), 'application/pdf');
  assert.throws(() => knowledgeMimeType('quy-trinh.exe'), /Chỉ nhận/);
});
test('giao diện lưu tài liệu, phạm vi và chỉ mục trong một RPC nguyên tử', () => {
  const screen = readFileSync('src/screens/AIKnowledgeBase.tsx', 'utf8');
  assert.match(screen, /supabase\.rpc\('ai_kb_document_save'/);
  assert.doesNotMatch(screen, /supabase\.rpc\('ai_kb_document_(create|update|scope|chunks_replace)'/);
  assert.match(screen, /p_chunks: splitKnowledgeContent\(d\.content\)/);
  assert.match(screen, /p_scope_set: true/);
});

test('nháp tài liệu mới và tài liệu đang sửa không ghi đè nhau', () => {
  assert.equal(knowledgeDraftScope(), 'new');
  assert.equal(knowledgeDraftScope('doc-a'), 'document:doc-a');
  assert.notEqual(knowledgeDraftScope('doc-a'), knowledgeDraftScope('doc-b'));
  assert.notEqual(knowledgeDraftScope('doc-a'), knowledgeDraftScope());
});

test('nháp tri thức chỉ khôi phục dữ liệu có cấu trúc, giới hạn và trạng thái hợp lệ', () => {
  const draft = { code: 'quy-trinh', title: 'Quy trình', category: 'quy_trinh', trust: 'tham_khao', content: 'Nội dung', permission: '', branch: '', files: [] };
  assert.equal(validKnowledgeDraft(draft), true);
  assert.equal(validKnowledgeDraft({ ...draft, trust: 'khac' }), false);
  assert.equal(validKnowledgeDraft({ ...draft, content: 'x'.repeat(200001) }), false);
  assert.equal(validKnowledgeDraft({ ...draft, files: ['x', null] }), false);
  assert.equal(validKnowledgeDraft(null), false);
});
