# Crow

**A local-first, Airtable-style database for your Mac, where every database is a file you own.**

![An art journal in Crow: a table of paintings with images, linked artists, statuses and ratings](screenshot.webp)

Use Crow for the things that outgrow a spreadsheet but don't need a server: a reading list, a vocabulary deck, a job search, a small CRM, a content calendar. Give each column a real type, link tables together, and look at the same records as a table, a board, a gallery, a calendar or a dashboard.

**[Download for macOS](https://github.com/limboy/crow/releases/latest)** (Apple Silicon)

## Why Crow

- **Your data stays with you.** There's no account and no server. A database is a `.crow` document on your disk, and it works offline.
- **One document holds everything.** Tables, views, images, audio, video and attachments travel together, so you can copy, back up or share a database like any other file.
- **You're never locked in.** Inside a `.crow` document is plain JSON next to your original media files, in a [documented format](docs/crow-format.md). Tables also import from and export to CSV.
- **Scripts and AI agents can use it too.** The `crow` command reads and edits the same documents, and changes show up live in the app.

Crow is built for one person on one Mac. If you need real-time collaboration, a web app or a phone app, a hosted tool like Airtable will suit you better.

## What you can do

The same records, four more ways:

| | |
| :---: | :---: |
| ![Gallery view with paintings as cards](docs/screenshots/gallery.webp)<br>**Gallery** | ![Kanban board with paintings grouped by status](docs/screenshots/kanban.webp)<br>**Kanban** |
| ![Month calendar with museum visits](docs/screenshots/calendar.webp)<br>**Calendar** | ![Dashboard with donut, bar and column charts](docs/screenshots/dashboard.webp)<br>**Dashboard** |

- **See records your way**: table, kanban, gallery, calendar and dashboard views, each with its own filters. Dashboards turn records into numbers, bar, column, line and donut charts.
- **Store more than text**: numbers, selects, dates, checkboxes, ratings, URLs, images, audio, video and file attachments.
- **Connect tables**: link records across tables, then use lookups, rollups and formulas to work things out from them.
- **Narrow things down**: filter, sort and group, with date filters such as "this week" or "last 30 days" that stay current.
- **Move quickly**: search the whole document with ⌘K, edit many records at once, and undo mistakes with ⌘Z.

Every edit is saved as you make it.

## For scripts and AI agents

Choose **Crow → Install 'crow' Command in PATH** in the app, then:

```bash
crow create-project books.crow --fields '[{"name":"Title","type":"text"},{"name":"Status","type":"select","choices":["To read","Reading","Done"]}]'
crow add-record books.crow '{"Title":"Dune","Status":"Reading"}'
crow list-records books.crow --where '{"Status":"Reading"}'
```

Results come back as JSON. To let an AI agent manage your documents, tell it to run `crow help`, which covers every command. See the [CLI guide](cli/README.md) for more.

## Development

Crow is built with Electron, React and TypeScript. You'll need Node 22.18 or later.

```bash
npm install
npm run dev        # run the app
npm run typecheck  # check types
npm test           # run the tests
npm run build      # build the app and the CLI
```

See the [changelog](CHANGELOG.md) for what's new in each version.
