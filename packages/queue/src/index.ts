import {
  Job,
  Queue,
  QueueEvents,
  Worker,
  type Processor,
  type QueueOptions,
  type WorkerOptions
} from "bullmq";

export const STUDIO_TASK_QUEUE_NAME = "aslam-studio-tasks";

export interface StudioTaskData {
  taskId: string;
  taskType: string;
  payload: Record<string, unknown>;
  requestedAt: string;
}

export interface StudioTaskQueueOptions {
  queueName?: string;
  attempts?: number;
  backoffDelayMs?: number;
  removeOnCompleteCount?: number;
  removeOnFailCount?: number;
}

export interface StudioTaskWorkerOptions {
  queueName?: string;
  concurrency?: number;
}

type StudioRedisConnectionOptions = NonNullable<QueueOptions["connection"]>;

function createRedisConnection(connectionString: string): StudioRedisConnectionOptions {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL.");
  }

  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use the redis:// or rediss:// protocol.");
  }

  const databasePath = url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname;
  const database = databasePath.length > 0 ? Number(databasePath) : 0;
  if (!Number.isInteger(database) || database < 0) {
    throw new Error("REDIS_URL database path must be a non-negative integer.");
  }

  const port = url.port.length > 0 ? Number(url.port) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("REDIS_URL must contain a valid port.");
  }

  return {
    host: url.hostname,
    port,
    ...(url.username.length > 0 ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password.length > 0 ? { password: decodeURIComponent(url.password) } : {}),
    db: database,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: true
  };
}

function validateQueueName(queueName: string): void {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(queueName)) {
    throw new Error("Queue name must contain only letters, numbers, underscores, or hyphens.");
  }
}

export function createStudioTaskQueue(
  connectionString: string,
  options: StudioTaskQueueOptions = {}
): Queue<StudioTaskData> {
  const queueName = options.queueName ?? STUDIO_TASK_QUEUE_NAME;
  validateQueueName(queueName);

  const queueOptions: QueueOptions = {
    connection: createRedisConnection(connectionString),
    defaultJobOptions: {
      attempts: options.attempts ?? 3,
      backoff: { type: "exponential", delay: options.backoffDelayMs ?? 1_000 },
      removeOnComplete: options.removeOnCompleteCount ?? 500,
      removeOnFail: options.removeOnFailCount ?? 1_000
    }
  };

  return new Queue<StudioTaskData>(queueName, queueOptions);
}

export function createStudioTaskWorker<TResult = unknown>(
  connectionString: string,
  processor: Processor<StudioTaskData, TResult>,
  options: StudioTaskWorkerOptions = {}
): Worker<StudioTaskData, TResult> {
  const queueName = options.queueName ?? STUDIO_TASK_QUEUE_NAME;
  validateQueueName(queueName);

  const workerOptions: WorkerOptions = {
    connection: createRedisConnection(connectionString),
    concurrency: options.concurrency ?? 2
  };

  return new Worker<StudioTaskData, TResult>(queueName, processor, workerOptions);
}

export function createStudioTaskQueueEvents(
  connectionString: string,
  queueName = STUDIO_TASK_QUEUE_NAME
): QueueEvents {
  validateQueueName(queueName);
  return new QueueEvents(queueName, {
    connection: createRedisConnection(connectionString)
  });
}

export async function enqueueStudioTask(
  queue: Queue<StudioTaskData>,
  data: StudioTaskData
): Promise<Job<StudioTaskData>> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(data.taskId)) {
    throw new Error("taskId must contain only letters, numbers, underscores, or hyphens.");
  }
  if (data.taskType.trim().length === 0) {
    throw new Error("taskType is required.");
  }
  if (Number.isNaN(Date.parse(data.requestedAt))) {
    throw new Error("requestedAt must be a valid date/time string.");
  }

  return queue.add(data.taskType, data, { jobId: `task-${data.taskId}` });
}
