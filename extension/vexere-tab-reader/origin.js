// Chính sách origin được phép gửi lệnh tới extension TMS.
// Cho phép domain Production và các deployment Preview thuộc cùng Cloudflare Pages project.
export function isAllowedAppOrigin(value) {
  let url;
  try { url = new URL(value ?? ''); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  return url.hostname === 'thinhphat.pages.dev'
    || url.hostname.endsWith('.thinhphat.pages.dev');
}
