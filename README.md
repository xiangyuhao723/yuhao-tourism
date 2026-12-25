# David's Tourism · 旅行媒体地图网站

> 一个以世界地图为首页的私人旅行相册（照片 + 视频）。拍过的地方会"点亮"，放大可看该地内容，点击进入叠图查看器。

## 一句话定义

地图是索引，照片是内容。每张媒体由 GPS 坐标"钉"在地图上（照片来自 EXIF，视频来自 MP4 元数据），访客通过缩放地图来发现、去往、浏览你走过的任何地方。

## 当前状态

| 项 | 状态 |
|---|---|
| 需求文档 | 完成（[docs/](docs/)，6 份） |
| 前端 | 可运行 —— 地图首页（OSM 精细底图，放大可见省市区划/路网/建筑，瓦片走同域反代+缓存，缓存有上限与 LRU 淘汰）、光点聚合、图钉散开、牌堆、全屏查看器、地点搜索、时间线、**篇章浏览**（篇章 → 景点 → 照片）、**篇章/位置分享链接**（带预览卡片）、错误与加载兜底页、**无 WebGL 时自动切成位置列表**、**五套配色**（界面和底图一起换；访客可自选，后台可定默认）、关于页 |
| 后端数据链路 | **已打通** —— 上传落盘 → 元数据解析 → 派生文件 → 位置归属 → 地图渲染；SQLite + 任务队列 + 口令后台 + 手动补位置 + **上传时批量标位置**（地图点选 / 搜地名 / 输入坐标，可选只标这批第一个；手动坐标不被 EXIF 覆盖）；**大文件分片上传**（8MB 一片，单文件上限 2GB） |
| 视频管线 | **已打通** —— ffprobe 读 ISO-6709 坐标与拍摄时间、ffmpeg 抽封面帧、转 720p H.264（faststart）、文件接口支持 Range 供拖进度条、查看器内嵌播放器 |
| 备份与恢复 | **已打通** —— `VACUUM INTO` 一致性快照 + tar.gz 打包（库+媒体+manifest），能从快照完整还原并做完整性校验（行数 + 抽样字节哈希）；CLI 与后台按钮都有，后台还能逐份删除旧快照（拒删最后一份）；已在本地跑过真实还原演练。**链路本身有健康度**：`backups/.health.json` 记最后一次成功备份/推送，后台显示"多久以前"，`npm run backup:health` 会去目标端实地数副本，部署脚本第一步就查它 |
| 异地同步 | **已打通** —— 把快照推到机器之外（移动硬盘/NAS 目录、rsync/SSH 到另一台机器、Cloudflare R2），目标端保留最近 N 份并自动清旧；后台有"立即同步"按钮，也可挂定时任务 |
| 地理编码（高德） | **已打通** —— 地名搜索走高德 `place/text`，位置命名走 `place/around`，结果全部从 GCJ-02 转成 WGS84 后入库并缓存；转换算法逐点对照高德官方接口，误差 0.02–2.2 米 |
| 上线部署 | **已备好** —— `Dockerfile`（三段构建，运行镜像带 ffmpeg）+ `docker-compose.yml`（web / backup / caddy）+ `deploy/Caddyfile`（自动 HTTPS 与安全头）+ `.env.production.example`；启动自动跑迁移，另有 `scripts/deploy-upgrade.sh`（健康度→备份→重建→换容器→等健康→自检→预热瓦片）与 `scripts/deploy-check.mjs`（线上逐条自检）。镜像已在本机 build + 起容器验过 |
| 对外防护 | **已收紧** —— 登录连错 8 次锁 15 分钟、地理编码 60 次/分、上传会话 30 个/时（`lib/server/ratelimit.ts`）；按 IP 计数取的是 `x-forwarded-for` 的**最后**一段（Caddy 对客户端自带的 XFF 是追加，取第一段等于信伪造值），Caddyfile 也把 `X-Forwarded-For` / `X-Real-IP` 写死成真实对端；生产 cookie 带 `Secure`；应用层就发 CSP / nosniff / X-Frame-Options / Referrer-Policy / Permissions-Policy 并关掉 `X-Powered-By`；原图与 `original.*` 一律不对外的同时派生图带 `noindex` |
| 未做 | 视频 1080p 可选档；高德 key 的 IP 白名单（要有 VPS 出口 IP）；R2 异地的端到端验证（缺真实密钥） |

## 启动

```bash
npm install
cp .env.local.example .env.local   # 改 ADMIN_PASSWORD，并按需配 SYNC_*
npm run seed                       # 可选：把 mock 演示数据灌进库（正式用之前记得 node scripts/clean-mock.mjs 清掉）
npm run glyphs                     # 一次性：下载地图字形切片到 public/font/（新克隆仓库后跑一次）
npm run dev                        # 端口见终端输出；后台在 /admin
npm run backup                     # 手动建一份快照到 data/runtime/backups/
npm run backup:list                # 列出快照；单份校验见 scripts/backup.mjs
npm run sync:check                 # 看异地同步的目标配置对不对
npm run sync                       # 把已有快照推到异地
npm run backup:auto                # 先建快照再推送（挂定时任务用这个）
npm run backup:health              # 备份链路健康度：本机有快照 / 包能读 / 异地有副本
npm run tiles:prewarm              # 把已拍过地点的瓦片提前抓进服务端缓存（需要实例在跑）
```

视频管线依赖系统的 `ffmpeg` / `ffprobe`（`brew install ffmpeg`）；未安装时照片链路不受影响，视频任务会失败并保留原文件，装好后从后台重试即可。

数据落在 `data/runtime/`（`app.db` + `media/`），对应 [docs/04](docs/04-技术选型与部署.md) 的持久化卷 `/data`，已在 .gitignore 里。

## 异地同步怎么配

快照放在本机是不够的——机器坏了快照也跟着没了。把 `SYNC_*` 写进 `.env.local`（或服务器的环境变量），三选一：

```bash
# 1) 移动硬盘 / NAS 挂载点 / 外接盘
SYNC_TARGET=dir
SYNC_DIR=/Volumes/Backup/yuhao

# 2) 另一台机器（走 SSH，密钥配在 ~/.ssh 里）
SYNC_TARGET=rsync
SYNC_RSYNC_DEST=user@192.168.1.10:/data/yuhao-backups

# 3) Cloudflare R2（用官方 aws 客户端，不自己实现签名）
SYNC_TARGET=r2
SYNC_R2_BUCKET=yuhao-photos
SYNC_R2_ENDPOINT=https://<account>.r2.cloudflarestorage.com
SYNC_R2_PREFIX=backups

SYNC_KEEP=10   # 目标端保留最近几份，默认 10
```

目标端就是"最近 N 份快照"的镜像：只补传缺的，多出来的旧快照自动清掉；本地快照永远不会被同步动作删掉。

### 站外快照加密（建议开着）

快照里是全部原图和每张照片的精确 GPS —— 明文放在别人的硬盘或对象存储上，等于把行程公开。配一个口令文件，推到机器之外的那份就变成加密信封（`.enc`），没有口令还原不出来：

```bash
npm run passkey -- --into ~/Documents/yuhao-backup-passphrase   # 生成口令文件（权限 600）
# 然后在 .env.local 里加：
# BACKUP_PASSFILE=/Users/你的用户名/Documents/yuhao-backup-passphrase
```

- 本地那份快照仍是明文（还原快、不依赖口令），只有**推出去的那份**加密；本地明文 + 站外密文，两边都保住。
- 口令只从文件读，不接受命令行参数或环境变量里的明文（那些会被 `ps` 和 shell 历史看到）。
- 密码管理器里再存一份 —— 口令文件丢了，已加密的快照就永久解不开。
- 没配 `BACKUP_PASSFILE` 也能同步，但结果里会明确警告"站外是明文"。
- 格式：`"YHBE1\n"(6) | salt(16) | iv(12) | 密文 | tag(16)`，密钥由口令经 scrypt 派生，密文用 AES-256-GCM —— 口令错或文件被改过一个字节，解密直接报错而不是解出一堆垃圾。

挂定时任务（每天凌晨 3 点备份 + 推送）：

```bash
0 3 * * * cd /path/to/yuhao_tourism && /usr/local/bin/npm run backup:auto >> data/runtime/sync.log 2>&1
```

> 用下面的 Docker 部署时**不用配 cron**：compose 里的 `backup` 服务就是那个定时器，间隔由 `BACKUP_INTERVAL_SECONDS` 控制（默认 6 小时）。

出事了怎么用异地副本还原（不需要本机还有备份）：

```bash
npm run sync                                  # 先把副本拉回来 / 或从 U 盘拷一份
node scripts/backup.mjs verify /path/to/backup-xxx.tar.gz      # 只核对
node scripts/backup.mjs restore /path/to/backup-xxx.tar.gz --into data/runtime

# 站外那份是加密信封（.enc）时，加 --passfile（或设 BACKUP_PASSFILE），命令不变：
node scripts/backup.mjs restore /path/to/backup-xxx.tar.gz.enc --into data/runtime --passfile ~/Documents/yuhao-backup-passphrase
```

> R2 那条路目前只跑通了代码路径，没有你的真实密钥，所以没做过端到端验证；`npm run sync:check` 会先检查 `aws` 客户端和配置齐不齐。`dir` 和 `rsync` 两种已经实测通过（含从异地副本还原的完整演练）。

## 上线部署（Docker）

三个容器：`web`（站点）+ `backup`（循环快照与异地推送）+ `caddy`（自动 HTTPS）。数据全在命名卷 `yh-data` 里（`app.db` / `media/` / `uploads/` / `backups/` / `tiles/`），换镜像不动卷。

```bash
git clone <你的仓库> && cd yuhao_tourism
cp .env.production.example .env.production      # 填口令、SESSION_SECRET、域名、高德 key、异地目标
mkdir -p secrets && npm run passkey -- --into secrets/backup-passphrase   # 快照加密口令（记得另存一份到密码管理器）
docker compose up -d --build
node scripts/deploy-check.mjs https://你的域名   # 逐条自检：页面/接口/分享页/robots/sitemap/瓦片/安全头
```

要点：

- **买什么机器**：实测常驻 163MB、sharp 出图峰值 +66MB、ffmpeg 转 4K 峰值 +424MB、镜像 650MB。
  **最低 1 核 / 2GB / 20GB，推荐 1–2 核 / 4GB / 35–60GB**。核数对本站几乎没用（转码单线程、任务队列串行），
  钱应该花在内存和磁盘上。要 x86_64、要能跑 Docker、要能挂卷、要能开 80/443。详见 [docs/04 §6](docs/04-技术选型与部署.md)
- **迁移自动跑**：容器启动时 `docker-entrypoint.sh` 先按 `lib/db/migrations/*.sql` 补齐表结构再起服务，只做增量，重复跑安全
- **备份链路要有证明**：`npm run backup:health` 检查"本机有快照 + 包能读出 manifest + 异地目录真有副本"，后台两节也会显示"最近一次成功是多久前"和瓦片缓存占用。`deploy-upgrade.sh` 第一步就跑这个检查，不健康会拒绝继续升级
- **瓦片缓存有上限**：`TILE_CACHE_MAX_MB`（默认 256MB），超了按最久没用淘汰，不会把放着照片的那块盘吃光
- **第一个访客不该等回源**：`npm run tiles:prewarm` 从库里取出有作品的坐标，按 z6–z12（z10 以上带旁边一圈）经自己的 `/tiles` 端点抓一遍写进缓存，预算 `--max=300` 片 / `--max-mb=120`，宁可少热几片也不冲掉已有的热瓦片。本机实跑 210 片 / 22.3MB / 零失败
- **`SESSION_SECRET` 必须填**：生产环境没有它（或短于 16 字符）时后台整体停用，公开页面照常；登录框会直接说明原因
- **以后升级一条命令**：`./scripts/deploy-upgrade.sh https://你的域名`（查备份健康度 → 备份并推异地 → 拉代码 → 重建 → 换容器 → 等健康 → 自检 → 预热瓦片；最后一步失败只提示，不碰数据）
- **第一次上线请真跑一次恢复演练**：`node scripts/backup.mjs restore backups/backup-xxx.tar.gz --into /tmp/drill`，核对完再删掉那个目录。没演练过的备份只是占磁盘的文件
- 国内机器构建时 `apt` 装 ffmpeg 走阿里云源（compose 里默认填好）；海外 VPS 想省时间可 `docker compose build --build-arg DEBIAN_MIRROR=deb.debian.org`
- 高德 key 上线后去控制台配 **IP 白名单**（只放行 VPS 出口 IP），防止配额被盗刷

## 地理编码（高德）怎么配

在 `.env.local`（或本机开发用的 `.env.development.local`）里放一行：

```bash
AMAP_KEY=你的高德Web服务key
```

要点：

- key 类型要选 **Web 服务**（不是 JS API），个人认证配额 5000 次/天
- key 只在服务端用。前端调 `/api/geocode?q=…` 和 `/api/geocode/reverse?lat=…&lng=…`，由 API route 转发，浏览器永远看不到 key（`.env.*.local` 已在 .gitignore 里）
- 高德返回 **GCJ-02**，照片 EXIF 和底图是 **WGS84**，境内差 300–600 米。所有入口一律转成 WGS84 再入库，否则同一景点会被聚合成两个位置
- 查询结果进 `geocode_cache` 表（含查不到的负结果），同一个景点只花一次配额
- 境外照片不问高德（它对国外返回当地语种名，实测给过俄语），直接退到内置地名表

改完环境变量要重启 dev server（Next 会热更新 `.env`，但已缓存的模块不一定）。跑一遍回归测试确认：

```bash
node scripts/test-coords.mjs   # 转换算法对照高德官方接口
node scripts/test-amap.mjs     # 接口 + 坐标系 + 命名 + 缓存
```

## 现在能看什么

- **地图首页** —— 深色底图 + 发光光点。缩得越远，一个光点代表的地方越多、越亮越大；放大到城市级别（z6），光点散成一枚枚带数字的图钉。底图叠了 OSM 矢量瓦片：z4 省界 → z7 市界 → z9.5 区县界 → 水系/路网 → z12.5 路名 → z13.5 建筑，可放大到 z16，标注中文优先；瓦片取不到时自动退回只有世界轮廓的老底图
- **没有 WebGL 也能看**：浏览器用不了 WebGL（老机器、被禁用、某些内置浏览器）时，首页自动切成**列表模式**——一句说明 + 你拍过的位置卡片（封面、作品数），点卡片照样开这一处的作品，另有"按时间看全部作品"的入口；地图才有的图例和"回到全球"会一起收掉
- **牌堆** —— 点一个位置，只有 1 个作品直接全屏；有多个则叠成一摞，点最上面那张展开
- **全屏查看器** —— **左边文字、右边照片**：左栏显示标题、日期与站长写的感想（保留换行分段），窄屏自动改成照片在上、文字在下。左右滑动/方向键切换，底部缩略图条跳转，视频显示时长角标。默认显示派生大图（长边 1600）并带"查看原图 · X MB"按钮：点了才去取**全尺寸但剥掉 EXIF** 的原图（`/api/media/:id/original`，重编码为 WebP，不含 GPS / 拍摄时间 / 设备信息）；图片按自身比例居中显示，竖屏照片不再被裁成横屏
- **地点搜索** —— 输入地名，地图飞过去。候选来自高德（国内景点/地标/店铺基本都能搜到）+ 你自己拍过的位置（排最前）。命中你拍过的地方会直接打开那叠照片
- **时间线** —— 按年月排列的瀑布流，点任意一张进入该位置的查看器
- **篇章** —— 把散落的照片收成一篇篇旅程：**篇章（北京篇）→ 景点（故宫 / 景山）→ 照片**，固定两级。首页顶栏的「篇章」按钮打开它：先列篇章卡片（封面、日期范围、张数），点进去按景点分组，点任意一张进查看器，左右箭头就在这一篇的照片里走，文字栏顶部显示"北京篇 · 故宫"。归属靠"景点绑一个你拍过的位置"自动生效，个别照片可在编辑浮层里改；**没归进篇章的照片不会被藏起来**，照旧出现在地图、牌堆与时间线
- **后台 `/admin`** —— 口令登录；先给**这一批**定位置（自动读取 / 地图点选 / 搜地名 / 输入坐标，四选一，可只标这批第一个），再把照片视频拖进来；文件不会自动上传，会停在"待上传"列表里核对数量与目标位置，点「上传这批」才开始（超过 60MB 的原片按 8MB 一片传，进度逐文件显示，单片掉线自动重发）；「全部媒体」每行的缩略图或「写感想」按钮都会打开**与访客端同一套版式**的编辑浮层——右边大图、左边直接改标题和感想（⌘/Ctrl + Enter 保存，可左右翻着写完一批），浮层底部还有**公开/私密开关**、**两段式删除**和**改位置**（展开就是那套地图点选 + 搜地名，选完立刻重新归位），写完不用切窗口就能看到最终样子，浮层里另有一行**归入**（两个下拉：篇章、景点）；行内那个标题输入框也仍可快速改标题；**篇章管理**一节可建篇章、在篇章下建景点、给景点绑一个已拍位置、改名与删除（删除只断归属，照片一张不动）；上传那批还能顺手选「这批归入」；"缺少位置"列表逐张补；处理进度与失败重试
- **公开 / 私密** —— 后台"全部媒体"每行右侧一个按钮（编辑浮层底部也有同一个开关），点一下把这张设成私密：地图、时间线、牌堆都不会再出现它（位置若只剩私密作品就整个从地图消失），只有后台看得到。反过来点"公开"即恢复。注意这只管网站显示，原图和记录仍在数据库与备份包里，站外防泄露靠备份加密
- **删除作品** —— 同一行右侧的"删除"按钮（编辑浮层底部同样有），两段式确认（点一次变成"确认删除?"，五秒内再点才真删，超时自动取消）。服务端会**先自动打一份快照**再删：数据库记录、原图与全部派生文件一起清掉，该位置的作品数和封面重算，还在排队的处理任务一并取消；快照打不出来时直接拒绝删除。想找回误删的作品，用那份 `pre-delete` 快照 `restore` 即可
- **备份与恢复** —— 后台"备份与恢复"区点一下即打快照，可逐份"校验"（只读核对，不动现有数据），也可逐份**删除**（两段式确认；服务端只认 `backups/` 下合法命名的文件，并且**拒绝删掉仅剩的最后一份**——先做一次新备份再清旧的）。列表头部会显示"共 N 份 · 占磁盘 X MB"，因为快照 = 那一刻数据库 + 原图 + 派生图的完整副本，攒久了很吃磁盘（本机没有自动清旧，自动 keep-N 只在异地目标端做）。也可 `npm run backup` / `scripts/backup.mjs restore --into <目录>` 还原
- **配色** —— 五套主题（**琥珀夜** / **纸白** / **青瓷** / **暮山** / **靛蓝**），**界面和底图一起换**，不是只换按钮颜色：纸白那套是浅色底图（浅米陆地、淡蓝海、浅路网深字），其余几套深色底图各换个色相。顶栏右上角的切换器随时换，选完这台设备就记住了（换的时候镜头位置不动）；后台「外观」一节能定**站点默认**，只影响没自己选过的访客
- **分享链接** —— 每个篇章一个 `/t/<id>`，每个位置一个 `/p/<id>`：打开就落在首页 + 对应那篇/那个位置（篇章面板或牌堆），不用对方自己去找。篇章标题旁、牌堆标题行各有一个「复制链接」。这两个页面在服务端就写好 `<title>` 与 Open Graph 标签（标题、简介、作品数、封面图），所以发到微信 / 微博 / X 会渲染成一张带图的卡片；私密作品不进卡片、也不计进数
- **关于页 `/about`** —— 站长是谁、这站怎么玩、库里现在有多少地点/篇章/照片/视频；数字与地图上看见的一致（私密不算，没有公开作品的位置不算）。顶栏与时间线页都有入口
- **能被搜到** —— `robots.txt`、`sitemap.xml`（含每个篇章与位置）、Web App Manifest（可加到手机桌面）、站点图标；`/api/*` 与 `/admin` 不让爬，派生图带 `X-Robots-Tag: noindex`
- **不会白屏**：`error.tsx` / `global-error.tsx` / `loading.tsx` 都在——客户端组件抛错会给一段中文说明加「再试一次 / 去时间线」，服务端还在算时先出骨架屏，根 layout 出错也有一层不依赖样式表的兜底页
- **也不会静默空着**：`/api/map-data` 取不到（网络断、接口 500、升级那几十秒）时，`useSiteData` 会露出 `error`，首页在地图上压一张「没能加载到照片数据 · 再试一次」，时间线在正文前给同样一句——不然访客看到的是"一张没光点的地图"和"共 0 个作品"，跟真的没内容一模一样
- **处理任务不会因重启卡死**：worker 启动时把上次被杀时留在 `running` 的任务归回 `pending` 重跑（派生文件行按 `f_<媒体id>_<变体>` 覆盖写，重跑幂等），否则那个位置会永远停在"点得开但没有图"
- **时间线翻页**：首屏只铺最近 4 个月的缩略图，往下滚继续加载，几百个作品也不会一上来就卡住浏览器
- **数据带多少是有数的**：`/api/map-data` 一次最多给 `MAP_DATA_LIMIT`（默认 5000）个作品，而且是**先在 SQL 里筛掉私密与处理失败的**再数上限（旧写法先截断后筛，私密会白占名额，攒多了无声少一批公开作品）。真被截断时响应带 `truncated`，时间线头部照旧显示总数、底部写明"这里列出了最近 N 个 · 更早的 M 个暂未列出"，不假装总数就是 N
- **分享卡片图取 600 宽的缩略图**：`/p/`、`/t/` 的 `og:image` 用 `thumb`（视频用 `poster`）而不是 1600 的 `large`——每张分享页都会被爬虫抓一次，这个差值直接变成出站带宽
- **依赖没有已知的告警**：`npm audit` 已归零。`next@15.5.31` 内部钉的是有公告的 `postcss@8.4.31`，用 `package.json` 里的 `"overrides": { "postcss": "^8.5.35" }` 顶掉——生产构建的 CSS 产物与顶掉前**逐字节一致**，Next 仍留在 15.x（那几条公告讲的都是"处理不可信 CSS"，本站没有这种输入路径；`audit fix --force` 会把 Next 直接推到 16，那是另一轮的事）
- **异地同步** —— 后台"异地同步"区点"立即同步"把快照推到机器之外（移动硬盘、另一台服务器或 R2），并按"保留最近 N 份"清旧；未配置时会提示怎么配。两节底部各有健康度小牌：本机/异地最近一次成功是多久前、目标端有几份、上次失败原因，另加瓦片缓存占了多少盘

## 文档索引

| 文档 | 内容 |
|---|---|
| [01 产品需求](docs/01-产品需求.md) | 目标、功能分级、非目标、验收标准 |
| [02 地图首页交互规格](docs/02-地图首页交互规格.md) | 底图、光点聚合、缩放级别表、叠图查看器手势 |
| [03 数据模型](docs/03-数据模型.md) | 表结构、字段、索引、迁移策略、EXIF 与视频元数据提取 |
| [04 技术选型与部署](docs/04-技术选型与部署.md) | 技术栈、目录结构、部署拓扑、备份与"数据不丢"机制 |
| [05 待确认问题](docs/05-待确认问题.md) | 尚未拍板的问题 + 建议默认值 |
| [06 上线前体检与推广清单](docs/06-上线前体检与推广清单.md) | 上线前的安全缺口、访客侧欠账、推广该做什么 |

## 工具

| 脚本 | 用途 |
|---|---|
| [scripts/check-exif.py](scripts/check-exif.py) | 扫描一个目录，统计有多少文件带 GPS、只有时间、元数据被剥光。零依赖，不用装 exiftool。导入照片前先跑一遍。 |
| [scripts/gen-mock.mjs](scripts/gen-mock.mjs) | 生成前端版本用的 mock 位置与媒体数据 |
| [scripts/backup.mjs](scripts/backup.mjs) | 快照的建 / 列 / 校验 / 还原（`node scripts/backup.mjs restore <备份名或路径> --into <目录>`） |
| [scripts/sync.mjs](scripts/sync.mjs) | 异地同步：`check` 看配置、`list` 列目标端、`push` 推送、`auto` 先备份再推送（成功/失败都记进 `backups/.health.json`） |
| [scripts/backup-health.mjs](scripts/backup-health.mjs) | 备份链路健康度：本机有快照、包能读出 manifest、异地目录真有副本。`npm run backup:health`，非 0 退出就不该继续升级 |
| [scripts/prewarm-tiles.mjs](scripts/prewarm-tiles.mjs) | 瓦片预热：按库里已有作品的坐标算出 XYZ，经站点自己的 `/tiles` 端点抓进服务端缓存。`npm run tiles:prewarm`，可选 `http://127.0.0.1:3000 --zooms=6-12 --max=300`；升级脚本最后一步会自动跑 |
| [scripts/test-launch.mjs](scripts/test-launch.mjs) | 上线加固这几轮的回归（27 项，只碰自己新建的临时库）：瓦片形状校验与 LRU 淘汰、分享 id 的编码兜底、限流窗口、**客户端 IP 的取法**（伪造 XFF 前缀必须落到同一把桶）、**可见性筛在 SQL 里**（私密不再占数据上限的名额） |
| [scripts/clean-mock.mjs](scripts/clean-mock.mjs) | 清掉 mock 占位数据（按 `data/mock/*.json` 里的确切 id 删，不碰真上传的）；`--dry` 先看会删什么 |
| [scripts/test-coords.mjs](scripts/test-coords.mjs) | 拿高德官方坐标转换接口当基准，逐点校验本地 GCJ-02 ↔ WGS84 实现 |
| [scripts/test-amap.mjs](scripts/test-amap.mjs) | 高德接入的回归测试：接口通不通、坐标转没转、命名干不干净、缓存命中率（需 dev server 在跑） |
| [scripts/test-chunk-upload.mjs](scripts/test-chunk-upload.mjs) | 分片上传端到端自测：造一个 >60MB 的 PNG 走 init/part/complete，核对拼出来的字节与源文件 sha256 一致、越界/超限/未登录这些拒绝路径生效，最后把测试作品删掉（需 dev server 在跑） |
| [scripts/test-albums.mjs](scripts/test-albums.mjs) | 篇章功能端到端自测：建篇章/景点 → 传一张带坐标的测试照片 → 核对"景点绑位置自动归入、手工归入优先、一个位置只能绑一个景点、删篇章只断指针不删照片、私密不进前台"，最后清掉自己的痕迹。**要在隔离的 `DATA_DIR` 上跑**，别传进真实库 |
| [scripts/make-gps-jpeg.cjs](scripts/make-gps-jpeg.cjs) | 造一张带 GPS 的测试 JPEG（不用装 exiftool）。libvips 的 GPS 要写成"度 分"字符串，如 `GPSLatitude: "35 32.985"` |

```bash
python3 scripts/check-exif.py ~/Downloads/某次旅行
```

输出形如：

```
  有 GPS 坐标 :   312   ← 能上图
  仅时间无坐标 :    88   ← 需手动补位置
  无 EXIF     :    24   ← 元数据已被剥离
```

## 与需求文档的差异

诚实记录当前实现与 [docs/](docs/) 规格的出入：

| 规格 | 当前实现 | 补齐路径 |
|---|---|---|
| 图钉显示该位置的封面缩略图 | **已实现**：z6 起圆点换成 36px 圆形封面 + 数量角标 + 悬停标签（`/api/map-data` 带 `coverPath`，照片优先、没有照片用视频封面帧） | 若以后位置数上百，考虑改用 MapLibre `addImage` 画进 canvas 以减少 DOM 节点 |
| 地名搜索走高德 `place/text` | **已实现**：`/api/geocode` 服务端代理，返回候选前已从 GCJ-02 转成 WGS84；内置地名表退为兜底（境外主要靠它） | 需要高德 key（写进环境变量）。注意 key 别进前端代码 |
| 视频上传 / 转码 / 播放 | **已实现**（见上"视频管线"）；缺 1080p 可选档 | 需要时补一档转码 |
| 大文件分片上传 | **已实现**：`/api/upload/init` → `/api/upload/part` → `/api/upload/complete`，8MB 一片写进 `data/runtime/uploads/<会话>/`，全部到齐后按片号顺序拼成 `original` 再登记入库，单文件上限 2GB；同片号覆盖写，所以掉线重发那一片是安全的；没传完的会话 24 小时后自动回收。整份上传的 `/api/upload` 保留给小文件与脚本 | 反向代理要把 `client_max_body_size` 设到 ≥16MB（一片 8MB，留余量），见 docs/04 |
| 单张原图（docs/05 Q8） | **已实现**：查看器里的"查看原图"按钮走 `/api/media/:id/original`，把 `original` 全尺寸重编码成 WebP（q90）返回，**只给像素不给元数据** —— 原图里的 GPS、拍摄时间、设备型号、原始文件名不会流到访客手上；私密作品与视频不开放。`/api/file/*` 依旧硬挡 `original.*`，原文件从不直接对外 | 没做"下载原图"按钮（浏览器右键即可）；若以后要让访客下载，考虑加水印或改成一次性签名链接 |
| 备份与恢复 | **已实现**（见上"备份与恢复"） | — |
| 本机快照按份数保留（docs/04 §5 的"每日/每周/每月分档"） | **未实现**：compose 的 `backup` 服务每 6 小时建一份快照推给异地，**但本机这一侧只增不减**（自动 keep-N 只发生在异地目标端） | **上线前必须补**——一轮 6 小时 = 一个月 120 份，一份 25MB（照片多起来是 1.7GB），不限份数会自己把盘吃光。份数按实际机器算，见 [docs/04 §6.4](docs/04-技术选型与部署.md) |
| 异地同步 | **已实现**：dir / rsync / R2 三种目标，保留最近 N 份并清旧；R2 走官方 aws 客户端 | R2 那条路缺真实密钥，还没端到端验证过；拿到 key 后 `npm run sync:check` 先看配置 |
| 底图只用 Natural Earth 轮廓（docs 已更新） | **已实现**：叠 OpenStreetMap 矢量瓦片精细层（OpenFreeMap 托管，无 key），区划/水系/路网/建筑/中文地名，最大缩放 z12 → z16；字形自托管（`npm run glyphs`）。**瓦片已改同域反代 + 磁盘缓存**（`/tiles/{z}/{x}/{y}.pbf` → `lib/server/tiles.ts`），不再直连 `tiles.openfreemap.org` | 装了广告拦截的访客不会再丢精细层（EasyPrivacy 有 `||tiles.openfreemap.org/planet`）；缓存目录 `TILE_CACHE_DIR` 在数据卷里，换底图时清掉即可 |
| 后台会话密钥 | **已收紧**：生产环境没有 `SESSION_SECRET`（或短于 16 字符）时后台整体停用，不再用兜底值——兜底值写在公开仓库里等于公开的签名密钥，谁都能伪造后台 cookie | 部署到 VPS 时记得设 `SESSION_SECRET`（32 字节随机十六进制串）；没设时登录框会直接告诉你原因，公开页面照常 |
| 站长可删除作品（docs/01 功能表） | **已实现**：后台每行"删除"按钮，两段式确认；服务端 `DELETE /api/media/:id` 先自动打一份快照再删数据库行与磁盘文件（原图+派生图），并重算该位置的作品数与封面、取消还在排队的处理任务 | 快照打不出来时接口直接拒绝删除；位置被删空时保留位置行（日后重拍还能用），要彻底清位置另说 |
| 篇章 / 分册（docs/05 Q3 原本写"先不做"） | **已实现**：固定两级 `trips`（篇章）→ `sections`（景点，可选绑一个 `locations` 位置）→ 照片。归属在读取时按四条规则现算（手工景点 > 手工篇章 > 位置自动 > 不归入），库里只有 `media.section_id` / `media.trip_id` 两个可选指针，所以改绑定不用重跑历史数据；接口 `/api/trips`、`/api/sections`、`PATCH /api/media/:id` 带 `tripId/sectionId`；首页「篇章」入口 + 后台篇章管理 | 篇章内不做手工排序（景点按各自最早的照片日期排）；一个位置只能绑一个景点（唯一索引，抢绑会 409）；封面取篇内第一张能显示的照片，没有单独的封面选择 |
| 库内旧数据 | mock 占位数据（163 条假媒体 / 30 个假位置）已用 `scripts/clean-mock.mjs` 清掉，库里只剩真上传的作品 | 想再看演示数据可以 `npm run seed` 重新灌（会覆盖不了已有 id），但别在真数据齐了以后灌 |

## 核心原则

1. **数据优先于代码。** 照片与数据库只增不删，更新网站绝不重建数据目录。详见 04 号文档的持久化与备份章节。
2. **地图是唯一入口。** 首页即全站，不需要"先去相册列表翻找"的中间步骤。
3. **动效服务于直觉。** 聚合亮起、牌堆展开这些动画是为了让人看懂"这里有什么"，不是为了炫技。
