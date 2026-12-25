# crow CLI

A command-line interface to the Crow desktop app, built for
scripts and AI agents. Every command takes the path of a `.crow` document —
the same files the app opens and saves — so it works whether or not the app is
running, and when the document **is** open, the app notices the file changed
and shows the CLI's edits immediately.

## Setup

No install needed — run it from the repository with Node (>= 22.18, which can read
the TypeScript it shares with the app):

```bash
node cli/crow.mjs help
```

Or link it as a global `crow` command:

```bash
npm link
```

Without the repository, use **Crow → Install 'crow' Command in PATH** in the
app, which comes with the CLI as a single file and needs no Node at all. `npm
run build:cli` makes that same file, at `out/cli/crow.mjs`.

## Pointing an AI agent at it

Tell the agent where the CLI lives and let it discover the rest itself:

> You can manage my Crow documents (`.crow` files) with `node /path/to/crow/cli/crow.mjs`.
> Run it with `help` first to learn the commands. All output is JSON.

The help text documents every command, the value format for each field type,
and examples, so it works as a self-contained tool description (e.g. for a
custom tool/MCP wrapper or a `CLAUDE.md` / `AGENTS.md` snippet).

## Commands

| Command | Purpose |
| --- | --- |
| `version` | Show the CLI version (also `--version`, `-v`) |
| `create-project <file.crow> [--fields JSON] [--table NAME]` | Create a new document with one table |
| `schema <file.crow> [--table NAME]` | Fields, choices, views, record count |
| `list-tables <file.crow>` | List the project's tables |
| `create-table <file.crow> <name> [--fields JSON]` | Add a table |
| `rename-table <file.crow> <table> --to <new-name>` | Rename a table |
| `delete-table <file.crow> <table> --yes` | Delete a table (requires `--yes`) |
| `add-field <file.crow> <name> <type> [--choices "A,B,C"] [--link-table NAME]` | Add a field |
| `update-field <file.crow> <name> [--rename NEW] [--add-choices "A,B"] [--rename-choice "OLD=NEW"]` | Rename a field or change its choices |
| `delete-field <file.crow> <name>` | Remove a field everywhere |
| `list-views <file.crow>` | Views with their settings and charts |
| `create-view <file.crow> <name> <type> [settings]` | Add a table, kanban, gallery, calendar or dashboard view |
| `update-view <file.crow> <view> [--rename NEW] [settings]` | Rename a view or change its settings |
| `delete-view <file.crow> <view>` | Delete a view (never the table's last) |
| `add-chart <file.crow> <type> [settings]` | Add a metric, bar, column, line or donut chart to a dashboard |
| `update-chart <file.crow> <chart> [--type TYPE] [settings]` | Change a chart |
| `delete-chart <file.crow> <chart>` | Delete a chart |
| `list-records <file.crow> [--where JSON] [--sort FIELDS] [--limit N] [--offset N]` | Query records |
| `get-record <file.crow> <record-id>` | Show one record |
| `add-record <file.crow> <values-json>` | Create one record (or an array of them) |
| `update-record <file.crow> <record-id> <values-json>` | Merge values into a record |
| `update-records <file.crow> <updates-json>` | Update several records in one write |
| `update-records <file.crow> --where JSON --set JSON` | Merge values into every matching record |
| `delete-record <file.crow> <record-id>` | Delete a record |
| `delete-records <file.crow> <record-id>...` | Delete several records in one write |
| `delete-records <file.crow> --where JSON --yes` | Delete every matching record (requires `--yes`) |

Documents are referenced by file path; record ids accept unique prefixes.
Record values are keyed by **field name**, with select/multi-select choices
referenced by **choice name** (unknown choices are created automatically):

```bash
crow add-record tasks.crow '{"Name":"Buy milk","Status":"Todo","Due":"2026-08-10"}'
crow list-records tasks.crow --where '{"Status":"Todo"}' --limit 20
crow update-record tasks.crow 3f2a '{"Status":"Done"}'
```

## Queries

`--where` compares fields by value, or by operator: `is`, `isNot`, `in`,
`notIn`, `contains`, `notContains`, `gt`, `gte`, `lt`, `lte`, `within` and
`empty`. Dates can be named relative to today, so a query keeps meaning the
same thing:

```bash
# Overdue, most important first
crow list-records tasks.crow --where '{"Due":{"lt":"today"},"Status":{"isNot":"Done"}}' --sort "-Priority,Due"
crow list-records tasks.crow --where '{"Due":{"within":"next7Days"}}'
crow update-records tasks.crow --where '{"Status":"Doing"}' --set '{"Status":"Done"}'
```

## Tables

A document holds one or more tables, each with its own fields, records and
views. Every field, record, view and chart command takes `--table <name or id>`;
it can be omitted when the document has a single table, and is **required** once it has
several — rather than guess, the CLI refuses and lists the tables, so a script
can't silently write into the wrong one.

```bash
crow create-table tasks.crow People --fields '[{"name":"Name","type":"text"}]'
crow add-record tasks.crow '{"Name":"Ada"}' --table People
crow list-records tasks.crow --table People
```

## Views and dashboards

A view is created by name and type, with its settings as flags. `update-view`
takes the same ones and leaves the rest alone; an empty value clears one:

```bash
crow create-view tasks.crow Board kanban --group-by Status --hide Notes
crow create-view tasks.crow Overdue table --sort "Due,-Priority" \
  --filter '[{"field":"Due","operator":"lt","value":"today"}]'
crow update-view tasks.crow Overdue --rename Late --group-by Owner --sort ""
```

| Setting | Views |
| --- | --- |
| `--filter JSON`, `--filter-match all\|any` | all |
| `--sort FIELDS`, `--hide FIELDS`, `--order FIELDS` | all but dashboard |
| `--group-by FIELD` | table, kanban |
| `--cover FIELD` | kanban, gallery, calendar |
| `--date FIELD`, `--mode month\|week\|day` | calendar |
| `--row-height NAME`, `--freeze N` | table |

Charts go on a dashboard, which starts out empty. `--view` says which one, and
can be left out when the table has a single dashboard:

```bash
crow create-view sales.crow Overview dashboard
crow add-chart sales.crow metric --aggregate sum --field Price --title Revenue
crow add-chart sales.crow line --aggregate sum --field Price --group-by Date --date-grain month --size full
crow add-chart sales.crow donut --group-by Status --filter '[{"field":"Date","operator":"within","value":"thisYear"}]'
crow update-chart sales.crow Revenue --aggregate average --position 2
```

A chart is found by its id or by the title on its card. One that couldn't be
drawn — a sum with no number field, a donut of averages — is refused, and so is
a setting that would do nothing. `list-views` shows every setting under the
name of its flag. Color rules, column widths, footer summaries and image aspect
ratios are only set in the app; the CLI keeps them as they are.

## Linking tables

A `relation` field links records to records in another table of the same
project (or in its own — sub-tasks, replies). `--link-table` names the target,
and `--single` limits a cell to one link:

```bash
crow add-field tasks.crow Owner relation --link-table People --single
crow add-record tasks.crow '{"Name":"Ship 1.0","Owner":"Ada"}'
```

Links are written by record id or by the text of the linked record's first
field (`"Ada"` above), and read back as those names. A `--fields` spec says the
same thing as `{"name":"Owner","type":"relation","linkTable":"People","multiple":false}`.

## Reading through links

A `lookup` field shows a field of the linked records, and a `rollup` counts
them or takes the `sum`, `average`, `min` or `max` of a number field. Both are
worked out when read, never stored, and can't be written to:

```bash
crow add-field tasks.crow "Open tasks" rollup --table People --through Tasks
crow add-field tasks.crow Hours rollup --table People --through Tasks --aggregate sum --field Hours
crow add-field tasks.crow Email lookup --table Tasks --through Owner --field Email
```

Documents saved before multi-table support are read as a single table named
after the project; the file itself is upgraded the next time it's written.

## How it writes

A `.crow` document is a folder holding `data.json` and its media, and the CLI
edits it in place: media files are copied into the document's folders, then
`data.json` is replaced atomically (written beside it, then renamed). You can
pass the document folder or the `data.json` inside it.

It's safe to run commands at the same time as each other, or while you edit the
document in the app. A command that finds the document was changed under it
starts over on the new version, and the app merges what the CLI wrote with
edits it hasn't saved yet; only if both changed the very same cell does the
app's value win.

Single-file `.crow` exports from before version 3 aren't read — open one in
the app once and it's converted.
