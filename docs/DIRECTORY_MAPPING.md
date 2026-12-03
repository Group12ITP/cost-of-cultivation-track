# Operational worksheet mapping

The source row, original worksheet name and import batch locate each entry. Trip numbers are display identifiers within the source. The 2026 Yala field register uses number 21 for both Puttalum and Kaluthara. The questionnaire and sample registers also use independent numbering.

| Register | Mapping | Reconciliation |
| --- | --- | --- |
| Field Program and 2026 Yala Field Program | Columns A–I contain trip number, district/region, crop text, planned dates, assigned officers, reported duration, actual officers, actual dates and vehicle. Each trip retains its block of source rows. Some Maha numbers begin one row below the trip location. | Imported 36 Maha blocks and 27 Yala blocks. Three later Maha blocks repeat numbers 30–32. An official must resolve repeated numbers before linking registers. Crop descriptions and names retain their source spelling. |
| 2026yala Sample | Columns A–E supply the trip block, location, crop, AI area and allocation count. Carry location and crop through their own block. Column H holds separate reported crop targets. | 166 rows identify an area. Rows 85 and 181 contain allocation information without an area. Their counts stay out of area-level totals. A blank target stays unknown. |
| Number of questionnaires and 2026Yala Number of completed qu | The crop names above each group label individual count columns beginning at G for Maha and F for Yala. Each officer row has a list of count entries with crop, source cell, and count. The parallel O–U table becomes a separate reported summary. | Officer submissions, subtotals and parallel summaries have distinct fields. The second Maha layout starting at C263 is flagged for matching to the primary section. Dates in column E belong to the trip's source row and do not establish an officer's individual collection date. |
| officer Attendens and 2026 Officer Attendens | Column B contains the original officer name. The Maha sheet has three duration buckets and the Yala sheet has four. Total person-days are recorded separately. | 32 Maha and 22 Yala officer summaries. Weight usable counts by their duration for a comparison with the reported total. A formula with an unavailable cache requires review. Historical counts do not verify actual participation on individual days. |
| Accommodation | The Yala directory provides source number, place, recorded rooms, address and telephone in columns B–F. | 28 entries. Facility numbers do not establish a booking or link to a trip. Room availability requires separate verification. |

## Calculation boundaries

Use status-sheet questionnaire totals for seasonal programme reporting. The observed officer detail totals in the primary questionnaire sections are 1,279 for Maha and 760 for Yala. These have different coverage from the 1,661 and 959 reported by programme. The registers require manual matching before any combined calculation.

The reported attendance totals are 184 person-days in Maha and 146 in Yala. All 22 Yala totals agree with the duration-weighted counts. Many Maha formulas reference empty or uncached values and cannot be independently recalculated from the available caches. The verified person-day measure stays blank until an official verifies evidence.

Possible trip scheduling overlaps use exact source names after removing a trailing leadership marker and normalizing case. Vehicle comparisons normalize spaces, hyphens and case. A flag means that two trip records list the same resource on an overlapping date. Officials should review source rows because the workbook lists teams and dates independently.

Use the optional cached workbook argument with the same file opened using `data_only=True`. Formula text and stored numeric results remain separate. The importer never evaluates a formula. Workbook source bytes preserve the original spelling, styles, cells, hidden content and column relationships.
