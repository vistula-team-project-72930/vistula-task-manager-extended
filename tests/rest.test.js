// Unit tests for js/rest.js (run with: npm test)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkConfig, createRestClient, describeTaskRequest, taskFilterParams } from "../js/rest.js";

const config = { supabaseUrl: "https://demo.supabase.co", supabasePublishableKey: "sb_publishable_abc" };

// fake fetch that records requests and answers with the given rows
function fakeFetch(rows = [], status = 200) {
  const log = [];
  const fn = async (url, options) => {
    log.push({ url: new URL(url), ...options });
    return new Response(JSON.stringify(rows), { status });
  };
  return { fn, log };
}

describe("config.json validation", () => {
  it("accepts a project URL and a publishable key", () => {
    assert.deepEqual(checkConfig({ ...config, supabaseUrl: "https://demo.supabase.co/" }), config);
  });
  it("rejects secret keys and wrong URLs", () => {
    assert.throws(() => checkConfig({ ...config, supabasePublishableKey: "sb_secret_x" }), /publishable/);
    assert.throws(() => checkConfig({ ...config, supabaseUrl: "http://demo.supabase.co" }), /supabaseUrl/);
    assert.throws(() => checkConfig({}), /supabaseUrl/);
  });
});

describe("filters", () => {
  it("builds REST parameters", () => {
    assert.deepEqual(taskFilterParams(), {});
    assert.deepEqual(taskFilterParams({ category: "1" }), { category_id: "eq.1" });
    assert.deepEqual(taskFilterParams({ status: "incomplete" }), { completed: "eq.false" });
    assert.deepEqual(taskFilterParams({ category: 2, status: "completed" }), { category_id: "eq.2", completed: "eq.true" });
    assert.throws(() => taskFilterParams({ category: "1;drop" }), /number/);
  });
  it("describes the request shown on the page", () => {
    assert.equal(describeTaskRequest({ category: "1", status: "incomplete" }), "GET /tasks?select=*,categories(name)&category_id=eq.1&completed=eq.false");
  });
});

describe("REST requests", () => {
  it("GET /categories?select=*", async () => {
    const { fn, log } = fakeFetch([{ id: 1, name: "University" }]);
    const rows = await createRestClient(config, fn).getCategories();
    assert.equal(rows[0].name, "University");
    assert.equal(log[0].method, "GET");
    assert.equal(log[0].url.pathname, "/rest/v1/categories");
    assert.equal(log[0].url.searchParams.get("select"), "*");
    assert.equal(log[0].headers.apikey, config.supabasePublishableKey);
  });

  it("POST /categories", async () => {
    const { fn, log } = fakeFetch([{ id: 4, name: "Hobby" }]);
    await createRestClient(config, fn).addCategory("  Hobby ");
    assert.equal(log[0].method, "POST");
    assert.deepEqual(JSON.parse(log[0].body), { name: "Hobby" });
    assert.equal(log[0].headers.Prefer, "return=representation");
  });

  it("GET /tasks?select=*,categories(name) with optional filters", async () => {
    const { fn, log } = fakeFetch([]);
    const client = createRestClient(config, fn);
    await client.getTasks();
    await client.getTasks({ category: "1" });
    await client.getTasks({ status: "incomplete" });
    assert.equal(log[0].url.searchParams.get("select"), "*,categories(name)");
    assert.equal(log[1].url.searchParams.get("category_id"), "eq.1");
    assert.equal(log[2].url.searchParams.get("completed"), "eq.false");
  });

  it("POST /tasks, PATCH /tasks?id=eq.1 (category change) and DELETE", async () => {
    const { fn, log } = fakeFetch([{ id: 1, title: "A", completed: false, category_id: 2, categories: { name: "Work" } }]);
    const client = createRestClient(config, fn);
    await client.addTask({ title: " A ", description: "", categoryId: "2" });
    await client.updateTask(1, { category_id: 3 });
    await client.deleteTask(1);
    assert.deepEqual(log.map(r => r.method), ["POST", "PATCH", "DELETE"]);
    assert.deepEqual(JSON.parse(log[0].body), { title: "A", description: null, completed: false, category_id: 2 });
    assert.equal(log[1].url.searchParams.get("id"), "eq.1");
    assert.deepEqual(JSON.parse(log[1].body), { category_id: 3 });
    assert.equal(log[2].url.searchParams.get("id"), "eq.1");
    await assert.rejects(client.deleteTask("1 or 1=1"), /Invalid id/);
  });

  it("turns database errors into readable messages", async () => {
    const answer = body => async () => new Response(JSON.stringify(body), { status: 409 });
    await assert.rejects(createRestClient(config, answer({ code: "23505" })).addCategory("Work"), /already exists/);
    await assert.rejects(createRestClient(config, answer({ code: "23503" })).updateTask(1, { category_id: 99 }), /category does not exist/);
    await assert.rejects(createRestClient(config, async () => new Response("{}", { status: 403 })).getTasks(), /denied/);
    await assert.rejects(createRestClient(config, fakeFetch([]).fn).updateTask(5, { completed: true }), /not found/);
    await assert.rejects(createRestClient(config, async () => { throw new TypeError("offline"); }).getTasks(), /No connection/);
  });
});
