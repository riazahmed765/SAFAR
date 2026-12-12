FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY admin/package.json admin/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci
COPY server server
COPY packages packages
COPY prisma prisma
COPY prisma.config.ts tsconfig.base.json ./
RUN npm run db:generate && npm run build:api

FROM build AS migrate
CMD ["npm", "run", "db:migrate"]

FROM build AS runtime
RUN npm prune --omit=dev
ENV NODE_ENV=production
USER node
EXPOSE 4000
CMD ["node", "server/dist/server.js"]
