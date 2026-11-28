# Maximus Panel — Visual Setup Guide

> **Other languages:** [فارسی](INSTALL-fa.md) · [Русский](INSTALL-ru.md) · [中文](INSTALL-zh.md)

Set up Maximus Panel in 4 steps. No personal server needed.

> **Even simpler — no terminal:** copy `worker/worker.js` into the Cloudflare dashboard, bind the `MAXIMUS_KV` namespace, add a KV entry `admin:token` with a long random token (dashboard: KV → MAXIMUS_KV → Add entry; never a secret binding — it breaks startup with error 1101), and open the Worker URL — the panel is embedded in the script and loads immediately. Full paste guide: `worker/README.md`.

---

## Step 1 — Deploy the Worker to Cloudflare

![Step 1 — Deploy the Worker](assets/install-step-1.webp)

Run these commands in a terminal:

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

Save the Worker URL from the last step. You need it in Step 2.

---

## Step 2 — Open the panel and connect it

![Step 2 — Open the panel](assets/install-step-2.webp)

Open the Worker URL from Step 1 in a browser — the panel is served by
the Worker itself, so the Worker address is already filled in.

Then go to section V, **Panel Connection**, and enter only the
**Admin token** — the same `ADMIN_TOKEN` you set.

Click **Test backend connection**. The status line should say you are connected.

(Opening the panel from anywhere else — GitHub Pages, `dist/`,
the single-file `index.html` — still works, but then enter the
Worker URL by hand in section V.)

---

## Step 3 — Create a user and get the QR

![Step 3 — Create a user and get the QR](assets/install-step-3.webp)

Go to section III, **Gladiators**, and create a user.

Then open section II, **Subscription**. Copy the subscription link,
or scan the QR code with your phone.

---

## Step 4 — Connect in a VPN client app

![Step 4 — Connect in a VPN client](assets/install-step-4.webp)

Install **v2rayNG**, **Hiddify** or **Streisand** on your phone or computer.

Import the subscription link or scan the QR code from Step 3.
Then tap the big button to connect. Done.

---

## No server? No problem

The Worker alone is enough. No personal server is needed.

A personal server is optional — it only adds UDP (voice/video calls,
gaming) and REALITY / Hysteria2. See section IX, **My Servers**, in the panel.

---

## Troubleshooting

- **Wrong token?** The token in the panel must be exactly the same as
  the token you stored as KV key `admin:token`.
- **Connection blocked?** `*.workers.dev` is often filtered. Set a clean
  IP as `PROXYIP` in `wrangler.toml` (and redeploy), or use your own domain.
- **No voice/video calls?** The Worker has no UDP. Voice and video calls
  need a personal server (section IX).

Full details: [worker/README.md](worker/README.md).
