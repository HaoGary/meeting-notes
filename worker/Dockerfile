# 競品分析 Worker：Playwright 官方映像（已內含 Chromium 與中文字型以外的系統相依套件）
# playwright 套件版本必須與映像版本相同（package.json 固定 1.63.0）
FROM mcr.microsoft.com/playwright:v1.63.0-noble

# 中文網站截圖需要 CJK 字型
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src

# 以非 root 使用者執行（映像內建 pwuser）
USER pwuser
CMD ["node", "src/index.js"]
