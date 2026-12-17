# Hold'em Party · 德州扑克多人联机（网页版）

一块横屏大屏当"牌桌"（主机，不参与游戏），每位玩家一部竖屏手机当"手柄"。2–10 人，现金局，无限注德州扑克。

**无主机模式**：创建房间时关闭「启用主机（牌桌大屏）」，创建者本人也作为玩家参与并成为**房主**——房主手机上显示房间码/二维码、管理座位与设置；其他人都准备后房主点「准备并开始游戏」即开局；每手结束后由房主开始下一手，暂停、结束结算、再来一局、解散房间等主机操作都归房主。没有大屏时，手机上会额外显示所有玩家的筹码/状态条和摊牌亮牌表；房主离开时自动把房主身份转交给其他玩家。

- 计划书：[docs/game_plan.md](docs/game_plan.md)
- 原型图：[docs/prototype.html](docs/prototype.html)

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | React 19 + Vite + Tailwind CSS v4（单页应用，主机/玩家同一套代码按角色渲染） |
| 后端 | Cloudflare Workers + Durable Objects（每个房间 = 1 个 Durable Object，WebSocket Hibernation） |
| 规则引擎 | `src/shared/` 纯 TypeScript，无 IO，前后端共用，Vitest 测试 |

```
src/
  shared/      规则引擎 & 协议（前后端共用）
    cards.ts       牌编码、CSPRNG 洗牌（Fisher–Yates）
    evaluator.ts   7 张牌快速牌型评估 + 中文牌型描述
    pots.ts        主池 / 边池计算
    engine.ts      一手牌的状态机：盲注、行动顺序、最小加注、不完整加注、Run-out、摊牌分池
    equity.ts      全下胜率（精确枚举 / 蒙特卡洛）
    settle.ts      现金局结算（最少转账）
    protocol.ts    设置项、视图、消息类型
  worker/
    index.ts       HTTP API：建房 / 加入 / WebSocket 转发
    room.ts        PokerRoom Durable Object：大厅、座位、计时器(alarm)、预操作、暂离、补码、断线重连、按接收者过滤视图
  client/
    host/          主机：大厅（房间码+二维码+调座）、牌桌、结算
    player/        玩家：大厅、手牌/筹码/操作、加注面板、结算
tests/           引擎单元测试（含 4000 手随机对局筹码守恒校验）
scripts/e2e.mjs  端到端联机测试（1 主机 + 4 机器人玩家）
```

## 本地运行

```bash
npm install
npm run dev          # http://localhost:5173 ，同一局域网的手机可用电脑 IP 访问（vite --host）
npm test             # 引擎单元测试
npm run e2e          # 需先 npm run dev；模拟 1 主机 + 4 玩家打 8 手并校验账目
npm run typecheck
```

> 手机通过局域网 IP 访问时（http），部分浏览器会限制震动 / 屏幕常亮 / 全屏等 API；部署到 HTTPS 后全部可用。

## 部署

### 方式一：Docker（自己的电脑 / NAS / 云服务器）

```bash
docker compose up -d --build                                   # 局域网：http://<IP>:8080
DOMAIN=poker.example.com docker compose --profile https up -d --build   # 公网 + 自动 HTTPS
```

完整步骤见 **[DEPLOY.md](DEPLOY.md)**。Docker 版由 `src/node/` 下的 Node.js 服务运行，与 Cloudflare 版共用同一套房间逻辑；数据存放在 `holdem-data` 卷中，重启不丢局。

### 方式二：Cloudflare Workers

```bash
npx wrangler login
npm run deploy       # 构建并发布，得到 https://holdem-party.<你的子域>.workers.dev
```

## 已实现的规则与功能

**规则（P0）**：大小盲轮转（移动大盲制，每人每圈都付一次大盲）、单挑特例（庄位=小盲，翻前先说话、翻后后说话）、大盲 Option、最小加注 = 上一次加注增量、不完整全下不重开行动（累计达到完整加注时重开，TDA 规则）、盲注不足自动全下、未跟注筹码退回、多边池、平分底池零头给庄位左侧、全下后自动发完并逐街翻牌、其他人弃牌时无需亮牌、摊牌自动亮出所有存活手牌。

**联机（P0）**：6 位房间码 + 二维码扫码加入、准备/开始、主机点选交换座位 / 随机座位 / 踢人、服务器权威（CSPRNG 洗牌，手牌只下发给本人，主机摊牌前也拿不到）、断线重连（本地令牌）、主机刷新不丢局、行动计时 + 超时自动过牌/弃牌、连续 2 次超时自动暂离、暂离/回归（回归后等到大盲位入局）、补码、中途离开（计入结算）、屏幕常亮、横竖屏提示、按住看牌防偷看。

**推荐功能（P1）**：预操作（过牌/弃牌、跟任何注、过牌）、下注快捷尺度（最小/½池/⅔池/1池/全下）+ 滑杆、时间银行、轮到你时震动+提示音、从机迷你公共牌 + 牌力提示、手牌记录/上一手回顾、全下时大屏显示胜率、暂停、现金局结算账本（最少转账）。

**未实现（按约定的 P2 可选项）**：前注、Straddle、Run It Twice、Bomb Pot、7-2 奖励、Rabbit Hunt、四色牌等。

> 筹码仅为娱乐记分，本应用不提供任何真实货币相关功能。
