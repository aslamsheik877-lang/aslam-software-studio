import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

export type DatabaseClient = PrismaClient;

export function createDatabaseClient(connectionString: string): DatabaseClient {
  if (connectionString.trim().length === 0) {
    throw new Error("A PostgreSQL DATABASE_URL is required to create the database client.");
  }

  const adapter = new PrismaPg({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000
  });

  return new PrismaClient({ adapter });
}

export async function verifyDatabaseConnection(client: DatabaseClient): Promise<void> {
  await client.$connect();
  await client.$queryRaw`SELECT 1`;
}
