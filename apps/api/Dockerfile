FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/api/tsconfig.json apps/api/tsconfig.json
COPY apps/api/src apps/api/src
COPY packages/database/package.json packages/database/package.json
COPY packages/database/tsconfig.json packages/database/tsconfig.json
COPY packages/database/prisma packages/database/prisma
COPY packages/database/prisma7.config.ts packages/database/prisma7.config.ts
COPY packages/database/src packages/database/src
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm ci --ignore-scripts && DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run db:generate --workspace=@aslam-studio/database && npm run build --workspace=@aslam-studio/database && npm run build --workspace=@aslam-studio/api

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/database/dist ./packages/database/dist
COPY --from=build /app/packages/database/generated ./packages/database/generated
COPY --from=build /app/packages/database/prisma ./packages/database/prisma
COPY --from=build /app/packages/database/prisma7.config.ts ./packages/database/prisma7.config.ts
EXPOSE 3001
CMD ["sh", "-c", "npx prisma migrate deploy --config packages/database/prisma7.config.ts && node apps/api/dist/index.js"]
