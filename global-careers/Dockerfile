FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATABASE_PATH=/app/data/atlashire.db

COPY package.json server.mjs ./
COPY src ./src
COPY public ./public
# Runs as root so the mounted Railway volume at /app/data is writable.
RUN mkdir -p /app/data

EXPOSE 3000

CMD ["node", "server.mjs"]
