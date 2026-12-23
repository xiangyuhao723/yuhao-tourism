import { NextResponse } from "next/server";
import { isThemeId } from "@/lib/themes";
import { defaultTheme, setDefaultTheme } from "@/lib/server/settings";
import { isAdmin } from "@/lib/server/auth";

/** GET → 站长定的默认配色 */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  return NextResponse.json({ defaultTheme: defaultTheme() });
}

/** PUT {theme:"celadon"} → 改默认配色。只影响没自己选过的访客 */
export async function PUT(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { theme?: unknown };
  // 非法值要报错，不能悄悄写成兜底那套
  if (!isThemeId(body.theme)) {
    return NextResponse.json({ error: "没有这套配色" }, { status: 400 });
  }
  setDefaultTheme(body.theme);
  return NextResponse.json({ ok: true, defaultTheme: body.theme });
}
