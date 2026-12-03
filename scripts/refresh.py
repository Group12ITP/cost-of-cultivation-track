"""Poll an approved local workbook and leave each distinct snapshot for review."""

import argparse
import json
import time
from pathlib import Path
from sqlalchemy import select
from coc_connect import app
from coc_connect import database as d

from coc_connect.relations import connections, jobs


def refresh(path, actor, interval=0, retries=3):
    from coc_connect.relations import get_id

    with app.engine.begin() as c:
        u = c.scalar(
            select(d.users.c.id)
            .join(d.roles)
            .where(
                d.users.c.username == actor, d.roles.c.name == "System Administrator"
            )
        )
        if not u:
            raise ValueError(
                "Select an existing administrator for scheduled import previews."
            )
        source = get_id(
            c,
            connections,
            {"name": str(path.resolve())},
            {
                "adapter": "LocalExcelAdapter",
                "enabled": "configured",
                "configuration": {"interval_minutes": interval},
            },
        )
    for attempt in range(1, retries + 1):
        with app.engine.begin() as c:
            key = d.uid()
            c.execute(
                jobs.insert().values(
                    id=key,
                    connection=source,
                    started=d.now(),
                    attempt=attempt,
                    state="running",
                )
            )
        try:
            if path.stat().st_size > 12_000_000:
                raise ValueError("Workbook exceeds 12 MB.")
            result = app.stage_file(path.read_bytes(), path.name, u)
        except (OSError, ValueError) as exc:
            with app.engine.begin() as c:
                c.execute(
                    jobs.update()
                    .where(jobs.c.id == key)
                    .values(finished=d.now(), state="failed", error=type(exc).__name__)
                )
            if attempt == retries:
                raise
            time.sleep(2 ** (attempt - 1))
        else:
            with app.engine.begin() as c:
                c.execute(
                    jobs.update()
                    .where(jobs.c.id == key)
                    .values(finished=d.now(), state="completed", batch=result["id"])
                )
            return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--as-user", required=True)
    parser.add_argument("--interval-minutes", type=int, default=0)
    args = parser.parse_args()
    if args.interval_minutes < 0:
        parser.error("Interval must be non-negative.")
    d.migrate(app.engine)
    while True:
        try:
            print(
                json.dumps(refresh(args.file, args.as_user, args.interval_minutes)),
                flush=True,
            )
        except (OSError, ValueError) as exc:
            if not args.interval_minutes:
                raise
            print("Refresh failed. See synchronization_jobs.", flush=True)
        if not args.interval_minutes:
            break
        time.sleep(args.interval_minutes * 60)
