import { config as loadEnv } from "dotenv";
import { defineConfig, env } from "prisma/config";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(packageDirectory, "../..");

loadEnv({ path: resolve(repositoryRoot, ".env") });

export default defineConfig({
  schema: resolve(packageDirectory, "prisma/schema.prisma"),
  migrations: {
    path: resolve(packageDirectory, "prisma/migrations")
  },
  datasource: {
    url: env("DATABASE_URL")
  }
});
