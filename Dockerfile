# 御好旅行 · 生产镜像
#
# 三段：装依赖 → 构建 → 精简运行。
# 运行镜像里要有 ffmpeg/ffprobe（视频转码与抽封面帧），sharp 自带各平台的预编译包。
# 数据一律不进镜像：/data 是持久化卷（app.db + media/ + uploads/ + backups/）。

# ---------- 依赖 ----------
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts=false

# ---------- 构建 ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# 构建期会读这份地名表（lib/data.ts 直接 import 它）
RUN mkdir -p /data
ENV DATA_DIR=/data
RUN npm run build

# ---------- 运行 ----------
FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    DATA_DIR=/data \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# ffmpeg：视频转码与抽帧；ca-certificates：访问高德/瓦片/异地目标都要 https
# 镜像源可换：国内机器用 mirrors.aliyun.com 快很多（--build-arg DEBIAN_MIRROR=...）
ARG DEBIAN_MIRROR=deb.debian.org
RUN sed -i "s|http://deb.debian.org|http://${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/.next        ./.next
COPY --from=build /app/public       ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.mjs ./next.config.mjs
COPY --from=build /app/data/places.json ./data/places.json
# 启动时要用迁移脚本把表结构补齐（只做增量）
COPY --from=build /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=build /app/lib/db/migrations ./lib/db/migrations
# 备份与异地同步：容器里要能跑（定时任务在同一个镜像里执行）
COPY --from=build /app/scripts/sync.mjs ./scripts/sync.mjs
COPY --from=build /app/scripts/backup.mjs ./scripts/backup.mjs
COPY --from=build /app/scripts/backup-loop.sh ./scripts/backup-loop.sh
COPY --from=build /app/scripts/backup-health.mjs ./scripts/backup-health.mjs
COPY --from=build /app/scripts/prewarm-tiles.mjs ./scripts/prewarm-tiles.mjs
COPY --from=build /app/lib/server/backup.ts ./lib/server/backup.ts
COPY --from=build /app/lib/server/sync.ts ./lib/server/sync.ts
COPY --from=build /app/docker-entrypoint.sh ./docker-entrypoint.sh

# /data 是卷挂进来的，这里只保证目录存在且属主正确
RUN mkdir -p /data && chown -R node:node /data /app && chmod +x /app/docker-entrypoint.sh
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/map-data').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["npm", "run", "start"]
