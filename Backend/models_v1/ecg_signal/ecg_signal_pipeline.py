"""
ECG Beat Detection, Feature Extraction, and Normal-vs-Arrhythmia Classification Pipeline.

Signal workflow:
  1. Zero-phase 0.5-40 Hz bandpass filtering (`scipy.signal.butter` + `sosfiltfilt`).
  2. Automatic R-peak beat detection from the signal via NeuroKit2 (`nk.ecg_peaks`, method='neurokit').
     Note: Reference `.atr` annotations are NEVER read during beat detection or prediction.
  3. Per-recording unsupervised RR & beat-morphology feature extraction (plus template correlation
     against the recording's own median beat shape, preventing cross-record baseline bias).
  4. Scikit-learn Pipeline (`RobustScaler` + `SelectKBest` + `RandomForestClassifier`), fitted strictly
     inside training folds (zero record/patient leakage).
"""

from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import neurokit2 as nk
import numpy as np
from scipy.signal import butter, sosfiltfilt
from scipy.stats import kurtosis, skew

from models_v1.ecg_signal.mitdb_loader import map_annotation_symbol

logger = logging.getLogger("quresight.ecg.pipeline")

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
ECG_ARTIFACT_DIR = _BACKEND_ROOT / "models_v1" / "artifacts_v1" / "ecg_mitdb"
ECG_MODEL_PATH = ECG_ARTIFACT_DIR / "ecg_beat_classifier.joblib"
ECG_EVAL_REPORT_PATH = ECG_ARTIFACT_DIR / "evaluation_report.json"

MODEL_VERSION = "mitdb-rf-v1.0.0"

# Ordered deterministic feature names matching extract_beat_features output columns
FEATURE_NAMES: Tuple[str, ...] = (
    "pre_rr_sec",
    "post_rr_sec",
    "pre_rr_ratio",
    "post_rr_ratio",
    "rr_diff_ratio",
    "pre_to_post_ratio",
    "local_rr_cv",
    "local_hr_bpm",
    "r_amp_norm",
    "q_amp_norm",
    "s_amp_norm",
    "qrs_ptp_norm",
    "qrs_energy_norm",
    "qrs_width_ms",
    "st_mean_norm",
    "t_wave_amp_norm",
    "pre_r_p_amp_norm",
    "up_slope_max",
    "down_slope_min",
    "wave_skewness",
    "wave_kurtosis",
    "template_corr",
    "template_rmse",
    "template_diff_max",
    *[f"morph_bin_{i}" for i in range(12)],
)


def clean_ecg_signal(signal_mv: np.ndarray, sampling_rate: float = 360.0) -> np.ndarray:
    """Applies NaN sanitization and a 0.5-40.0 Hz 4th-order zero-phase Butterworth bandpass filter."""
    arr = np.asarray(signal_mv, dtype=np.float64)
    if arr.ndim != 1:
        arr = arr.reshape(-1)
    if arr.size == 0:
        raise ValueError("ECG signal array is empty.")

    if not np.all(np.isfinite(arr)):
        finite_mask = np.isfinite(arr)
        if not np.any(finite_mask):
            raise ValueError("ECG signal contains no finite voltage samples.")
        arr = np.interp(np.arange(arr.size), np.flatnonzero(finite_mask), arr[finite_mask])

    nyq = 0.5 * float(sampling_rate)
    low = max(0.2, 0.5) / nyq
    high = min(40.0, nyq * 0.92) / nyq
    if low < high and arr.size > 32:
        sos = butter(4, [low, high], btype="bandpass", output="sos")
        return sosfiltfilt(sos, arr)
    return arr - np.median(arr)


def detect_r_peaks(cleaned_signal: np.ndarray, sampling_rate: float = 360.0) -> np.ndarray:
    """Detects R-peak sample indices purely from ECG signal morphology using NeuroKit2."""
    fs_int = max(50, int(round(sampling_rate)))
    if cleaned_signal.size < fs_int:
        return np.array([], dtype=np.int64)

    _, info = nk.ecg_peaks(cleaned_signal, sampling_rate=fs_int, method="neurokit", correct_artifacts=False)
    peaks = np.asarray(info.get("ECG_R_Peaks", []), dtype=np.int64)
    peaks = peaks[(peaks >= 0) & (peaks < cleaned_signal.size)]
    return np.unique(np.sort(peaks))


def match_detected_beats_to_annotations(
    detected_peaks: np.ndarray,
    ref_samples: np.ndarray,
    ref_symbols: List[str],
    tolerance_samples: int = 36,
) -> Dict[str, Any]:
    """
    Matches signal-detected R-peaks to nearest PhysioNet `.atr` annotations within
    `±tolerance_samples` (`±100 ms` at 360 Hz). Used ONLY during offline training/evaluation
    and optional research ground-truth overlay comparison.
    """
    valid_refs: List[Tuple[int, int, str]] = []
    for smp, sym in zip(ref_samples.tolist(), ref_symbols):
        mapped = map_annotation_symbol(sym)
        if mapped is not None:
            valid_refs.append((int(smp), int(mapped), sym))

    if not valid_refs or detected_peaks.size == 0:
        return {
            "matched_detected_pos": np.array([], dtype=np.int64),
            "labels": np.array([], dtype=np.int64),
            "symbols": [],
            "unmatched_detected": int(detected_peaks.size),
            "missed_reference": len(valid_refs),
            "total_reference_beats": len(valid_refs),
            "detector_precision": 0.0,
            "detector_recall": 0.0,
        }

    ref_idx_arr = np.asarray([r[0] for r in valid_refs], dtype=np.int64)
    matched_det_pos: List[int] = []
    labels: List[int] = []
    symbols: List[str] = []
    used_refs = set()
    ref_ptr = 0

    for det_i, det_smp in enumerate(detected_peaks.tolist()):
        while ref_ptr < len(ref_idx_arr) - 1 and ref_idx_arr[ref_ptr + 1] <= det_smp:
            ref_ptr += 1

        candidates = [ref_ptr]
        if ref_ptr + 1 < len(ref_idx_arr):
            candidates.append(ref_ptr + 1)
        if ref_ptr - 1 >= 0:
            candidates.append(ref_ptr - 1)

        best_cand = None
        best_dist = tolerance_samples + 1
        for c in candidates:
            if c in used_refs:
                continue
            dist = abs(int(ref_idx_arr[c]) - int(det_smp))
            if dist <= tolerance_samples and dist < best_dist:
                best_dist = dist
                best_cand = c

        if best_cand is not None:
            used_refs.add(best_cand)
            matched_det_pos.append(det_i)
            labels.append(valid_refs[best_cand][1])
            symbols.append(valid_refs[best_cand][2])

    n_matched = len(matched_det_pos)
    precision = n_matched / max(1, int(detected_peaks.size))
    recall = n_matched / max(1, len(valid_refs))

    return {
        "matched_detected_pos": np.asarray(matched_det_pos, dtype=np.int64),
        "labels": np.asarray(labels, dtype=np.int64),
        "symbols": symbols,
        "unmatched_detected": int(detected_peaks.size) - n_matched,
        "missed_reference": len(valid_refs) - n_matched,
        "total_reference_beats": len(valid_refs),
        "detector_precision": round(float(precision), 4),
        "detector_recall": round(float(recall), 4),
    }


def extract_beat_features(
    cleaned_signal: np.ndarray,
    r_peaks: np.ndarray,
    sampling_rate: float = 360.0,
) -> np.ndarray:
    """
    Computes label-free, per-recording normalized beat rhythm and morphology features
    for each detected R-peak `(N_beats, 36)`.
    """
    n_peaks = int(r_peaks.size)
    if n_peaks == 0:
        return np.empty((0, len(FEATURE_NAMES)), dtype=np.float64)

    fs = float(sampling_rate)
    pre_samples = int(round(0.25 * fs))   # 90 samples @ 360 Hz
    post_samples = int(round(0.40 * fs))  # 144 samples @ 360 Hz
    win_len = pre_samples + post_samples

    # Padded view prevents boundary truncation errors on edge beats
    padded = np.pad(cleaned_signal, (pre_samples, post_samples), mode="edge")
    # Global recording scale using robust IQR so amplitude normalizes cleanly across leads/patients
    q75, q25 = np.percentile(cleaned_signal, [75, 25])
    sig_scale = float(max(q75 - q25, np.std(cleaned_signal), 1e-3))

    beat_windows = np.empty((n_peaks, win_len), dtype=np.float64)
    for idx, pk in enumerate(r_peaks.tolist()):
        start = pk  # already shifted by pre_samples due to left padding
        seg = padded[start : start + win_len]
        edge_baseline = 0.5 * (np.median(seg[: max(8, pre_samples // 4)]) + np.median(seg[-max(8, post_samples // 5) :]))
        beat_windows[idx] = (seg - edge_baseline) / sig_scale

    # Unsupervised median template within this recording/segment (zero label leakage)
    median_template = np.median(beat_windows, axis=0)
    template_std = float(max(np.std(median_template), 1e-6))

    # RR intervals (seconds)
    rr_intervals = np.diff(r_peaks.astype(np.float64)) / fs
    if rr_intervals.size == 0:
        med_rr = 0.80
        pre_rrs = np.full(n_peaks, med_rr, dtype=np.float64)
        post_rrs = np.full(n_peaks, med_rr, dtype=np.float64)
    else:
        clipped_rr = np.clip(rr_intervals, 0.20, 2.50)
        med_rr = float(np.median(clipped_rr))
        pre_rrs = np.empty(n_peaks, dtype=np.float64)
        post_rrs = np.empty(n_peaks, dtype=np.float64)
        pre_rrs[0] = clipped_rr[0] if clipped_rr.size > 0 else med_rr
        pre_rrs[1:] = clipped_rr
        post_rrs[:-1] = clipped_rr
        post_rrs[-1] = clipped_rr[-1] if clipped_rr.size > 0 else med_rr

    med_rr = max(med_rr, 0.25)

    # Sample sub-windows inside [0 .. win_len] centered at `pre_samples`
    idx_q_start = max(0, pre_samples - int(round(0.06 * fs)))
    idx_s_end = min(win_len, pre_samples + int(round(0.08 * fs)))
    idx_p_start = max(0, pre_samples - int(round(0.20 * fs)))
    idx_p_end = max(idx_p_start + 1, pre_samples - int(round(0.05 * fs)))
    idx_st_start = min(win_len - 1, pre_samples + int(round(0.06 * fs)))
    idx_st_end = min(win_len, pre_samples + int(round(0.16 * fs)))
    idx_t_start = min(win_len - 1, pre_samples + int(round(0.14 * fs)))
    idx_t_end = min(win_len, pre_samples + int(round(0.38 * fs)))
    idx_qrs_a = max(0, pre_samples - int(round(0.08 * fs)))
    idx_qrs_b = min(win_len, pre_samples + int(round(0.08 * fs)))
    bin_slice_start = max(0, pre_samples - int(round(0.12 * fs)))
    bin_slice_end = min(win_len, pre_samples + int(round(0.24 * fs)))

    features = np.zeros((n_peaks, len(FEATURE_NAMES)), dtype=np.float64)
    for i in range(n_peaks):
        w = beat_windows[i]
        pre_rr = float(pre_rrs[i])
        post_rr = float(post_rrs[i])

        # Local RR variability over +/- 4 neighbor beats
        lo = max(0, i - 4)
        hi = min(n_peaks, i + 5)
        local_rrs = pre_rrs[lo:hi]
        local_mean = float(max(np.mean(local_rrs), 0.25))
        local_cv = float(np.std(local_rrs) / local_mean)
        local_hr = float(np.clip(60.0 / float(max(np.median(local_rrs), 0.25)), 25.0, 240.0))

        r_amp = float(w[pre_samples])
        q_amp = float(np.min(w[idx_q_start : pre_samples + 1]))
        s_amp = float(np.min(w[pre_samples : idx_s_end]))
        qrs_seg = w[idx_qrs_a:idx_qrs_b]
        qrs_ptp = float(np.max(qrs_seg) - np.min(qrs_seg))
        qrs_energy = float(np.mean(qrs_seg ** 2))

        half_lvl = max(abs(r_amp) * 0.45, 0.25)
        above = np.flatnonzero(np.abs(qrs_seg) >= half_lvl)
        qrs_width_ms = float((above[-1] - above[0] + 1) * (1000.0 / fs)) if above.size > 0 else 40.0

        st_mean = float(np.mean(w[idx_st_start:idx_st_end])) if idx_st_end > idx_st_start else 0.0
        t_seg = w[idx_t_start:idx_t_end]
        t_wave_amp = float(t_seg[np.argmax(np.abs(t_seg))]) if t_seg.size > 0 else 0.0
        p_seg = w[idx_p_start:idx_p_end]
        pre_r_p = float(np.max(p_seg)) if p_seg.size > 0 else 0.0

        dw = np.diff(qrs_seg) * fs if qrs_seg.size > 1 else np.array([0.0])
        up_slope = float(np.max(dw))
        down_slope = float(np.min(dw))

        w_skew = float(skew(w, bias=False)) if np.std(w) > 1e-8 else 0.0
        w_kurt = float(kurtosis(w, bias=False)) if np.std(w) > 1e-8 else 0.0

        w_std = float(np.std(w))
        if w_std > 1e-6:
            corr = float(np.mean(((w - np.mean(w)) / w_std) * ((median_template - np.mean(median_template)) / template_std)))
            corr = float(np.clip(corr, -1.0, 1.0))
        else:
            corr = 0.0
        t_rmse = float(np.sqrt(np.mean((w - median_template) ** 2)))
        t_diff_max = float(np.max(np.abs(w - median_template)))

        # 12 deterministic morphology bins around QRS-T complex
        morph_seg = w[bin_slice_start:bin_slice_end]
        morph_bins = [float(np.mean(chunk)) for chunk in np.array_split(morph_seg, 12)]

        row = [
            pre_rr,
            post_rr,
            pre_rr / med_rr,
            post_rr / med_rr,
            (post_rr - pre_rr) / med_rr,
            float(np.clip(pre_rr / max(post_rr, 0.2), 0.1, 8.0)),
            local_cv,
            local_hr,
            r_amp,
            q_amp,
            s_amp,
            qrs_ptp,
            qrs_energy,
            qrs_width_ms,
            st_mean,
            t_wave_amp,
            pre_r_p,
            up_slope,
            down_slope,
            w_skew,
            w_kurt,
            corr,
            t_rmse,
            t_diff_max,
            *morph_bins,
        ]
        features[i] = np.nan_to_num(row, nan=0.0, posinf=10.0, neginf=-10.0)

    return features


class EcgSignalClassifier:
    """Loads the trained MIT-BIH beat classifier and runs real end-to-end inference."""

    def __init__(self, model_path: Optional[Path] = None, report_path: Optional[Path] = None):
        self.model_path = Path(model_path) if model_path is not None else ECG_MODEL_PATH
        self.report_path = Path(report_path) if report_path is not None else ECG_EVAL_REPORT_PATH
        self.pipeline = None
        self.evaluation_report: Optional[Dict[str, Any]] = None
        self._load_artifacts()

    def _load_artifacts(self) -> None:
        if self.model_path.exists():
            self.pipeline = joblib.load(self.model_path)
        if self.report_path.exists():
            with open(self.report_path, "r", encoding="utf-8") as f:
                self.evaluation_report = json.load(f)

    @property
    def is_ready(self) -> bool:
        return self.pipeline is not None

    def analyze_signal(
        self,
        signal_mv: np.ndarray,
        sampling_rate: float = 360.0,
        record_id: str = "uploaded",
        lead_name: str = "MLII",
        window_start_sec: float = 0.0,
        reference_annotations: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """
        Detects beats using NeuroKit2 and classifies Normal vs Arrhythmia beats using the
        reproducible scikit-learn classifier trained on record-disjoint MIT-BIH folds.
        """
        if not self.is_ready:
            raise RuntimeError(
                f"Trained MIT-BIH classifier artifact not found at {self.model_path}. "
                "Run `python Backend/scripts/train_ecg_mitdb.py` first."
            )

        t_start = time.perf_counter()
        cleaned = clean_ecg_signal(signal_mv, sampling_rate=sampling_rate)
        r_peaks = detect_r_peaks(cleaned, sampling_rate=sampling_rate)
        t_peaks = time.perf_counter()
        feats = extract_beat_features(cleaned, r_peaks, sampling_rate=sampling_rate)

        detected_beats: List[Dict[str, Any]] = []
        normal_beats = 0
        abnormal_beats = 0

        if feats.shape[0] > 0:
            probs = self.pipeline.predict_proba(feats)
            classes = list(self.pipeline.classes_)
            arrh_col = classes.index(1) if 1 in classes else (1 if probs.shape[1] > 1 else 0)
            arrh_probs = probs[:, arrh_col]
            preds = (arrh_probs >= 0.50).astype(int)

            for idx, (smp_idx, pred_cls, p_arrh) in enumerate(zip(r_peaks.tolist(), preds.tolist(), arrh_probs.tolist())):
                is_abn = int(pred_cls) == 1
                if is_abn:
                    abnormal_beats += 1
                else:
                    normal_beats += 1
                time_sec = float(window_start_sec) + float(smp_idx / sampling_rate)
                detected_beats.append(
                    {
                        "beat_index": idx + 1,
                        "sample_idx": int(smp_idx),
                        "time_sec": round(time_sec, 4),
                        "amplitude_mv": round(float(signal_mv[smp_idx]), 4),
                        "filtered_mv": round(float(cleaned[smp_idx]), 4),
                        "prediction": "Arrhythmia" if is_abn else "Normal",
                        "is_abnormal": is_abn,
                        "arrhythmia_probability": round(float(p_arrh), 4),
                        "normal_probability": round(float(1.0 - p_arrh), 4),
                    }
                )

        t_end = time.perf_counter()
        beat_detection_ms = round((t_peaks - t_start) * 1000.0, 2)
        classification_ms = round((t_end - t_peaks) * 1000.0, 2)
        inference_latency_ms = round((t_end - t_start) * 1000.0, 2)

        total_beats = len(detected_beats)
        abnormal_burden_pct = round((abnormal_beats / total_beats) * 100.0, 1) if total_beats > 0 else 0.0
        if r_peaks.size >= 2:
            rr_sec = np.diff(r_peaks.astype(np.float64)) / float(sampling_rate)
            med_rr = float(np.median(np.clip(rr_sec, 0.25, 2.5)))
            hr_bpm = round(60.0 / med_rr, 1)
        else:
            hr_bpm = 0.0

        # Record-level summary decision: >= 15% abnormal beat burden OR >= 2 abnormal beats in short strip
        is_arrhythmia_record = abnormal_beats >= 2 or abnormal_burden_pct >= 15.0
        max_arrh_prob = max((b["arrhythmia_probability"] for b in detected_beats), default=0.05)
        mean_arrh_prob = float(np.mean([b["arrhythmia_probability"] for b in detected_beats])) if detected_beats else 0.05
        record_risk_score = round(min(99.0, max(mean_arrh_prob * 100.0, (abnormal_burden_pct * 0.85) + (max_arrh_prob * 15.0))), 1)
        if not is_arrhythmia_record and abnormal_beats == 0:
            record_risk_score = round(min(record_risk_score, 35.0), 1)

        confidence_pct = round(max(50.0, min(99.5, max(mean_arrh_prob, 1.0 - mean_arrh_prob) * 100.0)), 1)

        eval_summary = None
        if self.evaluation_report:
            ho = self.evaluation_report.get("held_out_evaluation", {})
            eval_summary = {
                "model_version": self.evaluation_report.get("model_version", MODEL_VERSION),
                "dataset": self.evaluation_report.get("dataset_name"),
                "held_out_accuracy_pct": ho.get("accuracy_pct"),
                "held_out_f1_macro": ho.get("macro_f1"),
                "held_out_records": self.evaluation_report.get("split", {}).get("test_records", []),
                "split_protocol": self.evaluation_report.get("split", {}).get("protocol"),
            }

        # Downsample display series slightly only if > 6000 points, otherwise preserve exact 360 Hz waveform
        step = 1 if len(signal_mv) <= 5400 else int(np.ceil(len(signal_mv) / 5400))
        timestamps = [round(float(window_start_sec) + float(i / sampling_rate), 4) for i in range(0, len(signal_mv), step)]
        amplitudes = [round(float(signal_mv[i]), 4) for i in range(0, len(signal_mv), step)]
        cleaned_amplitudes = [round(float(cleaned[i]), 4) for i in range(0, len(cleaned), step)]

        return {
            "success": True,
            "is_research_demo": True,
            "research_disclaimer": (
                "Research and demonstration output trained on PhysioNet MIT-BIH Arrhythmia Database (360 Hz, single-lead). "
                "NOT a cleared medical device or clinical diagnosis; confirm all findings with a board-certified cardiologist."
            ),
            "limitation_statement": (
                "Single-lead (MLII) 360 Hz AAMI Normal-vs-Arrhythmia beat classifier; does not detect acute ST-elevation "
                "myocardial infarction localization, paced rhythms, or non-ECG lead artifacts."
            ),
            "record_id": str(record_id),
            "lead_name": lead_name,
            "sampling_rate_hz": float(sampling_rate),
            "duration_sec": round(float(len(signal_mv) / sampling_rate), 3),
            "window_start_sec": round(float(window_start_sec), 3),
            "prediction": {
                "predicted_rhythm": "Arrhythmia Beats Detected" if is_arrhythmia_record else "Normal Sinus Rhythm",
                "is_abnormal": is_arrhythmia_record,
                "risk_score": record_risk_score,
                "confidence_pct": confidence_pct,
                "mean_arrhythmia_probability": round(mean_arrh_prob, 4),
            },
            "beat_counts": {
                "total_beats": total_beats,
                "normal_beats": normal_beats,
                "abnormal_beats": abnormal_beats,
                "abnormal_burden_pct": abnormal_burden_pct,
                "heart_rate_bpm": hr_bpm,
            },
            "waveform": {
                "timestamps_sec": timestamps,
                "amplitude_mv": amplitudes,
                "filtered_mv": cleaned_amplitudes,
                "sample_count": len(amplitudes),
            },
            "detected_beats": detected_beats,
            "reference_annotations": reference_annotations or [],
            "model_version": MODEL_VERSION,
            "inference_latency_ms": inference_latency_ms,
            "beat_detection_ms": beat_detection_ms,
            "classification_ms": classification_ms,
            "classifier_metrics": eval_summary,
        }


_classifier_singleton: Optional[EcgSignalClassifier] = None


def get_ecg_signal_classifier(force_reload: bool = False) -> EcgSignalClassifier:
    global _classifier_singleton
    if force_reload or _classifier_singleton is None:
        _classifier_singleton = EcgSignalClassifier()
    return _classifier_singleton
