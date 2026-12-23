export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startWorker } = await import("./lib/server/jobs");
    startWorker();
    // 生产环境缺会话密钥时，后台整体停用——这里先把话说清楚，别等用户发现登不进去
    const { sessionSecretStatus } = await import("./lib/server/auth");
    const status = sessionSecretStatus();
    if (!status.ok) {
      console.error(
        `[御好旅行] 后台已停用：${status.reason}\n` +
          "  公开页面照常工作，但任何人都无法登录后台。配置好 SESSION_SECRET 后重启即可。",
      );
    }
  }
}
