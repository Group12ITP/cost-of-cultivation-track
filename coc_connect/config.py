"""Paths and local configuration shared by the application and support tools."""

import os
from pathlib import Path

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[1]
WORKBOOK_FILENAME = "COC 2026 Filed Programme.xlsx"
load_dotenv(PROJECT_ROOT / ".env")


def workbook_path() -> Path:
    configured = os.getenv("COC_WORKBOOK_PATH")
    if configured:
        return PROJECT_ROOT / Path(configured).expanduser()
    return PROJECT_ROOT / "data" / "imports" / WORKBOOK_FILENAME
