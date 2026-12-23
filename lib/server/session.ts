/**
 * 会话密钥（SESSION_SECRET）——单独放一个文件，是为了能脱离 Next 单独测试：
 * auth.ts 里 import 了 next/headers，普通 Node 脚本跑不起来。
 */

export interface SecretStatus {
  ok: boolean;
  reason?: string;
}

/**
 * 检查会话密钥是否可用。
 *
 * 生产环境**不允许**用兜底密钥：这个代码仓库是公开的，"dev-only-secret" 等于写在网上的
 * 签名密钥 —— 任何人都能用它伪造出后台 cookie。所以生产环境缺 SESSION_SECRET（或太短）时，
 * 后台彻底不可用（不签发、也不认任何 cookie），公开页面照常工作。
 * 本地开发没配也能跑，省得每次起服务都配一遍。
 */
export function sessionSecretStatus(env: NodeJS.ProcessEnv = process.env): SecretStatus {
  const s = env.SESSION_SECRET?.trim();
  const production = env.NODE_ENV === "production";
  if (!s) {
    return production
      ? { ok: false, reason: "生产环境必须配置 SESSION_SECRET（随机长串，>=16 字符）" }
      : { ok: true };
  }
  if (production && s.length < 16) {
    return { ok: false, reason: `SESSION_SECRET 太短（${s.length} 字符），至少 16 个` };
  }
  return { ok: true };
}

/** 取会话密钥；不可用时抛错（调用方据此拒绝鉴权，而不是用一个全世界都知道的值） */
export function sessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const status = sessionSecretStatus(env);
  if (!status.ok) throw new Error(status.reason ?? "SESSION_SECRET 未配置");
  return env.SESSION_SECRET?.trim() || "dev-only-secret";
}
