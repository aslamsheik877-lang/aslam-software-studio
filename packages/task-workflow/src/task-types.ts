/**
 * Task-type registry (Step 3).
 *
 * The worker looks up every incoming task type here. foundation.echo is the
 * first and only entry for now; its behaviour is unchanged. An unknown type
 * never throws through the processor: it is failed with UNSUPPORTED_TASK_TYPE
 * and returned as a normal result, so the BullMQ worker stays alive and the
 * job is not retried pointlessly.
 */

export interface StudioTaskHandlerContext {
  taskId: string;
  title: string;
  attemptId: string;
  workflowRunId: string;
  taskType: string;
  payload: Record<string, unknown>;
}

export type StudioTaskHandler = (
  context: StudioTaskHandlerContext
) => Promise<Record<string, unknown>>;

export interface StudioTaskTypeDefinition {
  taskType: string;
  handler: StudioTaskHandler;
}

export class UnsupportedTaskTypeError extends Error {
  readonly code = "UNSUPPORTED_TASK_TYPE" as const;

  constructor(taskType: string) {
    super(`Unsupported task type: ${taskType}`);
    this.name = "UnsupportedTaskTypeError";
  }
}

/** Echo task: returns the payload unchanged. Behaviour identical to the old hard-coded branch. */
export const foundationEchoHandler: StudioTaskHandler = async (context) => ({
  accepted: true,
  taskId: context.taskId,
  title: context.title,
  echo: context.payload,
  executedBy: "foundation-worker"
});

export function createTaskTypeRegistry(
  definitions: readonly StudioTaskTypeDefinition[]
): ReadonlyMap<string, StudioTaskHandler> {
  const registry = new Map<string, StudioTaskHandler>();
  for (const definition of definitions) {
    if (!definition.taskType || definition.taskType.trim().length === 0) {
      throw new Error("Task type definition requires a non-empty taskType.");
    }
    if (registry.has(definition.taskType)) {
      throw new Error(`Duplicate task type registration: ${definition.taskType}`);
    }
    registry.set(definition.taskType, definition.handler);
  }
  return registry;
}

/** Default registry used by the worker at startup. foundation.echo is the first entry. */
export const defaultTaskTypeRegistry: ReadonlyMap<string, StudioTaskHandler> =
  createTaskTypeRegistry([
    { taskType: "foundation.echo", handler: foundationEchoHandler }
  ]);

export function getTaskHandler(
  registry: ReadonlyMap<string, StudioTaskHandler>,
  taskType: string
): StudioTaskHandler {
  const handler = registry.get(taskType);
  if (!handler) throw new UnsupportedTaskTypeError(taskType);
  return handler;
}
