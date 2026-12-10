const apiStatus = document.querySelector("#api-status");
const databaseStatus = document.querySelector("#database-status");
const refresh = document.querySelector("#refresh");
const taskForm = document.querySelector("#task-form");
const taskList = document.querySelector("#task-list");
const approvalList = document.querySelector("#approval-list");
const apiBase = (window.ASLAM_API_URL ?? "http://127.0.0.1:3001").replace(/\/$/, "");

async function apiRequest(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

async function checkStatus() {
  apiStatus.textContent = "Checking";
  databaseStatus.textContent = "Checking";

  try {
    const apiResponse = await fetch(`${apiBase}/api/health`);
    apiStatus.textContent = apiResponse.ok ? "Operational" : "Unavailable";
  } catch {
    apiStatus.textContent = "Unavailable";
  }

  try {
    const databaseResponse = await fetch(`${apiBase}/api/health/database`);
    databaseStatus.textContent = databaseResponse.ok ? "Operational" : "Unavailable";
  } catch {
    databaseStatus.textContent = "Unavailable";
  }
}

async function loadTasks() {
  try {
    const { tasks } = await apiRequest("/api/tasks");
    if (!tasks.length) {
      taskList.innerHTML = '<p class="empty">No tasks yet. Create a synthetic task to start the workflow.</p>';
      return;
    }
    taskList.innerHTML = tasks.map((task) => `
      <article class="task-row">
        <strong>${escapeHtml(task.title)}</strong>
        <small>${escapeHtml(task.status)} · ${escapeHtml(task.priority)}</small>
        <div class="row-actions">
          ${task.status === "BACKLOG" ? `<button type="button" data-action="queue" data-task-id="${task.id}">Queue</button>` : ""}
          ${task.status !== "WAITING_APPROVAL" && task.status !== "SUCCEEDED" ? `<button type="button" data-action="approval" data-task-id="${task.id}">Request approval</button>` : ""}
        </div>
      </article>
    `).join("");
  } catch (error) {
    taskList.textContent = error instanceof Error ? error.message : "Could not load tasks";
  }
}

async function loadApprovals() {
  try {
    const { approvals } = await apiRequest("/api/approvals");
    if (!approvals.length) {
      approvalList.innerHTML = '<p class="empty">No approval requests.</p>';
      return;
    }
    approvalList.innerHTML = approvals.map((approval) => `
      <article class="approval-row">
        <strong>${escapeHtml(approval.task?.title ?? "Task")}</strong>
        <small>${escapeHtml(approval.status)} · ${escapeHtml(approval.reason)}</small>
        ${approval.status === "PENDING" ? `<div class="row-actions"><button type="button" data-action="approve" data-approval-id="${approval.id}">Approve</button></div>` : ""}
      </article>
    `).join("");
  } catch (error) {
    approvalList.textContent = error instanceof Error ? error.message : "Could not load approvals";
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

async function refreshData() {
  await Promise.all([checkStatus(), loadTasks(), loadApprovals()]);
}

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = taskForm.querySelector("button[type='submit']");
  submit.disabled = true;
  try {
    await apiRequest("/api/tasks", {
      method: "POST",
      body: JSON.stringify({ title: document.querySelector("#task-title").value, description: document.querySelector("#task-description").value })
    });
    taskForm.reset();
    await loadTasks();
  } catch (error) {
    alert(error instanceof Error ? error.message : "Could not create task");
  } finally {
    submit.disabled = false;
  }
});

taskList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  button.disabled = true;
  try {
    if (button.dataset.action === "queue") await apiRequest(`/api/tasks/${button.dataset.taskId}/queue`, { method: "POST", body: "{}" });
    if (button.dataset.action === "approval") await apiRequest(`/api/tasks/${button.dataset.taskId}/request-approval`, { method: "POST", body: JSON.stringify({ reason: "Review required for this synthetic task" }) });
    await refreshData();
  } catch (error) {
    alert(error instanceof Error ? error.message : "Task action failed");
  } finally {
    button.disabled = false;
  }
});

approvalList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action='approve']");
  if (!button) return;
  button.disabled = true;
  try {
    await apiRequest(`/api/approvals/${button.dataset.approvalId}/approve`, { method: "POST", body: JSON.stringify({ decisionNote: "Approved in local dashboard" }) });
    await refreshData();
  } catch (error) {
    alert(error instanceof Error ? error.message : "Approval failed");
  } finally {
    button.disabled = false;
  }
});

refresh.addEventListener("click", refreshData);
refreshData();
setInterval(refreshData, 5_000);
