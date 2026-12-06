// Browser tests for index.html with a fake Supabase backend (run with: npm run test:e2e)
import { test, expect } from "@playwright/test";

const PREFIX = "/vistula-task-manager-extended/";

async function fakeSupabase(page, seed = {}) {
  const db = {
    categories: seed.categories ?? [{ id: 1, name: "University" }, { id: 2, name: "Work" }, { id: 3, name: "Personal" }],
    tasks: seed.tasks ?? []
  };
  const requests = [];
  let nextId = { categories: db.categories.length + 1, tasks: db.tasks.length + 1 };

  await page.route(`http://127.0.0.1:4173${PREFIX}**`, async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(PREFIX.length - 1);
    if (path === "/config.json") return route.fulfill({ json: { supabaseUrl: "https://fake.supabase.co", supabasePublishableKey: "sb_publishable_fake" } });
    return route.fulfill({ response: await route.fetch({ url: url.origin + path }) });
  });

  await page.route("https://fake.supabase.co/rest/v1/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const table = url.pathname.split("/").pop();
    const q = name => url.searchParams.get(name)?.replace("eq.", "");
    requests.push({ method: req.method(), table, query: url.search });
    const join = t => ({ ...t, categories: { name: db.categories.find(c => c.id === t.category_id)?.name } });
    let rows = [];
    if (req.method() === "GET") {
      rows = db[table]
        .filter(r => !q("id") || r.id === Number(q("id")))
        .filter(r => !q("category_id") || r.category_id === Number(q("category_id")))
        .filter(r => !q("completed") || String(r.completed) === q("completed"));
    } else if (req.method() === "POST") {
      rows = [{ id: nextId[table]++, ...req.postDataJSON() }];
      db[table].push(rows[0]);
    } else if (req.method() === "PATCH") {
      const row = db[table].find(r => r.id === Number(q("id")));
      Object.assign(row, req.postDataJSON());
      rows = [row];
    } else if (req.method() === "DELETE") {
      rows = db[table].filter(r => r.id === Number(q("id")));
      db[table] = db[table].filter(r => r.id !== Number(q("id")));
    }
    if (table === "tasks") rows = rows.map(join);
    return route.fulfill({ status: req.method() === "POST" ? 201 : 200, headers: { "access-control-allow-origin": "*" }, json: rows });
  });
  return { db, requests };
}

async function open(page) {
  await page.goto("./");
  await expect(page.locator("#notice")).toContainText("Loaded");
}

test("full task lifecycle with categories", async ({ page }) => {
  const { db, requests } = await fakeSupabase(page);
  page.on("dialog", d => d.accept());
  await open(page);

  await page.click("#new-task-btn");
  await page.fill("#f-title", "Write report");
  await page.selectOption("#f-category", { label: "Work" });
  await page.fill("#f-description", "Monthly summary");
  await page.click("#save-btn");
  const task = page.locator(".task").first();
  await expect(task.locator(".task-title")).toHaveText("Write report");
  await expect(task.locator(".tag")).toHaveText("Work");

  // change the category of an existing task
  await task.getByRole("button", { name: "Edit" }).click();
  await expect(page.locator("#f-category")).toHaveValue("2");
  await page.selectOption("#f-category", { label: "University" });
  await page.click("#save-btn");
  await expect(task.locator(".tag")).toHaveText("University");
  expect(db.tasks[0].category_id).toBe(1);
  expect(requests.some(r => r.method === "PATCH" && r.query.includes("id=eq.1"))).toBeTruthy();

  await task.locator(".task-check").check();
  await expect(task).toHaveClass(/done/);
  await page.reload();
  await expect(page.locator(".task").first()).toHaveClass(/done/);
  await page.locator(".task-check").first().uncheck();
  await expect(page.locator(".task").first()).not.toHaveClass(/done/);

  await page.locator(".task").first().getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".task")).toHaveCount(0);
  expect(db.tasks).toHaveLength(0);
});

test("categories are listed, created and used as a filter together with status", async ({ page }) => {
  const { requests } = await fakeSupabase(page, {
    tasks: [
      { id: 1, title: "Exam", description: null, completed: false, category_id: 1 },
      { id: 2, title: "Essay", description: null, completed: true, category_id: 1 },
      { id: 3, title: "Meeting", description: null, completed: false, category_id: 2 }
    ]
  });
  await open(page);
  await expect(page.locator(".chip")).toHaveText(["All categories", "University #1", "Work #2", "Personal #3"]);

  await page.fill("#new-category", "Hobby");
  await page.click("#category-form button");
  await expect(page.locator(".chip")).toHaveCount(5);
  await expect(page.locator("#notice")).toContainText("Hobby");

  await page.click('.chip[data-category="1"]');
  await expect(page.locator(".task")).toHaveCount(2);
  await page.selectOption("#status-filter", "incomplete");
  await expect(page.locator(".task-title")).toHaveText(["Exam"]);
  await expect(page.locator("#last-request")).toHaveText("GET /tasks?select=*,categories(name)&category_id=eq.1&completed=eq.false");
  expect(requests.at(-1).query).toContain("category_id=eq.1");
  expect(requests.at(-1).query).toContain("completed=eq.false");

  await page.click('.chip[data-category=""]');
  await page.selectOption("#status-filter", "all");
  await expect(page.locator(".task")).toHaveCount(3);
});

test("form validation and safe rendering", async ({ page }) => {
  const { requests } = await fakeSupabase(page, { tasks: [{ id: 1, title: "<b>bold?</b>", description: null, completed: false, category_id: 3 }] });
  await open(page);
  await expect(page.locator(".task-title")).toHaveText("<b>bold?</b>");
  await page.click("#new-task-btn");
  await page.click("#save-btn");
  await expect(page.locator("#form-error")).toHaveText("Please enter a title.");
  await page.fill("#f-title", "No category");
  await page.click("#save-btn");
  await expect(page.locator("#form-error")).toHaveText("Please choose a category.");
  expect(requests.filter(r => r.method === "POST")).toHaveLength(0);
  await page.click("#cancel-btn");
  await expect(page.locator("#task-dialog")).not.toBeVisible();
});

test("info.json has the required fields", async ({ page }) => {
  await fakeSupabase(page);
  const response = await page.goto("info.json");
  const info = JSON.parse(await response.text());
  expect(Object.keys(info).sort()).toEqual(["applicationName", "studentId", "version"]);
});
