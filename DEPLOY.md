# نشر EGX ENGINE أونلاين 🚀

## الطريقة ١: نفق Cloudflare (أسرع شكل مبدئي — مؤقت)

دي أسرع طريقة تعرض المشروع دلوقتي من غير حساب ولا استضافة:

```powershell
# السيرفر لازم يكون شغال
cd egx-engine
node server.mjs

# في ترمينال تاني
& "$env:TEMP\cloudflared.exe" tunnel --url http://127.0.0.1:4310 --no-autoupdate
```

- هيطلعلك رابط زي `https://xxxx.trycloudflare.com` — أي حد يفتحه من أي مكان.
- **مؤقت:** الرابط بيتغير كل مرة، وبيشتغل بس ما دام جهازك والسيرفر شغالين.
- مناسب للعرض والتجربة، مش للإنتاج.
- السيرفر فيه حد بسيط للطلبات (rate limit) عشان ما يتضربش لو اتعرض على الإنترنت.

## الطريقة ٢: Render (استضافة دائمة مجانية)

1. ارفع مجلد `egx-engine` على GitHub (لو Git مش متثبت: ارفع الملفات من موقع GitHub نفسه أو ثبّت Git for Windows).
2. ادخل [render.com](https://render.com) واعمل **New → Web Service** واختار الريبو.
3. الإعدادات:
   - Runtime: **Node**
   - Build Command: سيبها فاضية (مفيش dependencies)
   - Start Command: `node server.mjs`
   - Environment: `HOST=0.0.0.0`
   - Health Check Path: `/healthz`
4. Render بيحدد `PORT` تلقائيًا والسيرفر بيقرأه من البيئة.
5. اضغط Deploy.

أو استخدم ملف `render.yaml` الموجود لو بتدخل من Render Blueprint.

> ملاحظة: التخزين على الخطة المجانية مؤقت — سجل القرارات (`reports/journal.json`) والخطط بيضيعوا مع كل إعادة نشر. لو عايزهم يفضلوا، اربط Persistent Disk (خطط مدفوعة) أو احفظ نسخة منهم عندك.

## الطريقة ٣: VPS أو أي سيرفر Docker

```bash
docker build -t egx-engine .
docker run -d --name egx-engine -p 4310:4310 \
  -v egx-reports:/app/reports \
  -v egx-data:/app/data \
  egx-engine
```

بعدها حط Nginx أو Caddy قدامه لـ HTTPS.

## ملاحظات مهمة قبل النشر

- الأسعار والأرقام من مصدر عام وممكن تتأخر — مفيش تنفيذ أوامر حقيقية.
- مفيش تسجيل دخول ولا بيانات شخصية؛ لو هتضيفه، خليها قبل ما يبقى عام.
- السيرفر بيعمل 44 طلب بيانات أول مرة؛ الكاش على القرص بيقلل التكرار.
- التوقيت الافتراضي للجلسة بتوقيت القاهرة، ومش بيتحقق من الإجازات الرسمية.
