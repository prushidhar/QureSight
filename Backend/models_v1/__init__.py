"""
================================================================================
QURESIGHT MODELS V1 PACKAGE (Lazy PEP-562 Loading)
================================================================================
Defers heavy ML/quantum pipeline imports until the attribute is actually accessed
so importing one lightweight module (e.g. cardiac_engine_v2 or ecg_signal) never
loads all 10 unrelated XGBoost/scikit-learn/PennyLane pipelines into RAM.
This keeps cloud container idle memory well below the 512 MB free-tier limit.
================================================================================
"""

from importlib import import_module
from typing import Dict, Tuple

_LAZY_EXPORTS: Dict[str, Tuple[str, str]] = {
    "cx_01_pipeline": (".cx_01_pipeline", "cx_01_pipeline"),
    "CX01ClassicalPipeline": (".cx_01_pipeline", "CX01ClassicalPipeline"),
    "transfinite_1_pipeline": (".transfinite_1_pipeline", "transfinite_1_pipeline"),
    "Transfinite1Pipeline": (".transfinite_1_pipeline", "Transfinite1Pipeline"),
    "aleph_1_pipeline": (".aleph_1_pipeline", "aleph_1_pipeline"),
    "Aleph1QpuPipeline": (".aleph_1_pipeline", "Aleph1QpuPipeline"),
    "AdaptiveModelRouter": (".adaptive_router", "AdaptiveModelRouter"),
    "hepatitis_pipeline": (".hepatitis_pipeline", "hepatitis_pipeline"),
    "HepatitisCPipeline": (".hepatitis_pipeline", "HepatitisCPipeline"),
    "heart_tabular_pipeline": (".heart_tabular_pipeline", "heart_tabular_pipeline"),
    "HeartTabularPipeline": (".heart_tabular_pipeline", "HeartTabularPipeline"),
    "cxr_transfer_pipeline": (".cxr_transfer_pipeline", "cxr_transfer_pipeline"),
    "CXRCardiomegalyQMLPipeline": (".cxr_transfer_pipeline", "CXRCardiomegalyQMLPipeline"),
    "donaire_liver_pipeline": (".donaire_liver_pipeline", "donaire_liver_pipeline"),
    "DonaireLiverQMLPipeline": (".donaire_liver_pipeline", "DonaireLiverQMLPipeline"),
    "neurological_pipeline": (".neurological_pipeline", "neurological_pipeline"),
    "NeurologicalPipeline": (".neurological_pipeline", "NeurologicalPipeline"),
    "ckd_pipeline": (".ckd_pipeline", "ckd_pipeline"),
    "ChronicKidneyPipeline": (".ckd_pipeline", "ChronicKidneyPipeline"),
}

__all__ = list(_LAZY_EXPORTS.keys())


def __getattr__(name: str):
    if name in _LAZY_EXPORTS:
        module_name, attr_name = _LAZY_EXPORTS[name]
        mod = import_module(module_name, __name__)
        val = getattr(mod, attr_name)
        globals()[name] = val
        return val
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def __dir__():
    return sorted(list(globals().keys()) + list(_LAZY_EXPORTS.keys()))
