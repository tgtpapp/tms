// Quyết định lưu một tệp giấy tờ xe vào Lưu trữ hồ sơ (thuần, không gọi máy chủ – để kiểm thử được).
// Nguyên tắc: mỗi nội dung chỉ có 1 bản đang hiện; nội dung trùng thì dùng lại bản đã có, không tải lên thêm;
// bản cũ bị thay thì ẩn (vẫn giữ), không xóa.

export interface SavedRow {
  id: string;
  folderId: string | null;
  sig: string;   // dấu nội dung + thư mục + thông tin giấy (ghi trong ghi chú)
  hash: string | null;   // SHA-256 nội dung tệp (ghi trong ghi chú)
}

export type Step =
  | { kind: 'keep'; id: string }                                  // đã có đúng bản này
  | { kind: 'touch'; id: string }                                 // cùng nội dung, đổi thông tin giấy: cập nhật bản đang có
  | { kind: 'reuse'; id: string; supersede: string | null }       // trùng nội dung với bản đang có: không tải lên; ẩn bản cũ của khóa này nếu có
  | { kind: 'upload'; replaceId: string | null };                 // nội dung mới: tải lên; bản cũ của khóa này (nếu có) được thay

export function planFile(p: {
  cur: SavedRow | undefined;      // bản đang lưu cho đúng khóa tệp này (gt:<giấy>:<stt>)
  sig: string;                    // dấu của trạng thái hiện tại
  sameHash: SavedRow | undefined; // bản đang hiện trong cùng thư mục có đúng nội dung này
}): Step {
  const { cur, sig, sameHash } = p;
  if (cur && cur.sig === sig) return { kind: 'keep', id: cur.id };
  if (sameHash && cur && sameHash.id === cur.id) return { kind: 'touch', id: cur.id };
  if (sameHash) return { kind: 'reuse', id: sameHash.id, supersede: cur?.id ?? null };
  return { kind: 'upload', replaceId: cur?.id ?? null };
}

/** Đọc khóa, dấu và mã nội dung từ ghi chú bản đã lưu. */
export function parseNote(note: string | null | undefined): { key: string | null; sig: string; hash: string | null } {
  const t = note ?? '';
  return {
    key: /\[(gt:[0-9a-f-]+:\d+)\]/.exec(t)?.[1] ?? null,
    sig: /sig:([a-z0-9]+)/.exec(t)?.[1] ?? '',
    hash: /h:([0-9a-f]{64})/.exec(t)?.[1] ?? null,
  };
}
