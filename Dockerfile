FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4310

COPY package.json ./
COPY . .

# Hugging Face Spaces بيشغّل الحاويات بمستخدم غير جذري (UID 1000) — نجهّز الصلاحيات
RUN chown -R node:node /app
USER node

EXPOSE 4310

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4310/healthz || exit 1

CMD ["node", "server.mjs"]
