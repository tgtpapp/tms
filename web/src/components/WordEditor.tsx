// Soạn thảo văn bản tự do (mod Văn bản): trình soạn TinyMCE (tự host, tiếng Việt) trên tờ A4 đúng lề NĐ 30/2020.
// Mở file Word làm bản nháp, sửa trực tiếp, chèn ô điền tự động {…}, chèn Quốc hiệu & Tiêu ngữ, chèn chữ ký
// (vẽ bằng ngón tay hoặc chuột), nhờ AI sửa theo yêu cầu (người soạn xem lại rồi mới lưu).
import { sanitizeHtml } from '../lib/sanitize';
import { useEffect, useId, useRef, useState } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import tinymce from 'tinymce/tinymce';
import type { Editor } from 'tinymce';
import 'tinymce/icons/default';
import 'tinymce/themes/silver';
import 'tinymce/models/dom';
import 'tinymce/plugins/lists';
import 'tinymce/plugins/table';
import 'tinymce/plugins/image';
import 'tinymce/skins/ui/oxide/skin.min.css';
import { docxToHtml } from '../lib/docx';
import { EDITOR_CONTENT_CSS, QUOC_HIEU_HTML, signatureImgHtml } from '../lib/docSheet';
import { FIELDS } from '../lib/officialDocs';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { SignaturePad } from './SignaturePad';

export function WordEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const toast = useToast();
  const uid = useId().replace(/:/g, '');
  const box = useRef<HTMLTextAreaElement>(null);
  const edRef = useRef<Editor | null>(null);
  const htmlRef = useRef(html);            // nội dung mới nhất từ bên ngoài (khi chưa khởi tạo xong trình soạn)
  const changeRef = useRef(onChange);
  const pending = useRef<string | null>(null);   // nội dung thay cả khối (mở Word / AI / hoàn tác), đẩy vào trình soạn ở lần vẽ kế
  const bookmark = useRef<unknown>(null);        // vị trí con trỏ lúc bấm "Chèn chữ ký"
  const [ver, setVer] = useState(0);
  const [ready, setReady] = useState(false);
  const [sig, setSig] = useState(false);
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  changeRef.current = onChange;
  htmlRef.current = html;

  // Khởi tạo trình soạn một lần; hủy khi rời màn hình
  useEffect(() => {
    let alive = true;
    const el = box.current;
    if (!el) return;
    const sync = () => { const ed = edRef.current; if (ed) changeRef.current(ed.getContent()); };
    void (async () => {
      // Gói tiếng Việt của TinyMCE gọi biến toàn cục `tinymce` nên phải gán trước khi nạp
      (window as unknown as { tinymce: unknown }).tinymce = tinymce;
      await import('tinymce-i18n/langs8/vi');
      if (!alive) return;
      await tinymce.init({
        target: el,
        id: `ed-${uid}`,
        license_key: 'gpl',
        language: 'vi',
        skin: false,
        content_css: false,
        content_style: EDITOR_CONTENT_CSS,
        plugins: 'lists table image',
        paste_data_images: true,
        menubar: 'edit insert table format',
        toolbar: 'undo redo | fontfamily fontsize | bold italic underline forecolor | alignleft aligncenter alignright alignjustify | bullist numlist | table image | fieldsMenu quocHieuBtn chuKyBtn',
        toolbar_mode: 'scrolling',
        toolbar_sticky: true,
        min_height: 620,
        statusbar: true,
        branding: false,
        promotion: false,
        entity_encoding: 'raw',
        forced_root_block: 'p',
        font_family_formats: 'Times New Roman=times new roman,times,serif;Arial=arial,helvetica,sans-serif;Calibri=calibri,sans-serif;Tahoma=tahoma,sans-serif',
        font_size_formats: '10pt 11pt 12pt 13pt 14pt 16pt 18pt',
        images_upload_handler: (info) => Promise.resolve(`data:${info.blob().type};base64,${info.base64()}`),
        setup: (ed) => {
          edRef.current = ed;
          ed.ui.registry.addMenuButton('fieldsMenu', {
            text: 'Ô tự điền',
            tooltip: 'Chèn ô điền tự động (thay bằng thông tin thật khi xem, in, lưu)',
            fetch: (cb) => cb(FIELDS.map(([k, l]) => ({ type: 'menuitem', text: `${k} · ${l}`, onAction: () => ed.insertContent(k) }))),
          });
          ed.ui.registry.addButton('quocHieuBtn', {
            text: 'Quốc hiệu',
            tooltip: 'Chèn Quốc hiệu & Tiêu ngữ (bảng 2 cột không viền)',
            onAction: () => ed.insertContent(QUOC_HIEU_HTML),
          });
          ed.ui.registry.addButton('chuKyBtn', {
            text: 'Chữ ký',
            tooltip: 'Chèn chữ ký (ký bằng ngón tay hoặc chuột)',
            onAction: () => { bookmark.current = ed.selection.getBookmark(2, true); setSig(true); },
          });
          ed.on('init', () => { ed.setContent(sanitizeHtml(htmlRef.current || '')); setReady(true); });
          ed.on('input change undo redo keyup paste', sync);
        },
      }).then((eds) => {
        if (!alive && eds[0]) eds[0].remove();
      });
    })();
    return () => {
      alive = false;
      edRef.current?.remove();
      edRef.current = null;
      setReady(false);
    };
  }, [uid]);

  // Thay cả nội dung (mở Word / AI / hoàn tác): đẩy vào trình soạn
  useEffect(() => {
    const ed = edRef.current;
    if (!ed || pending.current === null) return;
    ed.setContent(pending.current);
    pending.current = null;
  }, [ver, ready]);

  const current = () => edRef.current?.getContent() ?? html;
  const replaceAll = (h: string) => { const s = sanitizeHtml(h); pending.current = s; onChange(s); setVer((v) => v + 1); };

  function insertSignature(dataUrl: string) {
    setSig(false);
    const ed = edRef.current;
    if (!ed) return;
    ed.focus();
    if (bookmark.current) ed.selection.moveToBookmark(bookmark.current as never);
    ed.insertContent(signatureImgHtml(dataUrl));
    bookmark.current = null;
  }

  async function open(file: File) {
    setBusy('Đang đọc file Word…');
    try { const h = await docxToHtml(file); setUndo(current()); replaceAll(h); toast('ok', `Đã mở ${file.name}`); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  async function ai() {
    if (!ask.trim()) return toast('error', 'Ghi yêu cầu cho AI, vd: "Soạn quyết định khen thưởng lái xe {Họ tên} 2.000.000 đồng vì chạy an toàn cả năm"');
    setBusy('AI đang soạn…');
    try {
      const { data, error } = await supabase.functions.invoke('doc-writer', { body: { html: current(), instruction: ask } });
      if (error) {
        const msg = error instanceof FunctionsHttpError ? ((await error.context.json().catch(() => null)) as { error?: string } | null)?.error : null;
        throw new Error(msg ?? 'AI chưa soạn được, thử lại sau');
      }
      setUndo(current());
      replaceAll((data as { html: string }).html);
      toast('ok', 'AI đã sửa văn bản. Xem lại kỹ trước khi lưu');
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }

  return (
    <div className="word-ed">
      <div className="word-bar">
        <label className="upload"><span>📄 Mở file Word (.docx)</span>
          <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" aria-label="Mở file Word"
                 onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} /></label>
        {undo !== null && <button type="button" className="btn small" onClick={() => { const u = undo; setUndo(null); replaceAll(u); }}>↶ Hoàn tác (mở Word / AI)</button>}
      </div>
      <div className="word-stage">
        <textarea ref={box} defaultValue={html} aria-label="Nội dung văn bản" />
      </div>
      <div className="word-ai">
        <textarea rows={2} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="Yêu cầu cho AI"
                  placeholder='Nhờ AI soạn / sửa theo nhu cầu nhà xe, vd: "Soạn quyết định điều động {Họ tên} sang tuyến Biên Hòa - Vũng Tàu từ 01/12" hoặc "Sửa lại cho trang trọng, thêm điều khoản thi hành"' />
        <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void ai()}>✨ AI soạn / sửa</button>
      </div>
      {busy && <p className="upload">{busy}</p>}
      {sig && <SignaturePad onClose={() => setSig(false)} onSave={insertSignature} />}
      <p className="small muted">Các ô {'{…}'} (vd {'{Họ tên}'}, {'{Số văn bản}'}, {'{Ngày ký}'}, {'{Chữ ký giám đốc}'}) tự thay bằng thông tin thật khi xem, in, lưu: chọn người ở ô "Người liên quan".
        Số văn bản cấp khi lưu. AI có thể sai: luôn đọc lại trước khi lưu.</p>
    </div>
  );
}
