// Chuẩn hóa ảnh tải lên về cùng kích thước và định dạng với 14 ảnh gốc: 1200×750, WebP, cắt đều vào khung (không méo).
export const BANNER_W = 1200;
export const BANNER_H = 750;
export const BANNER_MAX_UPLOAD_MB = 8;

export async function toBannerWebp(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  try {
    const c = document.createElement('canvas');
    c.width = BANNER_W;
    c.height = BANNER_H;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không xử lý được ảnh');
    const s = Math.max(BANNER_W / bmp.width, BANNER_H / bmp.height);
    const dw = bmp.width * s;
    const dh = bmp.height * s;
    ctx.drawImage(bmp, (BANNER_W - dw) / 2, (BANNER_H - dh) / 2, dw, dh);
    return await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh WebP'))), 'image/webp', 0.84));
  } finally {
    bmp.close();
  }
}
