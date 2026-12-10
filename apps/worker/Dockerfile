FROM node:24-alpine AS build
WORKDIR /app
COPY . .
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm ci --ignore-scripts && DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run db:generate --workspace=@aslam-studio/database && npm run build --workspace=@aslam-studio/database && npm run build --workspace=@aslam-studio/queue && npm run build --workspace=@aslam-studio/task-workflow && npm run build --workspace=@aslam-studio/valkey && npm run build --workspace=@aslam-studio/agents && npm run build --workspace=@aslam-studio/worker

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
CMD ["node", "apps/worker/dist/src/index.js"]
