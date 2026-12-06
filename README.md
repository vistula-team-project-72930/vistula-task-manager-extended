# TaskFlow

TaskFlow is my solution of the optional assignment **Advanced Task Manager & Team Collaboration** (Team Project – IT, Vistula University).
It is a static web app (HTML + CSS + JavaScript on GitHub Pages) that stores everything in a Supabase PostgreSQL database and talks to it only through the Supabase REST API.

| | |
| --- | --- |
| Student ID | **72930** |
| Live application | https://vistula-team-project-72930.github.io/vistula-task-manager-extended/ |
| Statistics | https://vistula-team-project-72930.github.io/vistula-task-manager-extended/statistics.html |
| info.json | https://vistula-team-project-72930.github.io/vistula-task-manager-extended/info.json |
| Partner | student 73701 – [vistula-team-project-73701](https://github.com/vistula-team-project-73701) |

## What the app can do

**Tasks:** list, add (button *+ New task*), edit, delete, and tick the checkbox to switch between completed and incomplete.

**Categories:**
- The *Categories* card lists all categories with their ids.
- A new category can be added with the small form under the list.
- Every task gets a category in the task dialog, and the category can be changed later with *Edit*.
- The category name is shown as a coloured tag on every task.

**Filters:**
- Click a category chip to filter by category.
- Use the *Status* drop-down (All / Incomplete / Completed) to filter by completion status.
- Both filters work together. For example, *University* + *Incomplete* shows only unfinished university tasks.
- The exact REST request is printed above the list ("Request sent").

**Statistics:** `statistics.html` was added by my partner through a Pull Request.

## Repository layout

```
index.html          main page
css/app.css         styles
js/rest.js          Supabase REST client (all HTTP requests are built here)
js/main.js          user interface: rendering, dialog, filters, events
statistics.html     statistics page (Pull Request from student 73701)
config.json         public Supabase configuration (URL + publishable key)
info.json           studentId, applicationName, version
database.sql        tables, foreign key, RLS policies, sample data
tests/              unit tests (node:test) and browser tests (Playwright)
scripts/live-check.mjs   checks every REST request against the real database
```

## Database

The data lives in its own Supabase project (`vistula-task-manager-extended-72930`). It is separate from the database used in Practical Assignment 1. The complete schema is in [database.sql](database.sql).

**categories**

| column | type | notes |
| --- | --- | --- |
| id | BIGINT | primary key, identity (generated automatically) |
| name | TEXT | required, must be unique |

**tasks**

| column | type | notes |
| --- | --- | --- |
| id | BIGINT | primary key, identity |
| title | TEXT | required |
| description | TEXT | optional |
| completed | BOOLEAN | default `FALSE` |
| category_id | BIGINT | required, **foreign key** referencing `categories.id` |

### How tasks and categories are related

`categories` and `tasks` are in a **one-to-many** relationship:

```
 categories                 tasks
 ┌────────────┐            ┌──────────────────┐
 │ id   (PK)  │ 1 ─────── ∞│ category_id (FK) │
 │ name       │            │ id (PK), title,  │
 └────────────┘            │ description,     │
                           │ completed        │
                           └──────────────────┘
```

- The primary key `categories.id` identifies one category.
- The foreign key `tasks.category_id` stores the id of the category a task belongs to.
- One category row can be referenced by many task rows, but each task row has exactly one `category_id`. It is `NOT NULL`, so a task cannot exist without a category.
- PostgreSQL checks the foreign key. Saving a task with a `category_id` that does not exist fails (error 23503).
- `ON DELETE RESTRICT` blocks deleting a category that still has tasks.

Because of this foreign key, Supabase lets us ask for the related row in the same request. `select=*,categories(name)` works like this SQL:

```sql
SELECT tasks.*, categories.name
FROM tasks
JOIN categories ON categories.id = tasks.category_id;
```

### Security (RLS)

Row Level Security is switched on for both tables. The website uses only the **publishable** key (role `anon`). The policies allow it to read and add categories, and to read, add, edit and delete tasks. There is no policy for changing or deleting categories, so the public site cannot do that. No secret key, service role key or database password is stored in this repository.

## REST API examples

All requests go to `https://dbjgfbvzpkoufiijsqom.supabase.co/rest/v1` and need the header `apikey: <publishable key from config.json>`.

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/categories?select=*` | Retrieve all categories |
| POST | `/categories` | Create a category |
| GET | `/tasks?select=*,categories(name)` | Retrieve tasks together with category names |
| GET | `/tasks?category_id=eq.1` | Retrieve tasks from a selected category |
| GET | `/tasks?completed=eq.false` | Retrieve incomplete tasks |
| PATCH | `/tasks?id=eq.7` | Update a task, including its category |

Try them from a terminal:

```bash
API=https://dbjgfbvzpkoufiijsqom.supabase.co/rest/v1
KEY=sb_publishable_3TokZh0L13P1flwnb043qg_M6xmgoqP

curl "$API/categories?select=*" -H "apikey: $KEY"

curl -X POST "$API/categories" -H "apikey: $KEY" -H "Content-Type: application/json" \
     -H "Prefer: return=representation" -d '{"name":"Hobby"}'

curl "$API/tasks?select=*,categories(name)" -H "apikey: $KEY"

curl "$API/tasks?category_id=eq.1" -H "apikey: $KEY"

curl "$API/tasks?completed=eq.false" -H "apikey: $KEY"

# move task 7 to category 2 and mark it as completed
curl -X PATCH "$API/tasks?id=eq.7" -H "apikey: $KEY" -H "Content-Type: application/json" \
     -H "Prefer: return=representation" -d '{"category_id":2,"completed":true}'
```

Filters can be combined with `&`:
`GET /tasks?select=*,categories(name)&category_id=eq.1&completed=eq.false`.

In JavaScript (see `js/rest.js`) a request looks like this:

```js
const response = await fetch(`${supabaseUrl}/rest/v1/tasks?select=*,categories(name)&category_id=eq.1`, {
  headers: { apikey: supabasePublishableKey }
});
const tasks = await response.json(); // [{ id, title, ..., category_id, categories: { name } }]
```

## Running it yourself

1. Create a Supabase project and run `database.sql` in the SQL Editor.
2. Put the project URL and the publishable key into `config.json`.
3. Start a local server with `python main.py` and open http://127.0.0.1:8000. Opening the file directly does not work, because ES modules and `config.json` must be loaded over HTTP.
4. Deployment: GitHub → Settings → Pages → *Deploy from a branch* → `main` / root.

Tests:

```bash
npm ci
npm test                 # js/rest.js unit tests
npx playwright install chromium
npm run test:e2e         # browser tests with a fake backend
npm run test:live        # real requests against Supabase
```

## Pull Requests (team collaboration)

My partner (73701) and I each added a statistics page to the other's repository through a Pull Request. The repository owner reviewed and merged it.

- **Statistics page added to my repository by my partner:** [Add statistics page - 73701](https://github.com/vistula-team-project-72930/vistula-task-manager-extended/pull/1)
- **Statistics page I added to my partner's repository:** [Add statistics page - 72930](https://github.com/vistula-team-project-73701/vistula-task-manager-extended/pull/1)
