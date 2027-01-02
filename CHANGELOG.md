# Changelog

What's new in each version of Crow, written for the people who use it: this is
what the app's update window shows. Add to **Unreleased** as changes are made;
`npm version` turns it into the section of the version being released.

## Unreleased

## 4.7.0 - 2027-01-02

- The top of the window is calmer and a row shorter, leaving more room for your records. Views and their tools now share one row: views on the left with the current one underlined, and fields, filter, sort, group, color, row height and find as icons on the right. Point at an icon to see its name; one that's in use shows what it's set to.
- A document's title no longer crowds the window's close, minimize and zoom buttons.
- The calendar shows its month, week or day as a heading above the days.
- When there are more tables or views than fit, the tabs fade out at the edge where there are more to scroll to.
- An audio column set to play the next clip no longer stops when you scroll away from the clip being played, or when it starts again from the top. Scroll elsewhere and it plays on without pulling the table back.

## 4.6.0 - 2027-01-01

- Crow looks and behaves much more like a Mac app. The sidebar takes on the colours behind the window, and buttons, switches, selections and menus use the accent colour you chose in System Settings. They turn grey while another app is in front.
- Menus for documents, tables, views, columns, records and charts are now the system's own.
- Renaming a table, view or anything in the sidebar happens right where its name is.
- The menu bar covers far more: undo and redo, finding, and switching tables and views, with ⌘1 to ⌘9 for the views, ⌘G for the next match and ⌃⌘S for the sidebar.
- ⌘-click or right-click a document's title to see which folders it is in and open one in Finder.
- Go through the sidebar with the arrow keys, or drag its edge all the way in to hide it.
- Dark mode uses softer greys, so cards, menus and dialogs stand out from what is behind them.
- The welcome screen shows how many records each recent document holds and when it was last edited.
- The welcome screen no longer has a Clear button for the recent list. File → Open Recent → Clear Menu still empties it.
- Create a document, open one or add a folder straight from the welcome screen.
- Dragging files over the welcome screen shows what dropping them there will do.
- Previewing a document in Finder shows numbers and dates the way their columns are set to, such as 25% rather than 0.25, and leaves out formula columns, which were always empty there.

## 4.5.0 - 2026-12-28

- Opening a record from a Kanban board, gallery, calendar or dashboard shows it read-only, as it does from a table, with an Edit button to change it. New cards still open ready to fill in.
- The highlight around a Kanban card is no longer cut off at the top of its column, nor are those around tabs, toolbar buttons and chart records at the edge of what they scroll in.
- Remove a document from the recent list with the × beside it, or empty the list with Clear. The documents themselves are not deleted.
- In a grouped table, an audio column can keep to the group being played: under "When a clip ends", choose "Play next, stop at end of group" or "Play next, repeat group".
- In a grouped table, the title of the group you are scrolling through stays in view below the column headings, so you can see where you are and collapse the group from anywhere in it.
- Moving to a record further down a table, by keyboard, search or audio playback, no longer leaves the bottom of its row cut off.

## 4.4.0 - 2026-12-28

- Opening a record from a table shows it read-only, with an Edit button to change it. Right-click a row for "Edit record" to go straight to editing.
- Records open in the middle of the window, with more room to read and edit them.
- Text in the record panel and the cell preview is larger and easier to read.
- Text fields are shown as formatted Markdown in the record panel and the cell preview: headings, lists, links, tables, code and more. Editing still shows the text as you typed it.
- Scrolling past the end of a list, table or panel bounces, as in other Mac apps.
- An audio column has one setting for what happens when a clip ends (stop, play next, repeat the clip, or repeat all) in place of separate auto-play and repeat settings that could contradict each other.
- Previewing a document in Finder no longer shows a box for filtering records.

## 4.3.1 - 2026-12-27

- Fixed a number on a dashboard, such as an average, counting records that have no value in the field it measures.
- Rating stars line up with the other fields in medium and taller table rows.

## 4.3.0 - 2026-12-25

- Move workspace documents to Trash directly from the sidebar.
- Dropped `.crow` documents open in a new window instead of being added to the workspace.
- Replaced "Add Document" with "Open Document" in the workspace sidebar menu.
- Faster table rendering and data processing.
- The `crow` CLI now supports `version` (`--version`, `-v`) and installs into the first writable directory on `PATH`.
- New cards on a Kanban board or in a gallery open right away, ready to fill in.
- Kanban and gallery cards can be reached with Tab and opened with Enter or Space.
- Fixed Enter saving a cell, name or option halfway through typing in Chinese, Japanese and other input methods.
- Fixed opening a cell and leaving it unchanged counting as an edit, which moved the record's last modified time and left an undo step that did nothing.
- "New record" stays in view when a table is scrolled sideways.
- A new chart can only be added once it has the fields it needs, and the numbers on a chart's axis line up with its gridlines.
- The calendar's date and arrows stay in place in a narrow window.
- Scrollbars show on Kanban boards and in the record panel, along with dividers that had gone missing.

## 4.2.0 - 2026-12-25

- Drag column headers to reorder columns in a table.
- Press Space on a selected table cell to preview its full contents in a dialog.
- Rename folders and documents directly from the workspace sidebar.
- Removed the legacy project export action from the welcome screen.

## 4.1.0 - 2026-12-25

- Updates open in a window of their own, with what's new in each version, how far the download has got, and the choice to install, wait or skip the version.
- When an update is ready, an icon at the top of the sidebar says so.

## 4.0.0 - 2026-12-25

- **Workspace sidebar**: keep folders and documents at hand, and switch between documents without leaving the window.
- **Formula fields**, computed from the other fields of a record.
- **Lookups and rollups**: show a field of the linked records, or count, add up or average them.
- **Relative date filters**, such as today, this week or the last 30 days.
- **Bulk editing**: change a field of many records at once.
- **Search the whole document** with ⌘K for tables, views and records.
- Number formats, and sorting from a column's header.
- Windows open where you left them.
- The `crow` command can manage views and charts.

## 3.1.7 - 2026-09-30

- Show recent documents in Finder. The list follows documents that are renamed or deleted.

## 3.1.6 - 2026-09-30

- Names in the recent list stay readable next to long paths.

## 3.1.5 - 2026-09-30

- Fixed audio stopping after the first second.
