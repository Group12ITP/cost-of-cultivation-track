import unittest
from collections import Counter

import openpyxl

from coc_connect.config import workbook_path
from coc_connect.workbook.directories import extract_directories


class DirectoryMappingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = workbook_path()
        if not path.is_file():
            raise unittest.SkipTest("Provide the authorized workbook in data/imports or set COC_WORKBOOK_PATH.")
        source = openpyxl.load_workbook(path, read_only=True, keep_links=False)
        cached = openpyxl.load_workbook(
            path, read_only=True, data_only=True, keep_links=False
        )
        try:
            cls.records = extract_directories(source, cached)
        finally:
            source.close()
            cached.close()

    def record(self, kind, season, row):
        return next(
            r
            for r in self.records
            if (r["kind"], r["season"], r["row"]) == (kind, season, row)
        )

    def test_three_day_actual_trip_and_planned_team(self):
        trip = self.record("trip", "Maha", 4)["fields"]
        self.assertEqual(trip["planned_dates"], ["2026-03-09", "2026-03-10"])
        self.assertEqual(
            trip["actual_dates"], ["2026-03-11", "2026-03-12", "2026-03-13"]
        )
        self.assertNotEqual(trip["actual_officers"], trip["planned_officers"])
        self.assertEqual(len(trip["actual_leaders"]), 1)

    def test_displaced_trip_numbers_and_duplicate_numbers(self):
        self.assertEqual(self.record("trip", "Maha", 103)["fields"]["trip_number"], 23)
        groups = [
            r for r in self.records if r["kind"] == "trip" and r["season"] == "Yala"
        ]
        self.assertEqual(len(groups), 27)
        copies = [r for r in groups if r["fields"]["trip_number"] == 21]
        self.assertEqual({r["row"] for r in copies}, {105, 110})
        self.assertTrue(
            all(any("Repeated trip" in issue for issue in r["issues"]) for r in copies)
        )

    def test_sample_targets_and_ambiguous_area(self):
        self.assertEqual(self.record("sample", "Yala", 6)["fields"]["crop"], "Paddy")
        self.assertEqual(self.record("sample", "Yala", 5)["fields"]["target"], 4)
        self.assertIsNone(self.record("sample", "Yala", 82)["fields"]["target"])
        unresolved = self.record("sample", "Yala", 85)
        self.assertEqual(unresolved["record_type"], "review")
        self.assertIsNone(unresolved["fields"]["target"])

    def test_questionnaire_summaries_never_add_to_detail(self):
        detail = self.record("questionnaire", "Yala", 6)["fields"]
        self.assertEqual(detail["entries"][0]["count"], 25)
        self.assertEqual(detail["entries"][0]["crop"], "Paddy(IRR)")
        self.assertEqual(detail["reported_summary"]["location"], "Batticaloa")
        subtotal = self.record("questionnaire", "Yala", 9)
        self.assertEqual(subtotal["record_type"], "subtotal")
        self.assertEqual(subtotal["fields"]["entries"][0]["cached_value"], 69)
        self.assertEqual(subtotal["fields"]["entries"][0]["formula"], "=SUM(F6:F7:F8)")
        self.assertEqual(
            self.record("questionnaire", "Maha", 265)["record_type"], "review"
        )

    def test_attendance_unknown_and_four_day_counts(self):
        person = self.record("attendance", "Yala", 13)["fields"]
        self.assertEqual(person["calculated_person_days"], 13)
        self.assertEqual(person["reported_person_days"], 13)
        self.assertEqual(person["trip_counts"]["4"], 1)
        self.assertIsNone(person["trip_counts"]["1"])
        self.assertIsNone(person["verified_person_days"])
        self.assertIn(
            "formula", self.record("attendance", "Maha", 3)["fields"]["source_cells"][0]
        )

    def test_accommodation_capacity_and_provenance(self):
        facility = self.record("accommodation", "Yala", 5)
        self.assertEqual(facility["fields"]["recorded_rooms"], 3)
        self.assertIsNone(facility["fields"]["verified_availability"])
        self.assertEqual(facility["sheet"], "Accommodation  ")

    def test_provenance_uniqueness(self):
        keys = Counter((r["kind"], r["sheet"], r["row"]) for r in self.records)
        self.assertEqual(max(keys.values()), 1)
