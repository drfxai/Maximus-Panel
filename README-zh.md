# Maximus Panel

> **语言：** [English](README.md)（默认） · [فارسی](README-fa.md) · [Русский](README-ru.md) · [中文](README-zh.md)

> 📖 **图文安装指南：** [INSTALL-zh.md](INSTALL-zh.md)——4 步完成安装，配有图片。

![Maximus Panel — 斗兽场中的角斗士](assets/promo-hero.webp)

MAXIMUS-VPN 的连接管理面板——罗马角斗士主题，灵感来自电影《角斗士》(2000)，
银河蓝浅色与深色主题，液态玻璃设计。面板界面默认使用**英语**，**波斯语、
俄语和中文**可作为选项切换（面板顶部的语言切换器；选择会被记住）。
静态前端，另加一个**可选的 Cloudflare Worker 后端**（`worker/`），用于真实的
用户管理和订阅——没有它时，面板以纯本地模式运行（localStorage、演示用户）。

面板的九分区结构参考了 NightLine；没有复制其任何代码（其许可证为
NOASSERTION，详见 `THIRD_PARTY_NOTICES.txt`）。后端仅借鉴了类似项目
（Tabora、Apex、BPB、edgetunnel）的思路——流量/有效期自动停用、多格式订阅、
隐藏管理路径——所有代码均为 Maximus 从零编写。

## 展示 — Showcase

![液态玻璃面板：统计、二维码与世界地图](assets/promo-features.webp)

![Cloudflare 隧道 + 个人 Ubuntu 服务器，以光线相连](assets/promo-server.webp)

真实 Worker 隧道 + 智能个人服务器（第 IX 区）：没有个人服务器时仅使用
Worker；有了个人服务器，UDP、REALITY 和 Hysteria2 也随之可用。

## 分区 — Sections

| # | 分区 | 功能 |
|---|------|------|
| I | 指挥仪表盘 | 军团统计、快捷方式、最新角斗士 |
| II | 订阅 | 订阅链接、VLESS / Trojan 配置、二维码 |
| III | 角斗士（订阅用户） | 创建、搜索、启用/停用、删除 |
| IV | WARP 锻造间 | WireGuard / AmneziaWG / MASQUE 配置，使用真实 X25519 密钥 |
| V | 面板连接 | 域名、端口、订阅路径、Worker 地址 |
| VI | 网络实验室 | 三个解析器的 DoH 测试、CIDR 采样、JSON 输出 |
| VII | 路由与 DNS | 私有 DNS、ProxyIP、链式代理、JSON 文档 |
| VIII | 顾问与安全 | 顾问命令、安全检查清单、JSON 备份 |
| IX | 我的服务器 | 个人 Ubuntu 服务器作为额外节点——自动安装 Xray（本地连接器）、REALITY 与 Hysteria2 |

## 后端 — Worker

`worker/` 目录是一个单文件 Cloudflare Worker（无 npm 依赖）：KV 中的用户
管理、Bearer 令牌管理 API、每个用户的公开订阅——**以及真实的 VLESS/Trojan
隧道**：客户端通过 WebSocket 连接到 Worker，Worker 读取头部并用
`cloudflare:sockets` 代理 TCP 流量。因此生成的配置只有在 `wrangler deploy`
之后才能连接——不需要个人服务器。完整的部署、ProxyIP 与真实客户端测试
细节见 `worker/README.md`。

**架构——各部分在哪里运行：**

| 部分 | 位置 | 默认 |
|------|------|------|
| 面板（前端） | **由 Worker 本身提供服务**（Static Assets，`dist/`）——一个地址即面板 + API + 隧道。Pages / GitHub Pages / 静态主机仍可作为独立主机使用 | — |
| Worker：管理 API + 订阅 + **隧道** | Cloudflare Workers，`*.workers.dev` | 取自请求本身——`wrangler deploy` 之后**无需额外设置** |
| 隧道连接地址（客户端连接的主机） | **Worker 本身**——或 ProxyIP / 个人域名 | Worker 主机；面板中的手动 **Domain** 字段可以更改它 |

`workers.dev` 通常会被过滤 VPN 流量；因此链接可以改而指向一个
**ProxyIP**（干净的 Cloudflare IP，`PROXYIP` 变量）或绑定到 Worker 的
**个人域名**——而 SNI 始终保持为 Worker 主机。Worker 上无法使用 UDP
（Telegram 通话、游戏、QUIC 均不可用）；绕过方法是使用个人服务器
（`FEATURE-ROADMAP.md`）。

生成链接中连接地址的优先级：面板中的手动 Domain 字段（`?domain=`）>
Worker 中的第一个 `PROXYIP` > `PANEL_DOMAIN` 变量 > 请求中 Worker 自身
的主机 > 占位符 `maximus.drfx.online`（目前还没有真实域名）。

快速部署——一个地址即面板、API、订阅和隧道：

```bash
npm run build     # 先构建 dist/——Worker 将提供该目录的服务
cd worker
wrangler kv namespace create MAXIMUS_KV   # 把 id 放入 wrangler.toml
wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"   # 长随机令牌
wrangler deploy                           # -> https://maximus-panel-worker.<you>.workers.dev
```

打开该地址：面板由 Worker 本身加载，第 V 区“面板连接”中的 Worker
地址已自动填好——只需输入一次管理令牌。没有 Worker 地址时，面板与之
前一样以纯本地模式运行。

多格式订阅：纯文本、base64、Clash/Mihomo YAML 与 Sing-box JSON——通过
`?format=` 或根据客户端 User-Agent 自动识别。已停用、已过期或流量超限的
用户的订阅会自动返回 403（自动停用）。管理 API 也可以通过 `ADMIN_PATH`
隐藏在秘密路径之后。

**个人服务器（可选）：** 仅靠 Worker 没有 UDP、REALITY 或 Hysteria2——这些
只有在个人服务器上才可能实现。第 IX 区“我的服务器”将一台 Ubuntu 服务器
注册为额外节点；每位角斗士可以选择使用“Worker 隧道”或“个人服务器”。
浏览器和 Worker 都无法 SSH，因此安装由小巧的 `server/connector.mjs`
连接器完成——用户只需在自己的电脑上运行一次（或从面板内调用其本地桥）：
安装 Xray、配置 VLESS/Trojan/REALITY/Hysteria2、健康检查与服务器注册。
SSH 密码仅在当次会话的内存中存在，绝不会被保存、备份或发送给 Worker；
REALITY 私钥只存在于用户电脑上的结果文件中。Worker 只在 `/api/servers`
中保留经过清理的服务器记录，就绪服务器上的用户订阅会返回该服务器的链接
（+ REALITY 与 Hysteria2）；未安装或未注册的服务器返回 503，而不是 Worker
链接。完整细节见 `server/README.md` 与 `worker/README.md`。

## 运行 — Run

```bash
npm install
npm run build     # 生成 dist/ 与单文件 index.html
npm run dev       # 在 http://localhost:8080/ 提供 dist/
```

或者完全不用任何工具：在浏览器中打开 `index.html` 即可（`assets/` 中的
图片与 `vendor/` 中的二维码库必须放在旁边）。

## 部署 — Deploy

- **Cloudflare Pages：** 部署 `dist/` 输出（`npm run build`，然后
  `npx wrangler pages deploy dist --project-name maximus-panel`）。
- **GitHub Pages：** 用 Pages 从 `main` 分支与根目录提供本仓库；根目录
  的单文件 `index.html` 已就绪。
- **后端（可选）：** 按上文“后端”一节从 `worker/` 部署；在“面板连接”中
  输入 Worker 地址，使面板连接到 API。

## 测试 — Tests

```bash
npm test          # 单元 + 构建 + DOM + Worker + i18n 测试（91 个测试，无需浏览器）
npm run test:worker  # 仅 Worker 测试（16 个管理 + 16 个隧道 + 6 个服务器测试）
npm run test:e2e  # Playwright 端到端测试（需要：npx playwright install chromium）
npm run check     # 对每个 JS 文件执行 node --check + worker.js 导入检查
```

细节与已修复的错误见 `TEST_REPORT.md` 与 `CHANGELOG.md`。

## 仓库结构 — Layout

```text
src/
  index.html      HTML 外壳（9 个分区，默认英语，可选 fa/ru/zh）
  styles.css      设计变量，银河蓝浅色/深色，液态玻璃
  app.js          DOM 绑定、下拉菜单、持久化、主题与语言切换器
  lib/
    core.js       纯逻辑（链接、CIDR、路由、WARP 配置、备份、
                  个人服务器记录 / 链接 / Xray 配置 / 安装脚本）
    i18n.js       语言词典（默认 en，fa、ru、zh）+ dir/lang 切换
    x25519.js     真实的 X25519（RFC 7748），用于 WARP 密钥对
server/           connector.mjs — 个人服务器安装的本地 SSH 桥
                （零依赖，Node ≥ 20）；README.md 说明
                “一次完成 / 自动完成”的分工与凭据规则
assets/           colosseum.webp.b64、helmet.webp.b64——图片以 base64 *文本*形式保存
                （GitHub 快照推送仅接受 UTF-8 文件；
                `npm run build` 将其解码为 dist/assets/*.webp 并
                嵌入单文件 index.html）
                promo-hero.webp、promo-features.webp、promo-server.webp——
                本 README 的宣传图片（二进制文件，通过 GitHub 网页界面上传，
                而非快照推送）
vendor/           qrcode.min.js — qrcode-generator 1.4.4，内置，MIT
scripts/          build.mjs、serve.mjs、e2e.mjs
tests/            core、x25519、build、dom、server、i18n 测试（node:test）
worker/           worker.js（单文件后端）、wrangler.toml、
                README.md、tests/worker.test.mjs、tests/tunnel.test.mjs、
                tests/servers.test.mjs
dist/             构建输出（已忽略）
index.html        单文件发行版（已构建，约 1.6 MB）
```

## 诚实的限制 — Honest limitations

- **演示数据：** 前四位角斗士（`Maximus` 等）是示例；删除它们后面板保持
  为空，您的真实数据保存在 localStorage 中。
- **不是真正的 WARP：** 锻造间会生成真实的 X25519 密钥，但地址
  `172.16.0.2/32` 与 `Reserved = 0` 是占位符；真实地址与 Reserved 只能
  通过 Cloudflare WARP 帐户的官方注册获得。私钥从不保存——关闭页面后
  必须重新生成。
- **MASQUE** 导出为 JSON 配置文件，而非 `.conf`（MASQUE 没有 `.conf`
  格式）。
- **AmneziaWG：** junk 设置仅在客户端生效，且只适用于兼容 AmneziaWG 的
  服务器；标准 WARP 服务器可能会拒绝它们。
- **DoH / CIDR：** DoH 测试依赖互联网访问与解析器的 CORS；如果网络被
  屏蔽，面板会显示“无响应”而不会卡住。CIDR 采样仅从范围生成随机 IP，
  不测试真实连接。
- **二维码：** 使用内置库，可离线工作。
- **Worker 隧道仅支持 TCP——无 UDP：** Telegram 语音/视频通话、大多数游戏
  与 QUIC 无法通过隧道（Workers 平台的限制）。绕过方法是使用个人服务器
  （第 IX 区 + `server/README.md`）。免费 Worker 的限制：每天 10 万次请求
  与 CPU 上限；`workers.dev` 通常会被过滤 VPN 流量——因此连接地址可以是
  ProxyIP 或个人域名。`usedBytes` 按每个隧道会话的字节数计量（尽力而为：
  在会话结束时记录）。细节见 `worker/README.md`。
- **个人服务器——尚未在真实服务器上测试过实际安装：** 连接器已通过
  `--dry-run`（打印全部 SSH 命令）、本地桥（`/health` + 令牌强制 + 无密码
  的干净错误）与单元测试检查，但本环境中没有真实的 Ubuntu 服务器可供执行
  实际安装。在真实服务器上信任它之前，请先阅读 `--dry-run` 的输出。
