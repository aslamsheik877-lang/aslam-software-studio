FROM node:24-bookworm-slim

WORKDIR /app

# Prisma needs openssl at runtime.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Install dependencies with workspace manifests available.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/agents/package.json packages/agents/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/queue/package.json packages/queue/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/task-workflow/package.json packages/task-workflow/package.json
COPY packages/valkey/package.json packages/valkey/package.json
RUN npm ci --include=dev

# Copy the source and build the database package and API.
COPY . .
RUN npm install --include=dev --no-audit --no-fund \
  && DATABASE_URL="${DATABASE_URL:-postgresql://build:build@localhost:5432/build}" npm run db:generate --workspace @aslam-studio/database \
  && npm run build --workspace @aslam-studio/database \
  && npm run build --workspace @aslam-studio/api

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["sh", "-c", "npm run db:migrate:deploy --workspace @aslam-studio/database && BOOTSTRAP_ADMIN_SKIP_EXISTING=1 node apps/api/dist/src/bootstrap-admin.js && node apps/api/dist/src/server.js"]
