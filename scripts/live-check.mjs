// Live check of the REST requests against the real Supabase project from config.json.
// Creates one temporary task and removes it again.   Usage: npm run test:live
import { readFile } from "node:fs/promises";
import { createRestClient } from "../js/rest.js";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const db = createRestClient(config);
const ok = text => console.log(`  ok  ${text}`);
let tempId = null;

try {
  const categories = await db.getCategories();
  ok(`GET /categories?select=*  -> ${categories.map(c => `${c.id}:${c.name}`).join(", ")}`);
  const [first, second] = categories;

  const all = await db.getTasks();
  if (all.some(t => !t.categories?.name)) throw new Error("a task came back without its category name");
  ok(`GET /tasks?select=*,categories(name)  -> ${all.length} tasks`);

  const temp = await db.addTask({ title: `live check ${Date.now()}`, description: "temporary", categoryId: first.id });
  tempId = temp.id;
  ok(`POST /tasks  -> id ${temp.id} (${temp.categories.name})`);

  if (!(await db.getTasks({ category: first.id })).some(t => t.id === tempId)) throw new Error("category filter failed");
  ok(`GET /tasks?category_id=eq.${first.id}`);
  if (!(await db.getTasks({ status: "incomplete" })).some(t => t.id === tempId)) throw new Error("status filter failed");
  ok("GET /tasks?completed=eq.false");

  const moved = await db.updateTask(tempId, { category_id: second.id, completed: true });
  if (moved.categories.name !== second.name || !moved.completed) throw new Error("PATCH did not change the task");
  ok(`PATCH /tasks?id=eq.${tempId}  -> category ${second.name}, completed`);

  await db.deleteTask(tempId);
  tempId = null;
  ok("DELETE /tasks?id=eq.X");
  console.log("All live checks passed.");
} finally {
  if (tempId) await db.deleteTask(tempId).catch(() => console.error("Please delete the temporary task manually."));
}
