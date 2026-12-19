// Giữ tham chiếu cũ cho dòng không đổi khi nạp lại dữ liệu (dùng trong màn Điều hành).
/** Giữ nguyên tham chiếu của dòng không đổi (so sánh nông theo từng trường). Trả về đúng mảng cũ nếu không có gì đổi,
 *  nhờ đó React bỏ qua render khi nạp lại dữ liệu y hệt, và các chuyến không liên quan không bị vẽ lại. */
export function reuseSame<T extends object>(prev: T[], next: T[], key: (x: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const p of prev) byKey.set(key(p), p);
  let changed = prev.length !== next.length;
  const out = next.map((n, i) => {
    const o = byKey.get(key(n));
    const v = o && shallowSame(o, n) ? o : n;
    if (v !== prev[i]) changed = true;
    return v;
  });
  return changed ? out : prev;
}
export function shallowSame(a: object, b: object): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}
