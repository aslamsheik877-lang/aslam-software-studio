import { Redis } from "ioredis";

/**
 * Create one Valkey connection per long-lived process and reuse it.
 * The URL is supplied by the caller so secrets are never loaded implicitly.
 */
export function createValkeyClient(connectionString: string): Redis {
  if (connectionString.trim().length === 0) {
    throw new Error("A REDIS_URL is required to create the Valkey client.");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL.");
  }

  if (parsedUrl.protocol !== "redis:" && parsedUrl.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use the redis:// or rediss:// protocol.");
  }

  return new Redis(connectionString, {
    lazyConnect: true,
    connectTimeout: 5_000,
    enableReadyCheck: true,
    maxRetriesPerRequest: 3,
    retryStrategy: (attempt: number) => Math.min(attempt * 250, 5_000)
  });
}

/** Connect (if needed) and verify the server responds to PING. */
export async function verifyValkeyConnection(client: Redis): Promise<void> {
  if (client.status === "wait") {
    await client.connect();
  }

  const response = await client.ping();
  if (response !== "PONG") {
    throw new Error("Valkey health check failed: unexpected PING response.");
  }
}
