import os
from dataclasses import dataclass


@dataclass(frozen=True)
class ModelInfo:
    name: str
    ram_gb: float
    speed_factor: float  # multiplier vs. audio duration
    role: str


# Speed factors = processing time / audio duration on the ProDesk (int8, 4
# threads, VAD on). small, medium and large-v3-turbo are averages of real
# jobs measured on 2026-12-14 (2, 31 and 4 jobs); tiny, base and large-v3
# are scaled from those, not measured yet.
MODEL_CATALOG: list[ModelInfo] = [
    ModelInfo(name="tiny", ram_gb=0.5, speed_factor=0.05, role="borradores, pruebas"),
    ModelInfo(name="base", ram_gb=0.7, speed_factor=0.08, role="notas de voz cortas"),
    ModelInfo(name="small", ram_gb=1.2, speed_factor=0.17, role="defecto rápido"),
    ModelInfo(name="medium", ram_gb=2.5, speed_factor=0.51, role="calidad media"),
    ModelInfo(name="large-v3-turbo", ram_gb=1.8, speed_factor=0.69, role="defecto de calidad"),
    ModelInfo(name="large-v3", ram_gb=3.5, speed_factor=1.5, role="máxima calidad, audio difícil"),
]


def get_enabled_models() -> list[ModelInfo]:
    disabled = {
        name.strip()
        for name in os.environ.get("WHISPER_DISABLED_MODELS", "").split(",")
        if name.strip()
    }
    return [m for m in MODEL_CATALOG if m.name not in disabled]
