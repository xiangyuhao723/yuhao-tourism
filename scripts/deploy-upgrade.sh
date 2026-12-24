#!/usr/bin/env bash
# 升级流程：备份 → 重建 → 起新容器 → 自检。
#
# 关键点：**先备份再动容器**。数据在卷 yh-data 里，重建容器不影响它；
# 但万一新代码有毛病，回滚只需要把镜像换回去，数据一个字都不会动。
#
#   ./scripts/deploy-upgrade.sh https://你的域名
set -euo pipefail
cd "$(dirname "$0")/.."

SITE_URL="${1:-${SITE_URL:-}}"
if [ -z "$SITE_URL" ]; then
  echo "用法：$0 https://你的域名   （或先 export SITE_URL=...）" >&2
  exit 2
fi

echo "== 1/7 备份链路健康度（不健康就先别升级）"
# 本机有快照 + 包能读出 manifest + 异地真有副本，三件都过才继续。
# 备份坏了还去重建容器，等于把唯一的回滚点也赌掉。
docker compose exec -T web node scripts/backup-health.mjs || {
  echo "备份链路不健康。至少先手工补一份并推到异地再升级："
  echo "  docker compose exec web npm run backup:predeploy"
  exit 1
}

echo "== 2/7 升级前备份，并推一份到异地"
docker compose exec -T web npm run backup:predeploy

echo "== 3/7 拉新代码"
git pull --ff-only

echo "== 4/7 重建镜像（迁移在应用启动时自动做，只做增量）"
docker compose build

echo "== 5/7 换容器"
docker compose up -d

echo "== 6/7 等健康 + 自检"
cid=$(docker compose ps -q web)
for i in $(seq 1 30); do
  state=$(docker inspect --format '{{.State.Health.Status}}' "$cid" 2>/dev/null || echo starting)
  if [ "$state" = "healthy" ]; then break; fi
  sleep 2
done
node scripts/deploy-check.mjs "$SITE_URL"

echo "== 7/7 预热已拍过地点的瓦片（失败不算升级失败）"
# 走实例自己的 /tiles：缓存里有的直接命中，缺的回源一次。
# 这一步只是让新地点第一次打开不白等，挂了不影响数据。
docker compose exec -T web node scripts/prewarm-tiles.mjs || echo "  ! 预热没跑成，可稍后手工：docker compose exec web npm run tiles:prewarm"
