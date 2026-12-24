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

echo "== 1/5 升级前备份，并推一份到异地"
docker compose exec -T web npm run backup:predeploy

echo "== 2/5 拉新代码"
git pull --ff-only

echo "== 3/5 重建镜像（迁移在应用启动时自动做，只做增量）"
docker compose build

echo "== 4/5 换容器"
docker compose up -d

echo "== 5/5 等健康 + 自检"
cid=$(docker compose ps -q web)
for i in $(seq 1 30); do
  state=$(docker inspect --format '{{.State.Health.Status}}' "$cid" 2>/dev/null || echo starting)
  if [ "$state" = "healthy" ]; then break; fi
  sleep 2
done
node scripts/deploy-check.mjs "$SITE_URL"
