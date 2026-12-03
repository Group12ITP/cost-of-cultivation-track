# Workbook coverage and office workflows

COC Connect maps all 14 worksheets from the supplied *COC 2026 Filed Programme* workbook. The counts below describe the source import. Later office entries and corrections are tracked separately in the application.

| Worksheet | COC Connect workspace | Mapped source records |
| --- | --- | ---: |
| 202526 Plan | Programme Planner · Planned | 381 dated ranges |
| 202526 Progress | Programme Planner · Actual | 1,618 dated ranges |
| officer Attendens | Officers · Attendance | 32 officer summaries |
| Status | Field Programmes and Progress Tracker | 43 programmes |
| Field Program | Field Programmes · Field trips | 36 trips |
| Number of questionnaires | Samples & Questionnaires · Questionnaire submissions | 163 records |
| 2026 Yala plan | Programme Planner · Planned | 960 dated ranges |
| 2026 Yala Progress | Programme Planner · Actual | 326 dated ranges |
| 2026 Yala Field Program | Field Programmes · Field trips | 27 trips |
| 2026yala Sample | Samples & Questionnaires · Sample allocations | 173 records |
| 2026Yala Number of completed qu | Samples & Questionnaires · Questionnaire submissions | 106 records |
| 2026Yala Status | Field Programmes and Progress Tracker | 40 programmes |
| 2026 Officer Attendens | Officers · Attendance | 22 officer summaries |
| Accommodation | Accommodation | 28 facilities |

The register counts include separately labelled source summaries, subtotals and review rows where applicable. The workbook counts and the saved source cells are available in **Data Synchronization → Inspect → Worksheet coverage**. Open a count to inspect its source rows. **Download source workbook** returns the original upload.

## Office workflow

| Work | Where staff perform it |
| --- | --- |
| Add a programme, assign its crop, district, officer and unit, edit questionnaire totals or attach evidence | Field Programmes → Programme register |
| Update any of the 14 stages, record the reason and inspect progress by crop or district | Progress Tracker |
| Add planned or actual activities, amend planned schedules, correct actual dates or measured progress, and review history | Programme Planner |
| Add or amend visits, locations, dates, officers, team leaders and vehicles | Field Programmes → Field trips |
| Add or amend allocations, confirmed trip links, verified sample counts and crop questionnaire counts | Samples & Questionnaires |
| Record evidence-backed attendance and inspect verified person-days and historical totals | Officers |
| Maintain facility details, verify availability and record trip bookings | Accommodation |
| Inspect reconciliation issues, preserve source files and review new workbook imports | Data Synchronization |
| Compare results and export reporting tables as XLSX or PDF | Reports |
| Create a season or account, manage permissions, record approved aliases and review who changed a record | Administration |

## Reconciliation rules

- The 2026 Yala status sheet contains 40 programmes, with 27 completed and 13 marked Not Completed. The 25 numeric rows total 959 questionnaires. The 2025/26 Maha detail rows contain 43 completed programmes and 1,661 questionnaires. Its manual summary states 40 programmes and remains visible as a discrepancy.
- Named-officer questionnaire details total 760 for Yala and 1,279 for Maha. These are separate register measures. Status totals and reported subtotals have their own coverage.
- The Planner contains 3,285 dated ranges. The 30 February 1, 2027 ranges were verified from the Yala plan calendar. The remaining 86 source entries are listed in **Data Synchronization → Inspect → Timeline review**. The workbook contains ambiguous colours, duplicate trip numbers, and missing or conflicting dates.
- The source preview records 303 formula cells. It preserves their text and available cached values. Office reports calculate from saved records, confirmed dates, and verified counts. Missing formulas or caches, styling, and the workbook’s AI formula placeholders remain source evidence.
- Maha Trip 29 covers Field Program rows 131–133. Only the complete block is active. The old partial import from rows 132–133 is archived with its audit history.
