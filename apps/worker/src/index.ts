import { createDatabaseClient } from "@aslam-studio/database";

const databaseUrl = process.env.DATABASE_URL ?? "";
const intervalMs = Number(process.env.WORKER_INTERVAL_MS ?? 2_000);

async function processOutbox(): Promise<void> {
  const client = createDatabaseClient(databaseUrl);
  await client.$connect();

  const events = await client.outboxEvent.findMany({
    where: { status: { in: ["PENDING", "FAILED"] }, availableAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: 10
  });

  for (const event of events) {
    if (event.eventType === "task.created" || event.aggregateType !== "Task") {
      await client.outboxEvent.update({ where: { id: event.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
      continue;
    }

    await client.outboxEvent.update({ where: { id: event.id }, data: { status: "PROCESSING", attempts: { increment: 1 } } });

    try {
      const task = await client.task.findUnique({ where: { id: event.aggregateId } });
      if (!task) throw new Error("Task no longer exists");
      if (task.status === "WAITING_APPROVAL") {
        await client.outboxEvent.update({ where: { id: event.id }, data: { status: "FAILED", lastError: "Waiting for approval" } });
        continue;
      }

      await client.task.update({ where: { id: task.id }, data: { status: "IN_PROGRESS" } });
      await client.taskStatusHistory.create({ data: { taskId: task.id, fromStatus: task.status, toStatus: "IN_PROGRESS", note: "Worker started bounded workflow" } });

      const attemptCount = await client.taskAttempt.count({ where: { taskId: task.id } });
      const attempt = await client.taskAttempt.create({
        data: { taskId: task.id, attemptNumber: attemptCount + 1, status: "RUNNING", workerId: "local-worker" }
      });

      await client.task.update({ where: { id: task.id }, data: { status: "SUCCEEDED" } });
      await client.taskStatusHistory.create({ data: { taskId: task.id, fromStatus: "IN_PROGRESS", toStatus: "SUCCEEDED", note: "Local bounded workflow completed" } });
      await client.taskAttempt.update({ where: { id: attempt.id }, data: { status: "SUCCEEDED", finishedAt: new Date() } });

      await client.workflowRun.create({
        data: { taskId: task.id, workflowKey: "local-bounded-task", status: "SUCCEEDED", input: { eventType: event.eventType }, output: { completed: true }, startedAt: new Date(), completedAt: new Date() }
      });
      await client.outboxEvent.update({ where: { id: event.id }, data: { status: "PUBLISHED", publishedAt: new Date(), lastError: null } });
      console.log(`[${new Date().toISOString()}] completed task ${task.id}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown worker error";
      await client.outboxEvent.update({ where: { id: event.id }, data: { status: "FAILED", lastError: message, availableAt: new Date(Date.now() + 30_000) } });
      console.error(`failed event ${event.id}: ${message}`);
    }
  }

  await client.$disconnect();
}

async function run(): Promise<void> {
  while (true) {
    try {
      await processOutbox();
    } catch (error) {
      console.error("worker cycle failed", error instanceof Error ? error.message : error);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

run();
