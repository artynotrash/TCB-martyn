# Нарезчик стримов Twitch → Telegram

Бот сам берёт лучшие моменты со стримов выбранных стримеров и присылает в Telegram
готовые вертикальные клипы. Ничего не публикует — публикуешь ты.

**Сейчас готов этап 1:** Telegram-бот, список стримеров с галочками, `/run`.
Бот берёт топ клипов зрителей за последний стрим, делает вертикальную версию 1080×1920
и присылает в Telegram.

Всё работает без компьютера: управление с iPhone через Telegram, код крутится на
бесплатных GitHub Actions и Cloudflare Workers.

---

## Как это устроено

```
 iPhone (Telegram)
      │  команды и кнопки
      ▼
 Cloudflare Worker  ── хранит стримеров и настройки (KV)
      │  /run → запускает обработку
      ▼
 GitHub Actions  ── Twitch API → скачивает клипы → ffmpeg → 9:16
      │
      ▼
 Telegram: готовые клипы
```

| Папка / файл | Что там |
| --- | --- |
| `worker/` | Telegram-бот на Cloudflare Worker (команды, кнопки, запуск обработки) |
| `clipper/twitch.py` | Twitch API: последний стрим, клипы зрителей, скачивание |
| `clipper/detect.py` | Выбор моментов (этап 1 — по клипам зрителей) |
| `clipper/render.py` | Нарезка, кадр 9:16, подбор битрейта под 50 МБ |
| `clipper/telegram.py` | Отправка клипов в Telegram |
| `clipper/run.py` | Один скрипт обработки — работает и на Actions, и на любом VPS |
| `config.yaml` | Все настройки в одном файле |
| `.github/workflows/` | `deploy-worker.yml` — разворачивает бота; `process.yml` — обработка; `tests.yml` — тесты |

---

## Установка с iPhone — по шагам

Понадобится ~30 минут. Всё делается в Safari. Если какая-то страница GitHub
на телефоне не показывает нужную кнопку — нажми **«аА»** в адресной строке →
**«Запросить настольный веб-сайт»**.

В конце у тебя будет **7 секретов**. Записывай их в Заметки по ходу дела
(потом удали заметку).

| Имя секрета (вводить точно так) | Что это |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | токен бота от @BotFather |
| `TELEGRAM_OWNER_ID` | твой числовой Telegram ID |
| `TWITCH_CLIENT_ID` | Client ID приложения Twitch |
| `TWITCH_CLIENT_SECRET` | Client Secret приложения Twitch |
| `CLOUDFLARE_ACCOUNT_ID` | ID аккаунта Cloudflare |
| `CLOUDFLARE_API_TOKEN` | API-токен Cloudflare |
| `GH_DISPATCH_TOKEN` | токен GitHub, чтобы бот мог запускать обработку |

> В Cloudflare руками **ничего добавлять не нужно**: при развёртывании GitHub сам
> передаст нужные секреты в Worker.
> `GEMINI_API_KEY` понадобится только на этапе 3.

### Шаг 1. Telegram-бот → `TELEGRAM_BOT_TOKEN`

1. В Telegram открой **@BotFather** → `/newbot`.
2. Придумай имя (любое) и юзернейм (должен заканчиваться на `bot`).
3. BotFather пришлёт токен вида `1234567890:AAH...`. Это **`TELEGRAM_BOT_TOKEN`**.
4. Открой своего нового бота по ссылке от BotFather и нажми **Start**
   (иначе бот не сможет тебе писать).

### Шаг 2. Твой Telegram ID → `TELEGRAM_OWNER_ID`

1. Открой **@userinfobot** → Start.
2. Он ответит числом `Id: 123456789`. Это **`TELEGRAM_OWNER_ID`**.
   Бот будет отвечать только этому ID.

### Шаг 3. Twitch → `TWITCH_CLIENT_ID` и `TWITCH_CLIENT_SECRET`

1. Зайди на **dev.twitch.tv/console** под своим аккаунтом Twitch.
   (Twitch требует включённую двухфакторную защиту — если попросит, включи её
   в настройках Twitch → Безопасность.)
2. **Register Your Application** (Зарегистрировать приложение):
   - Name: любое, например `clipper-bot-<твой ник>` (имя должно быть уникальным);
   - OAuth Redirect URLs: `http://localhost`;
   - Category: **Application Integration**;
   - Client Type: **Confidential**.
3. Нажми **Create**, потом **Manage** у созданного приложения.
4. **Client ID** — это **`TWITCH_CLIENT_ID`**.
5. Нажми **New Secret** — появится **`TWITCH_CLIENT_SECRET`** (показывается один раз,
   сразу скопируй).

### Шаг 4. Cloudflare → `CLOUDFLARE_ACCOUNT_ID` и `CLOUDFLARE_API_TOKEN`

1. Зарегистрируйся на **dash.cloudflare.com** (бесплатно).
2. Открой в меню **Workers & Pages** (Compute → Workers & Pages). Если Cloudflare
   предложит выбрать поддомен `*.workers.dev` — выбери любой. Это нужно один раз.
3. **Account ID**: на той же странице Workers & Pages справа (или внизу на телефоне)
   есть **Account ID** → Copy. Это **`CLOUDFLARE_ACCOUNT_ID`**.
   (Ещё вариант: он есть в адресной строке — длинный набор букв и цифр после
   `dash.cloudflare.com/`.)
4. **API Token**: нажми на значок профиля → **My Profile** → **API Tokens** →
   **Create Token** → у шаблона **Edit Cloudflare Workers** нажми **Use template**.
   - Account Resources: **Include → твой аккаунт**;
   - Zone Resources: **Include → All zones**;
   - **Continue to summary** → **Create Token** → скопируй.
   Это **`CLOUDFLARE_API_TOKEN`**.

### Шаг 5. GitHub-токен → `GH_DISPATCH_TOKEN`

Он нужен, чтобы бот по команде `/run` запускал обработку в этом репозитории.

1. На github.com: аватар → **Settings** → внизу **Developer settings** →
   **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Token name: `clipper-bot`. Expiration: **1 год** (или No expiration).
3. Repository access: **Only select repositories** → выбери этот репозиторий.
4. Permissions → Repository permissions → **Actions: Read and write**
   (Metadata: Read-only включится сам).
5. **Generate token** → скопируй. Это **`GH_DISPATCH_TOKEN`**.

### Шаг 6. Вставить секреты в GitHub

1. Открой этот репозиторий на github.com → **Settings** → слева
   **Secrets and variables** → **Actions**.
2. Для каждого из 7 секретов: **New repository secret** → Name (точно как в таблице выше)
   → Secret (значение) → **Add secret**.

### Шаг 7. Развернуть бота

1. Код бота должен быть в ветке **main** (если он в другой ветке — открой Pull request
   и нажми **Merge**).
2. Вкладка **Actions** → слева **Deploy bot (Cloudflare Worker)** → **Run workflow** →
   **Run workflow**.
3. Через 1–2 минуты появится зелёная галочка, а бот напишет тебе
   «✅ Бот развёрнут и подключён».

Если красный крестик — нажми на запуск и посмотри, какой шаг упал. Самые частые причины:
- *«Не хватает секретов»* — какое-то имя секрета написано с ошибкой;
- *«Cloudflare не пускает»* — неверный `CLOUDFLARE_API_TOKEN` или `CLOUDFLARE_ACCOUNT_ID`;
- *про subdomain* — сделай пункт 2 из шага 4 и перезапусти.

### Шаг 8. Пользоваться

1. Пришли боту ссылку, например `https://twitch.tv/stableronaldo`. Можно несколько сразу.
2. `/run stableronaldo` — через 3–10 минут придут вертикальные клипы.

---

## Команды бота

| Команда | Что делает |
| --- | --- |
| ссылка `twitch.tv/ник` | Добавляет стримера, нарезка сразу включена |
| `/list` | Список с переключателями ✅ / ⬜, кнопка ⚙️ — настройки |
| `/settings ник` | Длина клипа (по умолчанию 15–60 с), максимум клипов (8), язык заголовков, вёрстка |
| `/run ник` | Обработать последний стрим сейчас. `/run` без ника — всех включённых |
| `/top5 ник` | 5 лучших моментов последнего стрима **горизонтально**, как в стриме — чтобы самому сделать вертикаль. Число любое от 1 до 20: `/top3`, `/top10` |
| `/status` | Что сейчас обрабатывается, сколько клипов за сегодня |
| `/example` | Профиль стиля — будет на этапе 4 |

Бот отвечает только владельцу (`TELEGRAM_OWNER_ID`), чужие сообщения игнорирует.

### Что приходит на каждый клип (этап 1)

Вертикальное видео 1080×1920 (H.264 + AAC, оригинальный звук, < 50 МБ) и подпись:
стример, просмотры, название клипа, кто его сделал, ссылка на момент в VOD
и на оригинальный клип.

**Вёрстка** (меняется в `/settings`):
- **9:16** — вертикальная рамка на всю высоту кадра по центру;
- **размытие** — более широкий кадр по центру, сверху и снизу размытые полосы.

Момент вырезается **из записи стрима (VOD)** по месту клипа зрителя, а не из файла
самого клипа: Twitch впечатывает в клипы субтитры, если автор клипа их включил,
и чистой версии у клипа нет. Скачивается только нужный отрезок, не вся запись.

Если запись стрима удалена или только для подписчиков — бот предупредит, возьмёт
клипы зрителей за последние 48 часов и нарежет их из файлов клипов
(в подписи будет пометка «возможны титры автора клипа»).

---

## Как запустить обработку вручную (без бота)

GitHub → **Actions** → **Process streamer** → **Run workflow** → впиши ник → **Run workflow**.
Поле «Настройки» можно оставить пустым — возьмутся значения из `config.yaml`.

На своём сервере (VPS) то же самое одной командой:

```bash
pip install -r requirements.txt   # + ffmpeg
export TWITCH_CLIENT_ID=... TWITCH_CLIENT_SECRET=... TELEGRAM_BOT_TOKEN=... TELEGRAM_OWNER_ID=...
python -m clipper.run --streamer stableronaldo --settings '{"max_clips": 5, "layout": "blur"}'
```

## Как добавить или поменять ключ

GitHub → Settings → Secrets and variables → Actions → нажми на секрет → **Update**.
Если менял секрет бота (`TELEGRAM_*`, `TWITCH_*`, `GH_DISPATCH_TOKEN`) —
перезапусти **Actions → Deploy bot (Cloudflare Worker) → Run workflow**,
чтобы он попал в Worker.

## Как сменить ИИ

ИИ подключается на этапе 3. Будет так: в `config.yaml` строка
`ai: provider: gemini` → поменять на другого провайдера (например `claude`),
и добавить его ключ в секреты.

## Лимиты (всё бесплатно)

- **GitHub Actions** — в публичном репозитории минуты не ограничены; одно задание — до 6 часов.
- **Cloudflare Workers** — 100 000 запросов в день; **KV** — 1000 записей в день
  (бот тратит 1–3 записи на нажатие кнопки).
- **Telegram** — бот может отправить файл до 50 МБ, поэтому битрейт подбирается под длину клипа.

## Тесты

Запускаются сами на каждый push (Actions → Tests): поиск моментов, кадрирование,
рендер на коротком тестовом видео, логика бота.

## Этапы

1. ✅ **Бот и клипы зрителей** — готово.
2. Свои моменты из VOD: чат, громкость, расшифровка, слежение за людьми в кадре,
   сырой фрагмент, автозапуск после конца стрима.
3. ИИ (Gemini): границы, заголовки, плашка на клипе.
4. Обучение: оценки 👍/👎, поправки обрезки, `/example`, профиль стиля.
5. Подборки.
