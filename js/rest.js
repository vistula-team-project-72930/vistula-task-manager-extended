/*
 * rest.js - small client for the Supabase REST API (PostgREST).
 *
 * Every function here builds one HTTP request:
 *   <METHOD> https://<project>.supabase.co/rest/v1/<table>?<filters>
 * with the header  apikey: <publishable key>.
 * Access rules are enforced in the database by Row Level Security.
 */

const REQUEST_TIMEOUT_MS = 15000;

// Columns requested for tasks: every task column + the "name" of the related category.
// PostgREST can embed "categories" because tasks.category_id is a foreign key to categories.id.
export const TASK_COLUMNS = "*,categories(name)";

// ---------------------------------------------------------------------------
// Configuration (config.json)
// ---------------------------------------------------------------------------
export function checkConfig(raw) {
  const url = typeof raw?.supabaseUrl === "string" ? raw.supabaseUrl.trim().replace(/\/+$/, "") : "";
  const key = typeof raw?.supabasePublishableKey === "string" ? raw.supabasePublishableKey.trim() : "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
    throw new Error("config.json: supabaseUrl must look like https://<project-ref>.supabase.co");
  }
  if (!key.startsWith("sb_publishable_")) {
    throw new Error("config.json: use the public sb_publishable_ key (never a secret or service_role key).");
  }
  return { supabaseUrl: url, supabasePublishableKey: key };
}

export async function readConfig(path = "config.json", fetchImpl = fetch) {
  const response = await fetchImpl(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`config.json could not be loaded (HTTP ${response.status}).`);
  return checkConfig(await response.json());
}

// ---------------------------------------------------------------------------
// Filters -> query string parameters
// ---------------------------------------------------------------------------
// category: "" (all) or a category id;  status: "all" | "incomplete" | "completed"
export function taskFilterParams({ category = "", status = "all" } = {}) {
  const params = {};
  if (category !== "" && category !== null && category !== undefined) {
    if (!/^\d+$/.test(String(category))) throw new Error("Category id must be a number.");
    params.category_id = `eq.${category}`;
  }
  if (status === "incomplete") params.completed = "eq.false";
  if (status === "completed") params.completed = "eq.true";
  return params;
}

// Human-readable version of the GET request, shown in the user interface.
export function describeTaskRequest(filter) {
  const query = [`select=${TASK_COLUMNS}`];
  for (const [name, value] of Object.entries(taskFilterParams(filter))) query.push(`${name}=${value}`);
  return `GET /tasks?${query.join("&")}`;
}

// ---------------------------------------------------------------------------
// REST client
// ---------------------------------------------------------------------------
export function createRestClient(config, fetchImpl = fetch) {
  const { supabaseUrl, supabasePublishableKey } = checkConfig(config);
  const baseUrl = `${supabaseUrl}/rest/v1`;

  async function send(method, table, params = {}, body) {
    const url = new URL(`${baseUrl}/${table}`);
    Object.entries(params).forEach(([name, value]) => url.searchParams.set(name, value));

    const headers = { apikey: supabasePublishableKey, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET") headers.Prefer = "return=representation"; // return the changed rows

    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (error) {
      throw new Error(error?.name === "TimeoutError"
        ? "Supabase did not answer in time. Please try again."
        : "No connection to Supabase. Check your internet connection.");
    }

    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : []; } catch { /* not JSON */ }

    if (!response.ok) {
      throw new Error(explainError(response.status, data, table));
    }
    if (!Array.isArray(data)) throw new Error(`Unexpected answer from /${table}.`);
    return data;
  }

  const onlyRow = (rows, what) => {
    if (rows.length !== 1) throw new Error(`${what} was not found (it may have been deleted). Reload the page.`);
    return rows[0];
  };
  const idParam = id => {
    if (!/^\d+$/.test(String(id))) throw new Error("Invalid id.");
    return { id: `eq.${id}` };
  };

  return {
    // GET /categories?select=*
    getCategories: () => send("GET", "categories", { select: "*", order: "id.asc" }),

    // POST /categories   {"name": "..."}
    addCategory: async name => onlyRow(await send("POST", "categories", {}, { name: name.trim() }), "The category"),

    // GET /tasks?select=*,categories(name)[&category_id=eq.X][&completed=eq.false]
    getTasks: filter => send("GET", "tasks", { select: TASK_COLUMNS, ...taskFilterParams(filter), order: "id.asc" }),

    // POST /tasks   {"title", "description", "completed", "category_id"}
    addTask: async ({ title, description, categoryId }) => onlyRow(await send("POST", "tasks", { select: TASK_COLUMNS }, {
      title: title.trim(),
      description: description?.trim() || null,
      completed: false,
      category_id: Number(categoryId)
    }), "The new task"),

    // PATCH /tasks?id=eq.X   (title, description, completed and/or category_id)
    updateTask: async (id, changes) => onlyRow(await send("PATCH", "tasks", { ...idParam(id), select: TASK_COLUMNS }, changes), "The task"),

    // DELETE /tasks?id=eq.X
    deleteTask: async id => onlyRow(await send("DELETE", "tasks", idParam(id)), "The task")
  };
}

function explainError(status, data, table) {
  const code = data?.code;
  if (code === "23505") return "A category with this name already exists.";
  if (code === "23503") return "The chosen category does not exist any more. Reload the page.";
  if (code === "23502" || code === "23514") return "Please fill in all required fields.";
  if (status === 401 || status === 403 || code === "42501") return `Access to /${table} was denied. Check the RLS policies and the publishable key.`;
  if (status === 404) return `The table "${table}" was not found. Run database.sql in Supabase.`;
  return `Supabase error ${status}${data?.message ? `: ${data.message}` : ""}`;
}
