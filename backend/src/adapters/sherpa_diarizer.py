"""Speaker diarization with sherpa-onnx, CPU-only, no PyTorch, no HF token.

Uses the same two models as pyannote 3.1 (pyannote/segmentation-3.0 and
WeSpeaker ResNet34-LM), exported to ONNX by the sherpa-onnx project and
downloaded from its GitHub releases on first use into the model_weights
volume (~33 MB total).

sherpa-onnx's own threshold clustering badly over-counts speakers on real
recordings (measured on this server: 9-70 "speakers" in a 2-person call
depending on the threshold), so it's only used to cut the audio into
single-speaker turns. When the number of speakers is unknown, those turns
are re-clustered here: one embedding per sherpa cluster, then agglomerative
clustering of those embeddings with the speaker count picked by silhouette.
"""

import logging
import os
import tarfile
import tempfile
import urllib.request
import wave
from pathlib import Path
from typing import Callable

import numpy as np

from domain.ports import SpeakerTurn

logger = logging.getLogger("cadence.diarizer")

_RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
SEGMENTATION_URL = f"{_RELEASES}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2"
# (sic: "recongition" is the actual release tag name upstream)
EMBEDDING_URL = f"{_RELEASES}/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx"

SAMPLE_RATE = 16000
MAX_AUTO_SPEAKERS = 8
# Below this the voices are treated as one person (cosine silhouette).
MIN_SILHOUETTE = 0.08
# Same-speaker cosine similarity for WeSpeaker embeddings is typically well
# above this; used only to decide k=1 vs k>=2 when silhouette is undefined.
SAME_SPEAKER_COSINE = 0.45
# Seconds of a cluster's speech used for its embedding.
EMBEDDING_AUDIO_SECONDS = 30.0
MIN_CLUSTER_SECONDS = 2.0


def _download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=dest.parent, suffix=".part")
    os.close(fd)
    try:
        logger.info("downloading %s", url)
        urllib.request.urlretrieve(url, tmp)
        os.replace(tmp, dest)
    finally:
        Path(tmp).unlink(missing_ok=True)


def ensure_models(root: Path) -> tuple[Path, Path]:
    seg = root / "sherpa-onnx-pyannote-segmentation-3-0" / "model.onnx"
    emb = root / "wespeaker_en_voxceleb_resnet34_LM.onnx"
    if not seg.is_file():
        archive = root / "segmentation.tar.bz2"
        _download(SEGMENTATION_URL, archive)
        with tarfile.open(archive) as tar:
            tar.extractall(root, filter="data")
        archive.unlink(missing_ok=True)
    if not emb.is_file():
        _download(EMBEDDING_URL, emb)
    return seg, emb


def read_wav_16k_mono(path: Path) -> np.ndarray:
    with wave.open(str(path)) as w:
        if w.getframerate() != SAMPLE_RATE or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("diarization expects 16 kHz mono 16-bit WAV (see normalize_to_wav)")
        frames = w.readframes(w.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def _cosine_matrix(x: np.ndarray) -> np.ndarray:
    x = x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9)
    return x @ x.T


def _agglomerate_levels(sim: np.ndarray, weights: np.ndarray, k_max: int) -> dict[int, np.ndarray]:
    """Average-linkage agglomerative clustering (duration-weighted), run
    once from n clusters down to 1, recording the labels at each k <= k_max."""
    n = len(sim)
    members = {i: [i] for i in range(n)}
    # weighted sum of similarities between current clusters
    wsim = sim * np.outer(weights, weights)
    wsum = {i: weights[i] for i in range(n)}
    pair_sum = {(a, b): wsim[a, b] for a in range(n) for b in range(a + 1, n)}
    levels: dict[int, np.ndarray] = {}

    def snapshot():
        labels = np.empty(n, dtype=int)
        for new_label, ms in enumerate(members.values()):
            labels[ms] = new_label
        levels[len(members)] = labels

    if n <= k_max:
        snapshot()
    while len(members) > 1:
        (a, b) = max(pair_sum, key=lambda p: pair_sum[p] / (wsum[p[0]] * wsum[p[1]]))
        members[a] += members.pop(b)
        for c in list(members):
            if c == a:
                continue
            key_ac = (min(a, c), max(a, c))
            key_bc = (min(b, c), max(b, c))
            pair_sum[key_ac] = pair_sum[key_ac] + pair_sum.pop(key_bc)
        pair_sum.pop((min(a, b), max(a, b)))
        wsum[a] += wsum.pop(b)
        if len(members) <= k_max:
            snapshot()
    return levels


def _silhouette(sim: np.ndarray, labels: np.ndarray, weights: np.ndarray) -> float:
    dist = 1.0 - sim
    uniq = np.unique(labels)
    if len(uniq) < 2:
        return -1.0
    scores = []
    for i in range(len(labels)):
        own = labels == labels[i]
        own_others = own.copy()
        own_others[i] = False
        if not own_others.any():
            scores.append(0.0)
            continue
        a = np.average(dist[i, own_others], weights=weights[own_others])
        b = min(
            np.average(dist[i, labels == l], weights=weights[labels == l])
            for l in uniq if l != labels[i]
        )
        scores.append((b - a) / max(a, b, 1e-9))
    return float(np.average(scores, weights=weights))


def choose_clusters(embeddings: np.ndarray, weights: np.ndarray) -> np.ndarray:
    """Estimates the number of speakers and clusters the embeddings."""
    n = len(embeddings)
    if n == 1:
        return np.zeros(1, dtype=int)
    sim = _cosine_matrix(embeddings)
    levels = _agglomerate_levels(sim, weights, MAX_AUTO_SPEAKERS)
    best_labels, best_score = None, -np.inf
    for k in range(2, min(MAX_AUTO_SPEAKERS, n) + 1):
        labels = levels[k]
        score = _silhouette(sim, labels, weights)
        if score > best_score:
            best_labels, best_score = labels, score
    # One person talking (a voice memo) has no real cluster structure.
    off_diag = sim[~np.eye(n, dtype=bool)]
    if best_score < MIN_SILHOUETTE or (n > 1 and np.average(off_diag) > SAME_SPEAKER_COSINE + 0.25):
        return np.zeros(n, dtype=int)
    return best_labels


class SherpaDiarizer:
    def __init__(self, models_dir: str | Path, num_threads: int = 4):
        self._models_dir = Path(models_dir)
        self._num_threads = num_threads

    def diarize(
        self,
        path: Path,
        *,
        num_speakers: int | None = None,
        on_progress: Callable[[float], None] | None = None,
    ) -> list[SpeakerTurn]:
        import sherpa_onnx  # heavy native module, imported only in the worker

        seg_model, emb_model = ensure_models(self._models_dir)
        audio = read_wav_16k_mono(path)

        config = sherpa_onnx.OfflineSpeakerDiarizationConfig(
            segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
                pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(
                    model=str(seg_model)
                ),
                num_threads=self._num_threads,
            ),
            embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(
                model=str(emb_model), num_threads=self._num_threads
            ),
            clustering=sherpa_onnx.FastClusteringConfig(
                # Known count: let sherpa cluster to exactly that. Unknown:
                # over-segment on purpose (low threshold → pure clusters)
                # and re-cluster below.
                num_clusters=num_speakers if num_speakers else -1,
                threshold=0.5,
            ),
            min_duration_on=0.3,
            min_duration_off=0.5,
        )
        if not config.validate():
            raise RuntimeError("configuración de diarización inválida")
        sd = sherpa_onnx.OfflineSpeakerDiarization(config)

        def _cb(done: int, total: int) -> int:
            if on_progress and total:
                on_progress(0.8 * done / total)
            return 0

        result = sd.process(audio, callback=_cb).sort_by_start_time()
        turns = [SpeakerTurn(r.start, r.end, str(r.speaker)) for r in result]
        if num_speakers or not turns:
            return turns

        merged = self._recluster(audio, turns, emb_model, sherpa_onnx)
        if on_progress:
            on_progress(1.0)
        return merged

    def _recluster(self, audio, turns, emb_model, sherpa_onnx) -> list[SpeakerTurn]:
        extractor = sherpa_onnx.SpeakerEmbeddingExtractor(
            sherpa_onnx.SpeakerEmbeddingExtractorConfig(
                model=str(emb_model), num_threads=self._num_threads
            )
        )
        by_cluster: dict[str, list[SpeakerTurn]] = {}
        for t in turns:
            by_cluster.setdefault(t.speaker, []).append(t)

        def _embed(cluster_turns: list[SpeakerTurn]) -> np.ndarray:
            # Longest turns first: cleanest audio for the voice print.
            pieces, total = [], 0.0
            for t in sorted(cluster_turns, key=lambda t: t.end_seconds - t.start_seconds, reverse=True):
                a = audio[int(t.start_seconds * SAMPLE_RATE): int(t.end_seconds * SAMPLE_RATE)]
                pieces.append(a)
                total += len(a) / SAMPLE_RATE
                if total >= EMBEDDING_AUDIO_SECONDS:
                    break
            stream = extractor.create_stream()
            stream.accept_waveform(SAMPLE_RATE, np.concatenate(pieces))
            stream.input_finished()
            return np.array(extractor.compute(stream), dtype=np.float32)

        durations = {
            c: sum(t.end_seconds - t.start_seconds for t in ts) for c, ts in by_cluster.items()
        }
        # Tiny clusters have unreliable embeddings; cluster the solid ones,
        # then attach each tiny one to its most similar solid cluster.
        solid = [c for c, d in durations.items() if d >= MIN_CLUSTER_SECONDS] or list(by_cluster)
        tiny = [c for c in by_cluster if c not in solid]
        emb = {c: _embed(by_cluster[c]) for c in by_cluster}

        solid_emb = np.stack([emb[c] for c in solid])
        weights = np.array([durations[c] for c in solid], dtype=np.float64)
        labels = choose_clusters(solid_emb, weights)
        mapping = {c: int(l) for c, l in zip(solid, labels)}

        if tiny:
            normed = solid_emb / np.linalg.norm(solid_emb, axis=1, keepdims=True)
            for c in tiny:
                v = emb[c] / max(np.linalg.norm(emb[c]), 1e-9)
                mapping[c] = mapping[solid[int(np.argmax(normed @ v))]]

        logger.info(
            "diarization: %d raw clusters → %d speakers", len(by_cluster), len(set(mapping.values()))
        )
        return [SpeakerTurn(t.start_seconds, t.end_seconds, str(mapping[t.speaker])) for t in turns]
