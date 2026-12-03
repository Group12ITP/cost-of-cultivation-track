# COC Connect API

The running service exposes its OpenAPI specification at /openapi.json. Authentication uses an eight-hour HttpOnly same-site session cookie. Every modifying request, including login and report generation, must set the X-COC-Request header to workspace. Browser requests use same-origin credentials. All times stored in the database are UTC. The briefing uses the Asia/Colombo calendar day.

| Route | Purpose | Permission |
| --- | --- | --- |
| POST /api/setup | Create the first administrator using the one-time local setup token | First-run token |
| POST /api/login, /api/logout | Establish or end a session | Login or current session |
| GET /api/me | Account, permissions and season choices | Signed in |
| GET /api/workspace/{season_id} | Programmes, statuses, schedule segments, registers, briefing, recent changes and import freshness | Signed in |
| POST /api/seasons/{season_id}/programmes | Create a programme | programme |
| PUT /api/programmes/{id} | Update identity, assignments and reported count | programme |
| POST /api/programmes/{id}/transition | Change a named workflow stage and record a reason | workflow |
| POST /api/activity-ranges | Add a dated planned or actual range for a programme | schedule or workflow |
| PUT /api/segments/{id} | Reschedule an existing planned segment | schedule |
| POST /api/dependencies | Add a finish-to-start dependency between planned segments in one season | schedule |
| GET /api/segments/{id}/history | Read recorded schedule amendments | Signed in |
| POST /api/seasons/{season_id}/entries, PUT /api/entries/{id} | Create or edit a trip, allocation, attendance record, submission or facility | register |
| POST /api/archive/{programme or register}/{id} | Archive a versioned record | Corresponding write permission |
| POST /api/imports?filename=workbook.xlsx | Upload raw XLSX bytes and prepare an immutable preview | import |
| POST /api/imports/bundled/preview | Stage the supplied file in a local checkout | import |
| GET /api/imports, GET /api/imports/{id} | Read history or a full preview | import |
| POST /api/imports/{id}/approve | Commit eligible records in a single transaction | import |
| GET /api/issues, POST /api/issues/{id}/resolve | List issues or record a review outcome | Signed in to read, import to resolve |
| POST /api/seasons/{season_id}/reports/{screen, xlsx, pdf} | Generate a filtered report with generation and source timestamps | Signed in for screen, export for downloads |
| GET /api/programmes/{id}/evidence | Programme attachments and change history | Signed in |
| POST /api/programmes/{id}/attachments?filename=... | Store a PDF, PNG or JPG of up to 5 MB | programme |
| GET /api/attachments/{id} | Download evidence as an attachment | Signed in |
| POST /api/users, /api/seasons, /api/aliases, /api/stages, /api/roles | Manage the reference catalogue and access | admin |
| GET /api/audit | Latest 500 audit events | admin |

## Versioned writes

Read the record's version from the workspace. Send that version and a nonblank reason on each edit, transition and archive. When another official has saved an intervening change, refresh the record and reconcile the differences. A reschedule rejects an end before its start or a conflicting predecessor/successor. An import conflict preserves the office record and creates a review issue.

Example transition body:

```json
{"version": 1, "stage": "Checking", "status": "Awaiting Review", "reason": "Field returns received for checking."}
```

Example report body:

```json
{"kind":"district","stage":"Field Programme","filters":{"irrigation":"Irrigated"},"query":""}
```

Programme-based reports use the workspace filters. Independent registers use season and their own report search. The response identifies the calculation basis and filters for the report.


### Workbook snapshots and actual activity corrections

`GET /api/imports/{id}/source` downloads the original workbook for users with import permission.

`PUT /api/segments/{id}/actual` accepts `start`, `end`, `version`, `reason` and nullable `progress` from 0 to 100. The workflow permission is required. It preserves the import baseline, records the correction in segment history, and rejects stale versions and planned ranges.
