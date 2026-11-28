# Maximus Panel — 图文安装指南

> **其他语言：** [English](INSTALL.md) · [فارسی](INSTALL-fa.md) · [Русский](INSTALL-ru.md)

只需 4 步即可完成 Maximus Panel 的安装。不需要个人服务器。

> **更简单——无需终端：** 将 `worker/worker.js` 复制到 Cloudflare 控制面板中，绑定 `MAXIMUS_KV` 命名空间，设置 `ADMIN_TOKEN` 密钥，然后打开 Worker 网址——面板已嵌入脚本中，会立即加载。完整粘贴指南见 `worker/README.md`。

---

## 第 1 步 — 把 Worker 部署到 Cloudflare

![第 1 步 — 部署 Worker](assets/install-step-1.webp)

在终端中运行以下命令：

```bash
npm run build     # from the repo root — builds dist/, which the Worker serves
cd worker
npm install -g wrangler        # once, if wrangler is not installed

# 1. Create the KV namespace and paste the returned id into wrangler.toml
wrangler kv namespace create MAXIMUS_KV
wrangler kv namespace create MAXIMUS_KV --preview

# 2. Set the admin token as a KV entry (NOT a secret binding — a secret
#    breaks Worker startup with Cloudflare error 1101)
wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"

# 3. Deploy
wrangler deploy
#    -> https://maximus-panel-worker.<your-subdomain>.workers.dev
```

请保存最后一步得到的 Worker 地址，第 2 步会用到它。

---

## 第 2 步 — 打开面板并连接

![第 2 步 — 打开面板](assets/install-step-2.webp)

在浏览器中打开第 1 步得到的 Worker 地址——面板由 Worker 本身提供
服务，因此 Worker 地址已自动填好。

然后进入第 V 部分**面板连接**，只需输入**管理员令牌**——与你设置的
`ADMIN_TOKEN` 相同。

点击**测试后端连接**。状态栏应显示已连接。

（从其他地方打开面板——GitHub Pages、`dist/` 目录、单文件
`index.html`——仍然可用，但需要在第 V 部分手动输入 Worker 地址。）

---

## 第 3 步 — 创建用户并获取二维码

![第 3 步 — 创建用户并获取二维码](assets/install-step-3.webp)

进入第 III 部分**角斗士**，创建一个用户。

然后打开第 II 部分**订阅**。复制订阅链接，
或用手机扫描二维码。

---

## 第 4 步 — 在 VPN 客户端中连接

![第 4 步 — 在 VPN 客户端中连接](assets/install-step-4.webp)

在手机或电脑上安装 **v2rayNG**、**Hiddify** 或 **Streisand**。

导入订阅链接，或扫描第 3 步的二维码。
然后点击大按钮连接。完成。

---

## 没有服务器？没问题

仅用 Worker 就足够了，不需要个人服务器。

个人服务器是可选项——它只增加 UDP（语音/视频通话、游戏）
和 REALITY / Hysteria2。请参阅面板中的第 IX 部分**我的服务器**。

---

## 故障排除

- **令牌错误？**面板中输入的令牌必须与你用
  作为 KV 键 `admin:token` 存储的令牌 完全一致。
- **连接被拦截？**`*.workers.dev` 经常会被过滤。请在 `wrangler.toml`
  中把一个干净 IP 设为 `PROXYIP`（然后重新部署），或使用你自己的域名。
- **语音/视频通话无法使用？**Worker 没有 UDP。语音和视频通话
  需要个人服务器（第 IX 部分）。

完整详情：[worker/README.md](worker/README.md)。
