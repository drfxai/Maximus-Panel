# Maximus Panel — наглядная инструкция по установке

> **Другие языки:** [English](INSTALL.md) · [فارسی](INSTALL-fa.md) · [中文](INSTALL-zh.md)

Настройте Maximus Panel за 4 шага. Личный сервер не нужен.

> **Ещё проще — без терминала:** скопируйте `worker/worker.js` в панель Cloudflare, привяжите пространство `MAXIMUS_KV`, задайте секрет `ADMIN_TOKEN` и откройте URL воркера — панель встроена в сам скрипт и загружается сразу. Полное руководство: `worker/README.md`.

---

## Шаг 1 — Разверните Worker в Cloudflare

![Шаг 1 — Развертывание Worker](assets/install-step-1.webp)

Выполните эти команды в терминале:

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

Сохраните адрес Worker из последнего шага. Он понадобится на шаге 2.

---

## Шаг 2 — Откройте панель и подключите её

![Шаг 2 — Открытие панели](assets/install-step-2.webp)

Откройте адрес Worker из шага 1 в браузере — панель обслуживается
самим Worker, поэтому адрес Worker уже заполнен.

Затем перейдите в раздел V, **Подключение панели**, и введите только
**Токен администратора** — тот же `ADMIN_TOKEN`, который вы задали.

Нажмите **«Проверить подключение к бэкенду»**. Строка состояния
должна показать, что вы подключены.

(Открытие панели из любого другого места — GitHub Pages, папка
`dist/`, файл `index.html` — по-прежнему работает, но тогда введите
адрес Worker вручную в разделе V.)

---

## Шаг 3 — Создайте пользователя и получите QR-код

![Шаг 3 — Создание пользователя и QR-код](assets/install-step-3.webp)

Перейдите в раздел III, **Гладиаторы**, и создайте пользователя.

Затем откройте раздел II, **Подписка**. Скопируйте ссылку на подписку
или отсканируйте QR-код телефоном.

---

## Шаг 4 — Подключитесь в VPN-приложении

![Шаг 4 — Подключение в VPN-приложении](assets/install-step-4.webp)

Установите **v2rayNG**, **Hiddify** или **Streisand** на телефон
или компьютер.

Импортируйте ссылку на подписку или отсканируйте QR-код из шага 3.
Затем нажмите большую кнопку, чтобы подключиться. Готово.

---

## Нет сервера? Не проблема

Одного Worker достаточно. Личный сервер не нужен.

Личный сервер — опция: он добавляет только UDP (голосовые и
видеозвонки, игры) и REALITY / Hysteria2. Смотрите раздел IX,
**Мои серверы**, в панели.

---

## Устранение проблем

- **Неверный токен?** Токен в панели должен точно совпадать с тем
  `ADMIN_TOKEN`, который вы задали командой
  ключ KV `admin:token`.
- **Соединение блокируется?** `*.workers.dev` часто фильтруется.
  Укажите чистый IP как `PROXYIP` в `wrangler.toml` (и разверните
  заново) или используйте свой домен.
- **Не работают голосовые и видеозвонки?** У Worker нет UDP.
  Голосовые и видеозвонки требуют личного сервера (раздел IX).

Полные подробности: [worker/README.md](worker/README.md).
