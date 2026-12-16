export const MAX_KB_FILE = 8 * 1024 * 1024;
export const KB_CHUNK_SIZE = 7500;
export function knowledgeFileType(name: string): 'txt' | 'md' | 'docx' | 'pdf' | null {
  const ext = name.split('.').pop()?.toLowerCase(); return ext === 'txt' || ext === 'md' || ext === 'docx' || ext === 'pdf' ? ext : null;
}
export function knowledgeMimeType(name: string): string {
  const kind = knowledgeFileType(name);
  if (kind === 'txt') return 'text/plain';
  if (kind === 'md') return 'text/markdown';
  if (kind === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (kind === 'pdf') return 'application/pdf';
  throw new Error('Chỉ nhận TXT, Markdown, DOCX hoặc PDF.');
}
export function splitKnowledgeContent(text: string): string[] {
  const clean = text.trim(); if (!clean) return [];
  if (clean.length > 200000) throw new Error('Nội dung tài liệu tối đa 200.000 ký tự.');
  const parts: string[] = []; let rest = clean;
  while (rest.length > KB_CHUNK_SIZE) {
    let split = rest.lastIndexOf('\n\n', KB_CHUNK_SIZE);
    if (split < KB_CHUNK_SIZE / 2) split = rest.lastIndexOf('\n', KB_CHUNK_SIZE);
    if (split < KB_CHUNK_SIZE / 2) split = rest.lastIndexOf(' ', KB_CHUNK_SIZE);
    if (split < KB_CHUNK_SIZE / 2) split = KB_CHUNK_SIZE;
    if (split > 0 && /[\uD800-\uDBFF]/.test(rest[split - 1]) && /[\uDC00-\uDFFF]/.test(rest[split] ?? '')) split--;
    parts.push(rest.slice(0, split).trim()); rest = rest.slice(split).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}
export function knowledgePath(tenant: string, user: string, name: string): string {
  const ext = knowledgeFileType(name); if (!ext) throw new Error('Chỉ nhận TXT, Markdown, DOCX hoặc PDF.');
  const safe = name.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'tai-lieu';
  return `${tenant}/ai_kb/${user}/${crypto.randomUUID()}-${safe}.${ext}`;
}
export function knowledgeTextFromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style').forEach((el) => el.remove());
  doc.querySelectorAll('p,div,li,tr').forEach((el) => el.append(doc.createTextNode('\n')));
  return (doc.body.textContent ?? '').replace(/[\t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export async function readKnowledgeFile(file: File): Promise<string> {
  const kind = knowledgeFileType(file.name); if (!kind) throw new Error('Chỉ nhận TXT, Markdown, DOCX hoặc PDF.');
  if (file.size > MAX_KB_FILE) throw new Error('Tệp tối đa 8 MB.');
  if (kind === 'txt' || kind === 'md') return (await file.text()).trim();
  if (kind === 'docx') { const { docxToHtml } = await import('./docx'); return knowledgeTextFromHtml(await docxToHtml(file)); }
  const { pdfText } = await import('./pdfRender'); return pdfText(new Uint8Array(await file.arrayBuffer()));
}
