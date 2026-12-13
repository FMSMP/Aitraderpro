# راهنمای نصب و انتشار — AI Trader Pro (نسخه وب)

## اجرای محلی (برای تست، ۲ دقیقه)

پیش‌نیاز: Python 3.11+

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # ویندوز: .venv\Scripts\activate
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

مرورگر → `http://localhost:8000` — تمام! Backend خودش فرانت‌اند را میزبانی می‌کند.

- مستندات تعاملی API: `http://localhost:8000/docs`
- اگر پورت اشغال است: `--port 8010`

## روش ۱ — استقرار روی VPS یا Render (پیشنهادی)

چون Backend هم داده بازار را می‌گیرد هم موتور معاملات است، **حداقل یک سرویس سرور لازم است** (GitHub Pages به‌تنهایی Backend را اجرا نمی‌کند).

### Render (رایگان با محدودیت خاموشی خودکار)

1. ریپو را به GitHub پوش کنید
2. Render.com → New → Web Service → اتصال ریپو
3. تنظیمات:
   - Runtime: Python 3
   - Build Command: `pip install -r backend/requirements.txt`
   - Start Command: `cd backend && python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT`
4. آدرس HTTPS که Render می‌دهد، هم سایت است هم API

> در پلن رایگان Render، سرویس بعد از ۱۵ دقیقه بی‌استفاده خاموش می‌شود؛ اولین بازدید کند است. برای سایت جدی، VPS ارزان‌قیمت یا پلن پولی بهتر است.

### VPS (Ubuntu)

```bash
sudo apt update && sudo apt install -y python3-venv nginx
git clone <your-repo> && cd aitrader-website/backend
python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt
nohup .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 &
# nginx reverse proxy + certbot برای HTTPS
sudo certbot --nginx -d your-domain.ir
```

## روش ۲ — GitHub Pages (فرانت) + Backend جدا

1. ریپو را به GitHub بدهید (سورس کامل موجود است)
2. Settings → Pages → Branch: `main` → Folder: `/web` → Save
3. آدرس سایت: `https://<user>.github.io/<repo>/`
4. Backend را طبق روش ۱ روی Render/VPS اجرا کنید (حتماً HTTPS)
5. در سایت: «تنظیمات و مدیریت ریسک → اتصال به Backend» آدرس سرور را وارد و «تست و ذخیره» بزنید

> نکته فنی: صفحه HTTPS فقط به سرور HTTPS وصل می‌شود (قانون mixed-content مرورگرها). سرور localhost در Chrome از این قانون مستثناست. CORS در Backend باز است، اما برای محیط واقعی در `app/main.py` مقدار `allow_origins` را به دامنه خودتان محدود کنید.

## روش ۳ — Docker

```bash
cd backend
docker compose up -d --build
# سایت: http://server:8000  + PostgreSQL + Redis
```

## متغیرهای محیطی مهم

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| `DATABASE_URL` | SQLite فایل | برای تولید: `postgresql+psycopg2://...` |
| `INITIAL_CAPITAL` | `10000` | سرمایه اولیه مجازی |
| `RISK_PCT` | `0.75` | ریسک پیش‌فرض هر معامله ٪ |
| `DAILY_LOSS_LIMIT_PCT` | `3.0` | حد ضرر روزانه ٪ |
| `MAX_OPEN_POSITIONS` | `5` | حداکثر معاملات باز |
| `ALLOW_SIMULATION` | `1` | `0` = در قطعی منابع واقعی، داده شبیه‌سازی تولید نشود |

## تست

```bash
cd backend && python -m pytest tests/ -q
```

## عیب‌یابی

| مشکل | راه‌حل |
|---|---|
| نقطه قرمز «قطع اتصال» | Backend اجرا نیست یا آدرس سرور در تنظیمات اشتباه است |
| برچسب «شبیه‌سازی» روی قیمت‌ها | سرور در آن لحظه به Bitpin/Binance/Yahoo دسترسی ندارد؛ خودکار برمی‌گردد |
| منبع کندل = binance ولی قیمت = bitpin | طبیعی است: Bitpin اندپوینت کندل عمومی ندارد؛ قیمت زنده از Bitpin، کندل از Binance |
| بک‌تست خطای ۵۰۳ | بک‌تست فقط روی داده واقعی اجرا می‌شود؛ منبع واقعی در دسترس نیست |
| اخبار خالی | یک منبع RSS از شبکه سرور فیلتر باشد؛ بقیه منابع کار می‌کنند و وضعیت هر منبع بالای صفحه نمایش داده می‌شود |
