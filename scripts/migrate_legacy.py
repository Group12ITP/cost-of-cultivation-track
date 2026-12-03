"""Copy a SQLite COC Connect snapshot into an empty MySQL schema and verify it."""

import argparse
from itertools import zip_longest
from pathlib import Path
import sqlite3

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select

from coc_connect import database as db
from coc_connect import relations  # Register the operational tables in db.meta.
from coc_connect.config import PROJECT_ROOT
from coc_connect.sop_models import SOP_TABLES


def sqlite_source(path):
    uri = path.resolve(strict=True).as_uri() + "?mode=ro"
    return create_engine("sqlite://", creator=lambda: sqlite3.connect(uri, uri=True))


def transfer(source, target, verify_only=False):
    if target.dialect.name != "mysql":
        raise ValueError("Configure a MySQL destination before copying the database.")
    tables = db.meta.sorted_tables

    with source.connect() as origin, target.begin() as destination:
        origin.exec_driver_sql("BEGIN")
        source_tables = set(inspect(origin).get_table_names())
        missing = [table.name for table in tables if table.name not in source_tables and table not in SOP_TABLES]
        if missing:
            raise ValueError("Source schema is missing tables: " + ", ".join(missing))

        if not verify_only:
            occupied = [
                table.name for table in tables
                if destination.scalar(select(table.c.id).limit(1)) is not None
            ]
            if occupied:
                raise ValueError("Destination already contains data: " + ", ".join(occupied))

        counts = {}
        for table in tables:
            if table.name not in source_tables:
                if destination.scalar(select(table.c.id).limit(1)) is not None:
                    raise ValueError(f"Destination table {table.name} has rows absent from the legacy source.")
                counts[table.name] = 0
                continue
            statement = select(table).order_by(table.c.id)
            if not verify_only:
                with origin.execute(statement) as data:
                    for batch in data.mappings().partitions(200):
                        destination.execute(table.insert(), [dict(row) for row in batch])
            with origin.execute(statement) as original, destination.execute(statement) as copied:
                count = 0
                for old, new in zip_longest(original, copied):
                    if old != new:
                        raise ValueError(f"Verification mismatch in {table.name} after {count} rows.")
                    count += 1
                counts[table.name] = count
        return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Path to a consistent legacy SQLite backup")
    parser.add_argument("--verify-only", action="store_true", help="Compare rows without writing data")
    args = parser.parse_args()

    source = sqlite_source(args.source)
    destination = db.connect()
    try:
        if destination.dialect.name != "mysql":
            parser.error("The destination must be MySQL.")
        if not args.verify_only:
            config = Config(str(PROJECT_ROOT / "alembic.ini"))
            config.set_main_option("script_location", str(PROJECT_ROOT / "migrations"))
            command.upgrade(config, "head")
        counts = transfer(source, destination, args.verify_only)
    finally:
        source.dispose()
        destination.dispose()

    for name, total in counts.items():
        print(f"{name}: {total}")
    print(f"Verified {sum(counts.values())} rows across {len(counts)} tables.")


if __name__ == "__main__":
    main()
