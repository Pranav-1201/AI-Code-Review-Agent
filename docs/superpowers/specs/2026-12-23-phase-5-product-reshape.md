# Phase 5: product reshape

Turns the dashboard into a report that can be linked, shared and returned to.
Items from the plan: ST2, ST3, ST5, A2 (the part without accounts), F1 to F6,
F8 to F12, D7, B13.

**Done when:** a report link opens in a fresh private window; no page is taller
than about 6,000 px on click's report; the badge URL returns an SVG with the
score; the browser tests pass.

## Backend, in this order

1. **History without a global list (A2).** The browser keeps the ids of its own
   scans in `localStorage`. `GET /scans?ids=` returns those rows and nothing
   else. An id is a random UUID, so knowing it is the permission. There is no
   visitor cookie. Accounts can claim the same ids in Phase 4.
2. **Links that outlive a report (ST2).** Retention deletes the report and keeps
   the row, with the repository, commit and numbers, and the API says
   `expired: true`. The status stays `complete`: a new status would count as
   unfinished in the queue, the limits and the page. 10,000 rows are kept. The
   commit that was scanned gets its own column, `scanned_sha`.
3. **Newest report and badge (ST2, ST3).** `GET /repo/{path}` gives the newest
   finished scan of the default branch, and `GET /badge/{path}.svg` its score.
   The path goes through `validate_repo_url`, so GitLab subgroups work and no
   second rule exists. Both also answer from expired rows. The badge needs no
   API key, because a README cannot send one, and sets its own cache time. A
   repository nobody scanned gets a grey "not scanned" badge with status 200, so
   a README never shows a broken image. `/repo` tells that a public repository
   was scanned, never by whom.
4. **What changed (ST5).** Worked out once, when a scan finishes, and stored in
   its report, so it survives the older report. A default-branch scan is
   compared with the previous default-branch scan at another commit. Findings
   are matched by file, type and message with the numbers taken out, and
   counted, since one file can have the same finding twice. The report says when
   the comparison is unreliable: another analyzer version, or files left out of
   either scan.
5. **Shallow clones (B13), last and only if measured to matter.** The plan says
   GitHub tarball. A clone of depth 1 gives the same saving on every host and
   needs no archive extraction. A scan of a chosen commit needs the history, so
   it runs `fetch --unshallow` first.

## Pages

| Path | Page |
|---|---|
| `/` | Home: the scan form and real examples |
| `/r/:id` | The scan while it runs, with its queue position, then its report: Summary, Findings, Files, Dependencies, Structure |
| `/repo/<host>/<path>` | Sends the reader to the newest report |
| `/scans` | My scans |
| `/example/:name` | A stored real report, labelled as an example |

Method and the legal pages are Phase 7. Old paths redirect to `/`, because
without a scan they never had content.

- The report comes from the URL and the server (F1). The page moves to `/r/:id`
  as soon as the scan is accepted, so a reload during a scan loses nothing.
  `ScanContext` goes.
- Caddy serves only the paths it knows. It gets patterns for the new ones, and
  the deploy job in CI opens `/r/<id>` through it. `/r/*` is `noindex` and not
  in the sitemap.
- Sections are tabs with their own address (`?view=files&file=...`), so back,
  reload and links work, and no page holds everything at once.
- Findings: grouped by severity, filtered by severity, type and text, 25 at a
  time with the total stated (F4). Suggestions are part of their finding (F3).
- Duplicates: the 50 most similar pairs with the total stated. The report sends
  at most 200. The copy per file goes after the page switch, because the old
  quality page reads it.
- Every file is named by its full path (F12) and links to the line at the
  scanned commit on GitHub, GitLab or Bitbucket. Other hosts get no link.
- An example has no row in the store, so its code comes with it.
- A browser test asserts the 6,000 px limit for every section of the example.
- Kept charts: severity by type, and the most complex functions. Both answer
  "where do I start". The rest go.
- Print stylesheet and JSON download on the report (F8), copy buttons (F9),
  skeleton (F10), one h1 and 24 px targets (F11).

The look stays as it is. Colours, type and the generated-app details are Phase 6.

## Order for the pages

New pages first, beside the old ones and tested. Then the switch. Then the old
pages are deleted (constraint 16).
