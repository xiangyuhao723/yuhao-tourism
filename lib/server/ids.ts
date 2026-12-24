/**
 * URL 里的 id 有时是编码过的、有时是解码过的：
 *
 * - route handler（app/api 下的 route.ts）拿到的 params 是**解码过**的；
 * - page（app 下的 page.tsx）拿到的却是**没解码**的（Next 15 的行为）。
 *
 * 我们的位置 id 带中文（loc_京都_伏见稻荷），编码与否差一截，
 * 直接拿去做数据库查询就查不到，分享链接会 404。
 *
 * 所以查之前先按原样试，再试解码后的；两个都不行才算没有。
 */
export function matchId<T>(raw: string, lookup: (id: string) => T | null | undefined): { id: string; value: T } | null {
  const first = lookup(raw);
  if (first != null) return { id: raw, value: first };

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* 不是合法的百分号编码，就用原样 */
  }
  if (decoded !== raw) {
    const second = lookup(decoded);
    if (second != null) return { id: decoded, value: second };
  }
  return null;
}
