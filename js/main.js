// main.js - user interface of TaskFlow.
// Data always comes from Supabase through js/rest.js; nothing is stored only in the browser.
import { readConfig, createRestClient, describeTaskRequest } from "./rest.js";

const el = {
  notice: document.querySelector("#notice"),
  chips: document.querySelector("#category-chips"),
  categoryForm: document.querySelector("#category-form"),
  newCategory: document.querySelector("#new-category"),
  statusFilter: document.querySelector("#status-filter"),
  reload: document.querySelector("#reload-btn"),
  newTask: document.querySelector("#new-task-btn"),
  tasks: document.querySelector("#tasks"),
  empty: document.querySelector("#empty"),
  counter: document.querySelector("#task-counter"),
  lastRequest: document.querySelector("#last-request"),
  dialog: document.querySelector("#task-dialog"),
  form: document.querySelector("#task-form"),
  dialogTitle: document.querySelector("#dialog-title"),
  title: document.querySelector("#f-title"),
  category: document.querySelector("#f-category"),
  description: document.querySelector("#f-description"),
  formError: document.querySelector("#form-error"),
  cancel: document.querySelector("#cancel-btn"),
  save: document.querySelector("#save-btn")
};

let db = null;               // REST client, created from config.json
let categories = [];         // rows of the categories table
let tasks = [];              // rows of the tasks table for the current filter
const filter = { category: "", status: "all" };
let editedTaskId = null;     // null = creating a new task

// ---------------------------------------------------------------- helpers
function notify(text, type = "ok") {
  el.notice.textContent = text;
  el.notice.className = `notice notice-${type}`;
}

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "dataset") Object.assign(node.dataset, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
}

function setEnabled(enabled) {
  for (const control of [el.newCategory, el.categoryForm.querySelector("button"), el.statusFilter, el.newTask]) {
    control.disabled = !enabled;
  }
}

async function guarded(action, busyText) {
  if (busyText) notify(busyText, "info");
  try {
    await action();
    return true;
  } catch (error) {
    notify(error.message, "error");
    return false;
  }
}

// ---------------------------------------------------------------- loading
async function loadCategories() {
  categories = await db.getCategories();
  renderCategories();
}

async function loadTasks() {
  el.lastRequest.textContent = describeTaskRequest(filter);
  tasks = await db.getTasks(filter);
  renderTasks();
}

// ---------------------------------------------------------------- rendering
function renderCategories() {
  const chip = (value, label, extra) => h("button", {
    type: "button",
    className: "chip",
    dataset: { category: value },
    "aria-pressed": String(filter.category === value)
  }, label, extra);

  el.chips.replaceChildren(
    chip("", "All categories"),
    ...categories.map(c => chip(String(c.id), c.name, h("small", {}, ` #${c.id}`)))
  );

  // options of the category <select> in the task dialog
  el.category.replaceChildren(
    h("option", { value: "" }, categories.length ? "– choose a category –" : "– add a category first –"),
    ...categories.map(c => h("option", { value: String(c.id) }, c.name))
  );
}

function renderTasks() {
  el.counter.textContent = tasks.length;
  el.tasks.replaceChildren(...tasks.map(task => {
    const categoryName = task.categories?.name ?? "—";
    return h("li", { className: `task${task.completed ? " done" : ""}`, dataset: { id: String(task.id) } },
      h("input", {
        type: "checkbox",
        className: "task-check",
        checked: task.completed,
        dataset: { action: "toggle" },
        "aria-label": task.completed ? `Mark "${task.title}" as incomplete` : `Mark "${task.title}" as completed`
      }),
      h("div", { className: "task-body" },
        h("p", { className: "task-title" }, task.title),
        task.description ? h("p", { className: "task-desc" }, task.description) : null,
        h("p", { className: "task-meta" },
          h("span", { className: "tag", title: `category_id = ${task.category_id}` }, categoryName),
          h("span", { className: "state" }, task.completed ? "Completed" : "Incomplete"),
          h("span", { className: "muted" }, `#${task.id}`))
      ),
      h("div", { className: "task-actions" },
        h("button", { type: "button", className: "btn btn-ghost btn-sm", dataset: { action: "edit" } }, "Edit"),
        h("button", { type: "button", className: "btn btn-danger btn-sm", dataset: { action: "delete" } }, "Delete"))
    );
  }));

  const filtered = filter.category !== "" || filter.status !== "all";
  el.empty.hidden = tasks.length > 0;
  el.empty.textContent = filtered ? "No tasks match the selected filters." : "No tasks yet – click “+ New task”.";
}

// ---------------------------------------------------------------- task dialog
function openDialog(task = null) {
  editedTaskId = task ? task.id : null;
  el.dialogTitle.textContent = task ? `Edit task #${task.id}` : "New task";
  el.save.textContent = task ? "Save changes" : "Save task";
  el.title.value = task?.title ?? "";
  el.description.value = task?.description ?? "";
  el.category.value = task ? String(task.category_id) : filter.category;
  el.formError.hidden = true;
  el.dialog.showModal();
  el.title.focus();
}

function formError(text) {
  el.formError.textContent = text;
  el.formError.hidden = false;
}

el.form.addEventListener("submit", async event => {
  event.preventDefault();
  const title = el.title.value.trim();
  const categoryId = el.category.value;
  if (!title) return formError("Please enter a title.");
  if (!categoryId) return formError("Please choose a category.");

  el.save.disabled = true;
  const values = { title, description: el.description.value.trim() || null };
  const ok = await guarded(async () => {
    if (editedTaskId === null) {
      const created = await db.addTask({ ...values, categoryId });
      await loadTasks();
      notify(`Task “${created.title}” added to ${created.categories?.name}.`);
    } else {
      // PATCH /tasks?id=eq.X - also changes the category of the task
      const updated = await db.updateTask(editedTaskId, { ...values, category_id: Number(categoryId) });
      await loadTasks();
      notify(`Task #${updated.id} saved (category: ${updated.categories?.name}).`);
    }
  });
  el.save.disabled = false;
  if (ok) el.dialog.close();
  else formError(el.notice.textContent);
});

el.cancel.addEventListener("click", () => el.dialog.close());
el.newTask.addEventListener("click", () => openDialog());

// ---------------------------------------------------------------- task actions
el.tasks.addEventListener("click", async event => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const task = tasks.find(t => String(t.id) === target.closest(".task").dataset.id);
  if (!task) return;

  if (target.dataset.action === "edit") return openDialog(task);

  if (target.dataset.action === "toggle") {
    target.disabled = true;
    await guarded(async () => {
      const updated = await db.updateTask(task.id, { completed: !task.completed });
      await loadTasks();
      notify(updated.completed ? `“${updated.title}” marked as completed.` : `“${updated.title}” marked as incomplete.`);
    });
    target.disabled = false;
    renderTasks();
  }

  if (target.dataset.action === "delete") {
    if (!confirm(`Delete the task “${task.title}”?`)) return;
    await guarded(async () => {
      await db.deleteTask(task.id);
      await loadTasks();
      notify(`Task “${task.title}” deleted.`);
    });
  }
});

// ---------------------------------------------------------------- filters
el.chips.addEventListener("click", async event => {
  const chip = event.target.closest(".chip");
  if (!chip || !db) return;
  filter.category = chip.dataset.category;
  renderCategories();
  await guarded(loadTasks);
});

el.statusFilter.addEventListener("change", async () => {
  filter.status = el.statusFilter.value;
  await guarded(loadTasks);
});

// ---------------------------------------------------------------- categories
el.categoryForm.addEventListener("submit", async event => {
  event.preventDefault();
  const name = el.newCategory.value.trim();
  if (!name) return;
  if (categories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    return notify(`The category “${name}” already exists.`, "error");
  }
  await guarded(async () => {
    const created = await db.addCategory(name);
    el.newCategory.value = "";
    await loadCategories();
    notify(`Category “${created.name}” created with id ${created.id}.`);
  }, "Creating category…");
});

// ---------------------------------------------------------------- start
async function start() {
  setEnabled(false);
  const ok = await guarded(async () => {
    db ??= createRestClient(await readConfig());
    await loadCategories();
    await loadTasks();
  }, "Loading data from Supabase…");
  if (ok) {
    setEnabled(true);
    notify(`Loaded ${tasks.length} task(s) and ${categories.length} categories from Supabase.`);
  } else {
    db = null;
  }
}

el.reload.addEventListener("click", start);
start();
