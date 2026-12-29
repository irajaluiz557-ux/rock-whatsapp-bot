FROM node:22-bookworm-slim
ENV NODE_ENV=production PUPPETEER_SKIP_DOWNLOAD=true PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
RUN apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg ca-certificates fonts-liberation tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY railway/package.json ./package.json
RUN npm install --omit=dev --ignore-scripts
COPY railway/server.mjs ./server.mjs
COPY lib/flow.mjs lib/health.mjs lib/video.mjs ./lib/
COPY public ./public
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","server.mjs"]
