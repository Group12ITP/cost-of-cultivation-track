# Workbook reconciliation

The baseline below describes the supplied workbook. The application calculates its dashboard from approved database records. An official’s later edits can change the figures.

| Status-sheet measure | 2025/26 Maha | 2026 Yala |
| --- | ---: | ---: |
| Detailed programmes | 43 | 40 |
| Field programmes marked completed | 43 | 27 |
| Field programmes explicitly marked not completed | 0 | 13 |
| Field programme completion | 100% | 67.5% |
| Recorded completed questionnaires | 1,661 | 959 |
| Records reporting a questionnaire count | 43 | 25 |
| Collecting completed | 43 | 17 |
| Checking completed | 43 | 17 |
| Tabulation completed | 43 | 8 |
| Tabulation ongoing | 0 | 8 |
| Analysis completed | 42 | 0 |
| Analysis unreported | 1 | 40 |

**Maha summary discrepancy.** The manual total in Status!C53 is 40. Rows 6–48 contain 43 detail records. The approved register uses the detail rows. The original summary and the difference of three appear in Data Synchronization → Data quality.

**Missing counts.** Two completed Yala field programmes lack questionnaire counts. Fifteen Yala rows in total have no count. A blank analysis cell remains unreported. Waiting stages have no numerical completion weight.

**Timeline evidence.** The extractor found 381 dated planned segments and 1,618 dated progress segments for Maha, and 960 planned and 326 progress segments for Yala. These are separate colour runs, not counts of completed activities. Keep the seasonal progress sheet’s date evidence separate from the status sheet’s completion claims. The preview contains 86 timeline entries awaiting review. A gap warning can accompany a valid dated segment.

**Calendar and legend issues.** The Maha sheets contain repeated historical sections. Yala Progress has conflicting colour labels, including Web Publishing. The Yala plan’s shifted February heading was reconciled using the adjacent printed dates. Reviewers can inspect the sheet, source range, proposed dates and year basis. Only segments with a stage and both dates enter the planner. A programme link requires a unique match on season, crop, location and irrigation. Unresolved links remain visible as source-derived segments.

**Directory reconciliation.** Survey-trip identifiers recur. Names may contain leader annotations or divergent spellings. Facilities have recorded capacities and independent source numbers. Detailed questionnaire entries and parallel summary columns overlap. See [operational worksheet mapping](DIRECTORY_MAPPING.md) for layouts, historical attendance totals, formula-cache limitations and sample allocation rules.

**Review workflow.** Inspect the workbook preview, especially Validation, Formulas and Source changes. Approve the snapshot when the eligible records and exceptions have been reviewed. Use the issue register to record a review decision. Marking an issue reviewed records that decision. An authorized official applies a correction separately in the relevant register, giving the reason. Source snapshots remain available in import history.


## Review of the 116 outstanding timeline entries

| Decision | Entries | Workbook evidence |
| --- | ---: | --- |
| Verified and scheduled | 30 | 2026 Yala plan `FB9:FB38`. `FA8` is January 31. The printed run `FB8:GC8` covers days 1–28, `FC7` identifies February and `GD7:GD8` begins March on day 1. The stage comes from each row's local legend colour. |
| Stage or fill requires confirmation | 77 | The four schedule sheets use solid fills absent from their local legend. The review records the source cells and printed calendar dates where available. |
| Month and date require confirmation | 4 | 202526 Plan `DR36:DS36`, `DR39:DS39`, `DR57:DS57`, `DR58:DS58`. `DR6:DS6` has no month heading and the day labels repeat 18–19 after June 30. |
| Historical section requires confirmation | 4 | 202526 Plan `A249`, `A491`, `A733`; 202526 Progress `A632`. The separate section headings refer to 2025 Yala. |
| Conflicting legend requires confirmation | 1 | 2026 Yala Progress assigns the same swatch to Finalizing and Web Publishing at `CO2:CP2` and `FB2:FC2`. |

Review entries are available from **Data Synchronization → Inspect → Timeline review**. Verified fragments have their own source references and audit entries. Existing schedule edits and status-sheet totals are preserved.

## Workbook fidelity check

The Yala register shows 27 completed and 13 explicitly not completed, as recorded in G6:G45 of 2026Yala Status. Analysis is unreported for all 40 rows because L6:L45 is blank. The programme drawer shows the original cell values next to the application record.

Yala timeline sheets put irrigation codes in crop labels such as Paddy (IRR). The importer retains the exact source label and separates the explicit irrigation code for matching. All 1,286 dated Yala ranges match a unique status row. The same correction matches 17 additional Maha ranges. Maha timeline entries with conflicting crop, irrigation or location values appear with their own source references and no linked status. An import repair retains the approved workbook bytes, audit records and original scheduling baselines.

The Maha trip that starts on Field Program row 131 takes its trip number from A132. The corrected questionnaire register includes the parallel summary rows before the officer table and retains survey or sample rows requiring attribution. Programme status-sheet counts, parallel summary counts and named-officer counts describe different workbook ranges.
