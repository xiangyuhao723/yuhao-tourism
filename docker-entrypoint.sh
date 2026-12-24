#!/bin/sh
# 容器启动：先把表结构补齐，再起服务。
# 数据在 /data 卷里，镜像更新不会碰它；迁移只做增量，重复跑安全。
set -e

echo "[entrypoint] 应用数据库迁移…"
node scripts/migrate.mjs

echo "[entrypoint] 启动 Next.js…"
exec npm run start
