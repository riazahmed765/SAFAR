FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

COPY . .
RUN npm ci --include=dev \
    && npm run db:generate \
    && npm run build:api \
    && npm cache clean --force

USER node
EXPOSE 10000
CMD ["node", "server/dist/server.js"]
