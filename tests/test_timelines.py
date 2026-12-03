import unittest
from datetime import date

from openpyxl import load_workbook, Workbook
from openpyxl.styles import PatternFill, Color

from coc_connect.config import workbook_path
from coc_connect.workbook.timelines import extract_timelines, timeline_columns


class TimelineMappingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = workbook_path()
        cls.segments = None
        if path.is_file():
            workbook = load_workbook(path, keep_links=False)
            cls.segments = extract_timelines(workbook)
            workbook.close()

    def source_segments(self):
        if self.segments is None:
            self.skipTest("Provide the authorized workbook in data/imports or set COC_WORKBOOK_PATH.")
        return self.segments

    def test_real_legends_are_local(self):
        first = next(
            x
            for x in self.source_segments()
            if x["source"] == "H8:I8" and x["sheet"] == "202526 Plan"
        )
        self.assertEqual(
            (first["stage"], first["start"], first["end"]),
            ("Field Programme", "2026-03-09", "2026-03-10"),
        )
        self.assertTrue(
            any(
                x["stage"] == "Checking" and x["kind"] == "actual"
                for x in self.source_segments()
            )
        )

    def test_historical_blocks_quarantined(self):
        history = [x for x in self.source_segments() if x["season"] == "2025 Yala"]
        self.assertEqual(len(history), 4)
        self.assertTrue(all(x["start"] is None for x in history))

    def test_cross_year_and_conflicting_header(self):
        plan = [x for x in self.source_segments() if x["sheet"] == "2026 Yala plan"]
        self.assertTrue(any((x["start"] or "").startswith("2027-02") for x in plan))
        repaired = [x for x in plan if x.get("date_evidence")]
        self.assertEqual(len(repaired), 30)
        self.assertTrue(all(x["start"] == x["end"] == "2027-02-01" and x["stage"] for x in repaired))
        self.assertEqual({x["source"] for x in repaired}, {f"FB{r}:FB{r}" for r in range(9,39)})
        unresolved = [x for x in self.source_segments() if not (x["start"] and x["end"] and x["stage"])]
        self.assertEqual(len(unresolved), 86)
        maha = [x for x in unresolved if x["sheet"] == "202526 Plan" and x["source"].startswith("DR")]
        self.assertEqual(len(maha), 4)
        self.assertTrue(all("no month heading" in x["review_basis"] for x in maha))
        self.assertFalse(any(x["start"] == "2026-01-01" for x in plan))

    def test_conflicting_legend(self):
        self.assertTrue(
            any(
                x["stage"] is None
                and "Finalizing" in (x["issue"] or "")
                and "Web Publishing" in x["issue"]
                for x in self.source_segments()
            )
        )

    def test_disconnected_theme_fills_and_merged_month_header(self):
        wb = Workbook()
        ws = wb.active
        ws.title = "2026 Yala plan"
        ws["A1"] = "2026 Yala"
        ws["F2"] = "Checking"
        swatch = PatternFill("solid", fgColor=Color(theme=4, tint=0.25))
        ws["E2"].fill = swatch
        ws.append(["Crop", "District", "September"])
        ws.merge_cells("C3:E3")
        ws.append([None, None, 1, 2, 3])
        ws.append(["Paddy", "Kandy"])
        for key in ["C5", "E5", "C6"]:
            ws[key].fill = swatch
        result = extract_timelines(wb)
        self.assertEqual([x["start"] for x in result], ["2026-09-01", "2026-09-03"])
        self.assertTrue(all("gap" in x["issue"] for x in result))

    def test_unknown_section_year(self):
        ws = Workbook().active
        ws["C1"] = "December"
        ws["D1"] = "January"
        ws["C2"], ws["D2"] = 31, 1
        self.assertEqual(timeline_columns(ws, 1, 2, 4, None), {3: None, 4: None})
        self.assertEqual(timeline_columns(ws, 1, 2, 4, 2026)[4], date(2027, 1, 1))


if __name__ == "__main__":
    unittest.main()
