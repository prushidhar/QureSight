"""
Download and verify the curated PhysioNet MIT-BIH Arrhythmia Database subset.

Usage:
  cd Backend
  .\\.venv\\Scripts\\python.exe scripts/download_mitdb.py
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from models_v1.ecg_signal.mitdb_loader import (  # noqa: E402
    ALL_CURATED_RECORDS,
    DEFAULT_CACHE_DIR,
    download_mitdb_subset,
    get_cached_records,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Download PhysioNet MIT-BIH Arrhythmia Database subset.")
    parser.add_argument(
        "--records",
        nargs="+",
        default=list(ALL_CURATED_RECORDS),
        help="MIT-BIH record IDs to cache (default: 24-record curated cohort).",
    )
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=DEFAULT_CACHE_DIR,
        help="Local cache folder for WFDB .hea/.dat/.atr files (gitignored).",
    )
    args = parser.parse_args()

    print(f"[QureSight MIT-BIH] Caching {len(args.records)} PhysioNet mitdb v1.0.0 records to {args.cache_dir} ...")
    download_mitdb_subset(records=args.records, cache_dir=args.cache_dir)
    cached = get_cached_records(cache_dir=args.cache_dir, candidate_records=args.records)
    print(f"[QureSight MIT-BIH] Verified {len(cached)}/{len(args.records)} records ready: {', '.join(cached)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
