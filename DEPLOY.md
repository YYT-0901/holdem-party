# Docker 部署教程

本项目提供两种运行方式，代码同一套：

| 方式 | 适合 | 说明 |
|---|---|---|
| **Docker（本文）** | 自己的电脑 / NAS / 云服务器 | 一个容器即可，房间数据保存在 Docker 卷里，重启不丢局 |
| Cloudflare Workers | 免运维、全球加速 | 见 README 的 `npm run deploy` |

Docker 版的原理：容器里运行一个 Node.js 服务（`src/node/server.ts`），同时负责网页、接口和 WebSocket，每个房间在进程内运行一份与 Cloudflare 版完全相同的房间逻辑（`src/worker/room.ts`），状态以 JSON 文件存放在 `/data`。

---

## 0. 准备

- 安装 Docker：
  - Windows / macOS：安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)
  - Linux 服务器：`curl -fsSL https://get.docker.com | sh`（国内服务器可加 `--mirror Aliyun`）
- 确认可用：`docker --version`、`docker compose version`

项目里与部署相关的文件：

```
Dockerfile              多阶段构建：编译网页 + 打包服务端 → 运行镜像（node:alpine，约 250MB，无需 node_modules）
docker-compose.yml      一键启动；可选 https profile（Caddy 自动证书）
deploy/Caddyfile        Caddy 反向代理配置
.env.example            端口 / 域名配置示例
.dockerignore
```

---

## 方案 A：局域网部署（朋友来家里玩，最简单）

适合：一台电脑（或 NAS）当服务器，所有手机连同一个 Wi‑Fi。

1. 在项目目录执行：

   ```bash
   docker compose up -d --build
   ```

   第一次构建需要几分钟（下载 Node 镜像和依赖），之后启动只要几秒。

2. 查看服务器电脑的局域网 IP：
   - Windows：`ipconfig` → 找 “IPv4 地址”，例如 `192.168.1.23`
   - macOS / Linux：`ip addr` 或 `ifconfig`

3. **主机设备**（平板 / 电脑 / 电视浏览器）打开 `http://192.168.1.23:8080` → 创建房间。
   > 主机一定要用 IP 地址打开（不要用 localhost），这样大屏上的二维码手机才扫得进来。

4. 玩家手机连同一个 Wi‑Fi，扫大屏二维码即可加入。

5. Windows 如果手机打不开，放行防火墙端口（管理员 PowerShell）：

   ```powershell
   New-NetFirewallRule -DisplayName "Holdem Party 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
   ```

> [!NOTE]
> 局域网是 `http://`，部分手机浏览器会禁用震动、屏幕常亮、全屏等功能（游戏本身完全可玩）。想要全部功能请用方案 B 的 HTTPS，或临时用 `ngrok http 8080` 生成一个 https 地址。

---

## 方案 B：云服务器 + 域名 + 自动 HTTPS（异地也能玩）

适合：朋友不在一起、或想长期开着。

### 1. 准备

- 一台云服务器（1 核 1G 足够），系统推荐 Ubuntu 22.04/24.04
- 一个域名，添加 **A 记录** 指向服务器公网 IP，例如 `poker.example.com`
- 云服务器安全组 / 防火墙放行 **80、443** 端口（TCP，443 还可放行 UDP 用于 HTTP/3）

> [!WARNING]
> 中国大陆的服务器使用 80/443 端口对外提供网站，域名需要先完成 **ICP 备案**，否则会被拦截。没有备案可选香港 / 海外服务器。

### 2. 上传代码并启动

```bash
# 在服务器上
git clone <你的仓库地址> holdem && cd holdem        # 或用 scp / SFTP 上传项目目录
cp .env.example .env
nano .env                                          # 把 DOMAIN 改成你的域名
docker compose --profile https up -d --build
```

Caddy 会自动申请 Let's Encrypt 证书（首次约 10–30 秒）。完成后打开 `https://poker.example.com` 即可。

### 3. 只想用 IP 不想买域名？

```bash
docker compose up -d --build      # 不带 --profile https
```

然后放行 8080 端口，访问 `http://服务器IP:8080`（同样是 http，功能限制见上面的提示）。

---

## 不在服务器上构建（服务器配置低 / 网络慢）

在自己电脑上构建好镜像再传上去：

```bash
# 本机
docker build -t holdem-party:latest .
docker save holdem-party:latest | gzip > holdem-party.tar.gz
scp holdem-party.tar.gz docker-compose.yml .env user@服务器IP:~/holdem/
scp -r deploy user@服务器IP:~/holdem/

# 服务器
cd ~/holdem
gunzip -c holdem-party.tar.gz | docker load
docker compose up -d --no-build                      # 或加 --profile https
```

> 如果本机是 Apple Silicon（M 芯片）而服务器是 x86，构建时加 `--platform linux/amd64`。

---

## 日常运维

| 操作 | 命令 |
|---|---|
| 查看状态 | `docker compose ps` |
| 查看日志 | `docker compose logs -f holdem` |
| 健康检查 | `curl http://localhost:8080/healthz` → `ok N room(s)` |
| 重启 | `docker compose restart holdem` |
| 停止 | `docker compose down`（数据保留在卷里） |
| 更新代码后重新部署 | `git pull && docker compose up -d --build` |
| 清空所有房间数据 | `docker compose down -v`（⚠️ 会删除卷） |
| 备份数据 | `docker run --rm -v holdem-data:/data -v $PWD:/backup alpine tar czf /backup/holdem-data.tgz -C /data .` |

- **重启不丢局**：每个房间实时保存到 `/data/<房间码>.json`。容器重启后，主机和玩家页面会自动重连回原座位继续玩。
- 房间 6 小时无人操作会自动清理；主机点“解散房间”会立即删除。
- 只能运行 **1 个副本**（房间状态在进程内），不要对 `holdem` 服务做多实例扩容。

### 可配置的环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `HTTP_PORT` | `8080` | 宿主机端口（写在 `.env`） |
| `DOMAIN` | — | `--profile https` 时使用的域名 |
| `PORT` | `8080` | 容器内监听端口 |
| `DATA_DIR` | `/data` | 房间数据目录 |

---

## 已有 Nginx？

不用 Caddy 的话，在 Nginx 里反代到 8080，注意 WebSocket 需要 Upgrade 头：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
}
```

---

## 常见问题

**手机打不开页面**：确认手机和服务器在同一网络（方案 A）；检查防火墙 / 安全组端口；用手机浏览器直接访问 `http://IP:8080/healthz` 看能否返回 `ok`。

**页面能打开但一直“正在连接房间”**：WebSocket 被拦截了。若前面有 Nginx / CDN，确认已开启 WebSocket（见上面配置）。

**构建时拉取镜像很慢（国内）**：在 Docker Desktop → Settings → Docker Engine（或 Linux 的 `/etc/docker/daemon.json`）配置镜像加速地址 `registry-mirrors`，然后重试。

**8080 端口被占用**：在 `.env` 里改 `HTTP_PORT=9000`，访问 `http://IP:9000`。

**不用 Docker 直接跑**：`npm ci && npm run build:node && PORT=8080 npm run start:node`（需要 Node.js 20+）。
