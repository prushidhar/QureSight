"""
PhysioNet MIT-BIH Arrhythmia Database (mitdb v1.0.0) Reproducible Loader.

Provenance & Licensing:
  - Dataset: MIT-BIH Arrhythmia Database (https://physionet.org/content/mitdb/1.0.0/)
  - Sampling Rate: 360 Hz, 11-bit resolution over 10 mV range (~5 uV/bit)
  - Lead Convention: Primary modified limb lead II ('MLII') with fallback to channel 0
  - License: Open Data Commons Attribution License v1.0 (ODC-By 1.0)
  - Exclusion: Paced records (102, 104, 107, 217) are excluded per AAMI EC57 guidelines.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

import numpy as np
import wfdb

logger = logging.getLogger("quresight.ecg.mitdb_loader")

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CACHE_DIR = _BACKEND_ROOT / "data" / "physionet" / "mitdb"
PHYSIONET_DB_NAME = "mitdb"
EXPECTED_SAMPLING_RATE_HZ = 360.0

# Record-disjoint de Chazal-inspired non-paced subset covering Normal Sinus + SVEB/VEB/Fusion
TRAIN_RECORDS: Tuple[str, ...] = (
    "100",
    "101",
    "105",
    "106",
    "108",
    "113",
    "115",
    "118",
    "119",
    "200",
    "205",
    "209",
    "210",
    "215",
    "221",
    "230",
)

TEST_RECORDS: Tuple[str, ...] = (
    "103",
    "116",
    "117",
    "202",
    "213",
    "223",
    "233",
    "234",
)

ALL_CURATED_RECORDS: Tuple[str, ...] = TRAIN_RECORDS + TEST_RECORDS

MITDB_RECORD_DESCRIPTIONS: Dict[str, str] = {
    "100": "Normal sinus rhythm with occasional premature atrial & ventricular beats",
    "101": "Normal sinus rhythm with occasional atrial premature beats",
    "103": "Normal sinus rhythm (held-out benchmark cohort)",
    "105": "Normal sinus rhythm with frequent PVCs and baseline noise episodes",
    "106": "Ventricular bigeminy / trigeminy alternating with normal sinus rhythm",
    "108": "Normal sinus rhythm with junctional/atrial escape and baseline wander",
    "113": "Normal sinus rhythm with sinus arrhythmia",
    "115": "Normal sinus rhythm (clean baseline)",
    "116": "Normal sinus rhythm with frequent ventricular premature contractions",
    "117": "Normal sinus rhythm (held-out normal cohort)",
    "118": "Right bundle branch block (AAMI Normal) with atrial premature contractions",
    "119": "Ventricular bigeminy / trigeminy episodes (frequent PVCs)",
    "200": "Ventricular bigeminy, couplets, and runs of ventricular tachycardia",
    "202": "Atrial fibrillation / atrial flutter episodes with supraventricular beats",
    "205": "Ventricular tachycardia and fusion beats in sinus rhythm",
    "209": "Supraventricular tachycardia and premature atrial beats",
    "210": "Atrial fibrillation / flutter with multiform PVCs",
    "213": "Frequent fusion and multiform ventricular beats (held-out arrhythmia)",
    "215": "Frequent premature ventricular contractions and couplets",
    "221": "Atrial fibrillation with frequent ventricular ectopy",
    "223": "Ventricular bigeminy and tachycardia episodes (held-out arrhythmia)",
    "230": "Pre-excitation / WPW alternating with normal sinus rhythm",
    "233": "Frequent PVCs and fusion beats in sinus rhythm (held-out arrhythmia)",
    "234": "Sinus rhythm with junctional tachycardia episodes (held-out cohort)",
}

# Standard AAMI EC57 binary beat label mapping
AAMI_NORMAL_SYMBOLS = frozenset({"N", "L", "R", "e", "j"})
AAMI_ARRHYTHMIA_SYMBOLS = frozenset({"A", "a", "J", "S", "V", "E", "F"})


class DatasetNotAvailableError(RuntimeError):
    """Raised when MIT-BIH PhysioNet records are neither cached locally nor downloadable."""


def map_annotation_symbol(symbol: str) -> Optional[int]:
    """
    Maps a PhysioNet MIT-BIH `.atr` beat symbol to binary AAMI EC57 target:
      - 0: Normal (N, L, R, e, j)
      - 1: Arrhythmia / Ectopic (A, a, J, S, V, E, F)
      - None: Non-beat marker (+, ~, |, ", etc.) or unmapped/paced symbol (Q, /, f)
    """
    if symbol in AAMI_NORMAL_SYMBOLS:
        return 0
    if symbol in AAMI_ARRHYTHMIA_SYMBOLS:
        return 1
    return None


def _record_files_present(record_id: str, cache_dir: Path) -> bool:
    return all((cache_dir / f"{record_id}{ext}").exists() for ext in (".hea", ".dat", ".atr"))


def get_cached_records(
    cache_dir: Optional[Path] = None,
    candidate_records: Iterable[str] = ALL_CURATED_RECORDS,
) -> List[str]:
    """Returns sorted record IDs currently cached with .hea, .dat, and .atr files."""
    target_dir = Path(cache_dir) if cache_dir is not None else DEFAULT_CACHE_DIR
    if not target_dir.exists():
        return []
    return [rid for rid in candidate_records if _record_files_present(rid, target_dir)]


def download_mitdb_subset(
    records: Iterable[str] = ALL_CURATED_RECORDS,
    cache_dir: Optional[Path] = None,
) -> Path:
    """
    Downloads specific MIT-BIH `.hea`, `.dat`, `.atr` record files directly from PhysioNet
    using WFDB and caches them locally in `cache_dir` (which is gitignored).
    """
    target_dir = Path(cache_dir) if cache_dir is not None else DEFAULT_CACHE_DIR
    target_dir.mkdir(parents=True, exist_ok=True)

    missing_files: List[str] = []
    for rid in records:
        if not _record_files_present(rid, target_dir):
            missing_files.extend([f"{rid}.hea", f"{rid}.dat", f"{rid}.atr"])

    if not missing_files:
        return target_dir

    try:
        wfdb.dl_files(PHYSIONET_DB_NAME, dl_dir=str(target_dir), files=missing_files)
    except Exception as exc:
        raise DatasetNotAvailableError(
            f"Unable to download MIT-BIH records from PhysioNet ({exc}). "
            f"Ensure internet access or populate {target_dir} using `python scripts/download_mitdb.py`."
        ) from exc

    still_missing = [rid for rid in records if not _record_files_present(rid, target_dir)]
    if still_missing:
        raise DatasetNotAvailableError(
            f"MIT-BIH download incomplete; missing records: {still_missing} in {target_dir}."
        )
    return target_dir


@dataclass(frozen=True)
class MitdbRecordData:
    record_id: str
    signal_mv: np.ndarray
    sampling_rate_hz: float
    lead_name: str
    duration_sec: float
    ref_samples: np.ndarray
    ref_symbols: List[str]


def _pick_primary_lead(sig_names: List[str]) -> Tuple[int, str]:
    for idx, name in enumerate(sig_names):
        if str(name).strip().upper() == "MLII":
            return idx, "MLII"
    return 0, str(sig_names[0]) if sig_names else "Lead-0"


def load_mitdb_record(
    record_id: str,
    cache_dir: Optional[Path] = None,
    download_if_missing: bool = False,
) -> MitdbRecordData:
    """
    Loads a single MIT-BIH PhysioNet record and its `.atr` annotations from local WFDB cache.
    Raises DatasetNotAvailableError cleanly if missing and offline/unavailable.
    """
    rid = str(record_id).strip()
    if rid not in ALL_CURATED_RECORDS:
        raise ValueError(
            f"Record '{rid}' is not in the curated non-paced MIT-BIH cohort ({ALL_CURATED_RECORDS})."
        )

    target_dir = Path(cache_dir) if cache_dir is not None else DEFAULT_CACHE_DIR
    if not _record_files_present(rid, target_dir):
        if download_if_missing:
            download_mitdb_subset([rid], cache_dir=target_dir)
        else:
            raise DatasetNotAvailableError(
                f"MIT-BIH record '{rid}' is not cached in {target_dir}. "
                "Run `python Backend/scripts/download_mitdb.py` (or enable on-demand download)."
            )

    record_base = str(target_dir / rid)
    record = wfdb.rdrecord(record_base)
    annotation = wfdb.rdann(record_base, "atr")

    sig_names = list(record.sig_name or [])
    lead_idx, lead_name = _pick_primary_lead(sig_names)
    p_signal = np.asarray(record.p_signal[:, lead_idx], dtype=np.float64)
    fs = float(record.fs)
    duration_sec = float(len(p_signal) / fs)

    ref_samples = np.asarray(annotation.sample, dtype=np.int64)
    ref_symbols = [str(sym) for sym in annotation.symbol]

    return MitdbRecordData(
        record_id=rid,
        signal_mv=p_signal,
        sampling_rate_hz=fs,
        lead_name=lead_name,
        duration_sec=duration_sec,
        ref_samples=ref_samples,
        ref_symbols=ref_symbols,
    )


def load_mitdb_segment(
    record_id: str,
    start_sec: float = 0.0,
    duration_sec: float = 12.0,
    cache_dir: Optional[Path] = None,
    download_if_missing: bool = False,
) -> Dict[str, object]:
    """
    Loads a time-bounded window `[start_sec, start_sec + duration_sec]` from a real MIT-BIH record
    together with the reference `.atr` beat annotations strictly inside that window.
    """
    rec = load_mitdb_record(record_id, cache_dir=cache_dir, download_if_missing=download_if_missing)
    fs = rec.sampling_rate_hz
    total_samples = len(rec.signal_mv)
    start_idx = max(0, min(total_samples - int(2 * fs), int(round(start_sec * fs))))
    end_idx = min(total_samples, start_idx + max(int(2 * fs), int(round(duration_sec * fs))))

    segment_mv = rec.signal_mv[start_idx:end_idx]
    timestamps_sec = (np.arange(start_idx, end_idx, dtype=np.float64)) / fs

    ref_annotations: List[Dict[str, object]] = []
    for smp, sym in zip(rec.ref_samples.tolist(), rec.ref_symbols):
        if start_idx <= smp < end_idx:
            mapped = map_annotation_symbol(sym)
            if mapped is not None:
                rel_idx = smp - start_idx
                ref_annotations.append(
                    {
                        "sample_idx": int(rel_idx),
                        "abs_sample_idx": int(smp),
                        "time_sec": round(float(smp / fs), 4),
                        "amplitude_mv": round(float(segment_mv[rel_idx]), 4),
                        "symbol": sym,
                        "aami_label": "Arrhythmia" if mapped == 1 else "Normal",
                        "label_id": int(mapped),
                    }
                )

    return {
        "record_id": rec.record_id,
        "dataset": "PhysioNet MIT-BIH Arrhythmia Database (mitdb v1.0.0)",
        "license": "ODC-By 1.0",
        "description": MITDB_RECORD_DESCRIPTIONS.get(rec.record_id, "PhysioNet MIT-BIH ECG recording"),
        "sampling_rate_hz": fs,
        "lead_name": rec.lead_name,
        "total_duration_sec": round(rec.duration_sec, 2),
        "window_start_sec": round(float(start_idx / fs), 3),
        "window_end_sec": round(float(end_idx / fs), 3),
        "window_duration_sec": round(float((end_idx - start_idx) / fs), 3),
        "timestamps_sec": timestamps_sec,
        "signal_mv": segment_mv,
        "reference_annotations": ref_annotations,
    }
