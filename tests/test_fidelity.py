"""Regression coverage for workbook identities and the audited repair."""
import json
import unittest
from unittest.mock import patch

from sqlalchemy import select, func

from coc_connect import database as db
from coc_connect.config import workbook_path
from scripts.fidelity import LocalExcelAdapter, repair_timeline_identity, SOURCE_HASH
from coc_connect.workbook.timelines import crop_identity


class IdentityFidelityTests(unittest.TestCase):
    def test_crop_suffix_requires_an_explicit_token(self):
        self.assertEqual(crop_identity("Paddy(IRR)")["irrigation"],"Irrigated")
        self.assertEqual(crop_identity("Red Onion (RF)")["crop"],"Red Onion")
        self.assertEqual(crop_identity("paddy IR")["source_crop"],"paddy IR")
        self.assertIsNone(crop_identity("Rice (hybrid)")["irrigation"])
        self.assertEqual(crop_identity("Rice IR", "RF")["crop"],"Rice IR")

    def test_idempotent_repair_preserves_edited_dates_and_immutable_baseline(self):
        source=workbook_path()
        if not source.is_file():
            self.skipTest("Provide the authorized workbook in data/imports or set COC_WORKBOOK_PATH.")
        engine=db.connect("sqlite://")
        db.migrate(engine)
        with engine.begin() as c:
            from coc_connect.service import create_programme
            actor=db.uid()
            role=c.scalar(select(db.roles.c.id).where(db.roles.c.name=="System Administrator"))
            c.execute(db.users.insert().values(id=actor,username="test",password_hash="disabled",role=role))
            batch=db.uid()
            blob=source.read_bytes()
            c.execute(db.batches.insert().values(id=batch,hash=SOURCE_HASH,filename="source.xlsx",
                state="approved",created=db.now(),approved=db.now(),creator=actor,approver=actor,snapshot=blob,preview={"old":True}))
            sid=c.scalar(select(db.seasons.c.id).where(db.seasons.c.name=="2026 Yala"))
            data=dict(crop="Paddy",district="Kandy",irrigation="Rainfed",statuses={})
            pid=create_programme(c,data,sid,"status:1",batch)
            base=dict(crop="Paddy(RF)",irrigation=None,district="Kandy",sheet="2026 Yala plan",
                      source="F11:G11",stage="Collecting",start="2026-09-02",end="2026-09-03")
            fields=dict(base,baseline=base,start="2026-09-04",end="2026-09-05")
            target=db.uid()
            c.execute(db.segments.insert().values(id=target,batch=batch,season_id=sid,fields=fields,
                external_key="2026 Yala plan:F11:G11:Collecting",version=2))
            proposal={**base,**crop_identity(base["crop"])}
            new_issue=dict(sheet="Status",source="C50",original=17,normalized=18,
                           message="Manual Paddy subtotal differs from detailed programme rows.",resolution="Check")
            with patch.object(LocalExcelAdapter, "preview",return_value=dict(segments=[proposal],issues=[new_issue])):
                self.assertEqual(repair_timeline_identity(c)["eligible_links"],1)
                self.assertIsNone(c.scalar(select(db.segments.c.programme)))
                applied=repair_timeline_identity(c,actor,dry_run=False)
                self.assertEqual((applied["eligible_links"],applied["new_issues"]),(1,1))
                second=repair_timeline_identity(c,actor,dry_run=False)
                self.assertEqual((second["unchanged"],second["new_issues"]),(1,0))
            row=c.execute(select(db.segments)).mappings().one()
            self.assertEqual((row.programme,row.fields["start"],row.version),(pid,"2026-09-04",3))
            self.assertEqual(row.fields["baseline"],base)
            self.assertEqual(c.scalar(select(db.batches.c.preview)),{"old":True})
            self.assertEqual(c.scalar(select(func.count()).select_from(db.audit)),2)
        engine.dispose()
