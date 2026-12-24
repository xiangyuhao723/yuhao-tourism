#!/bin/sh
# 容器里的定时备份：新建一份快照 → 推到异地 → 睡一会儿，再来。
# 由 docker compose 的 backup 服务长期运行调用。
#
# 间隔用 BACKUP_INTERVAL_SECONDS 控制（默认 6 小时）。
# 失败不退，等下一轮——备份这种活儿，"今天没备上"比"进程挂了没人管"好。
set -u

interval="${BACKUP_INTERVAL_SECONDS:-21600}"
# 兜底一个合理范围，免得填了 0 变成死循环狂打磁盘
[ "$interval" -ge 60 ] 2>/dev/null || interval=21600

echo "[backup] 定时备份启动，每 ${interval} 秒一次"
while true; do
  if node scripts/sync.mjs auto; then
    echo "[backup] 这一轮完成"
  else
    echo "[backup] 这一轮失败，等下一轮再说"
  fi
  # 顺手报一次健康度：连续好几天没备上时，日志里会连着出现这行，而不是静默
  node scripts/backup-health.mjs >/dev/null 2>&1 || echo "[backup] ⚠ 备份链路不健康，看一眼：docker compose logs backup"
  sleep "$interval"
done
