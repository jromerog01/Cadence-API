"""Custom vocabulary: terms the speech model should expect to hear.

Pure domain logic (no I/O). The list is a text file with one term per line;
see config/vocabulary.example.txt.
"""
from typing import Callable

# The terms go inside a punctuated Spanish sentence on purpose. Whisper
# imitates the style of its prompt: measured on a real meeting, a bare
# comma-separated list made it drop nearly all periods and many accents.
_PREFIX = "Glosario: "
_SUFFIX = ". ¿Qué pasó con la carga? Bueno, todavía está en revisión."


def parse_vocabulary(text: str) -> list[str]:
    """One term per line; blank lines and # comments are ignored, and so are
    repeated terms (keeping the first spelling)."""
    terms: dict[str, str] = {}
    for line in text.splitlines():
        term = " ".join(line.split("#", 1)[0].split())
        if term:
            terms.setdefault(term.casefold(), term)
    return list(terms.values())


def build_prompt(
    terms: list[str], count_tokens: Callable[[str], int], max_tokens: int
) -> tuple[str | None, list[str]]:
    """The prompt for as many terms as fit, and the ones left out. Whisper
    silently cuts a prompt that is too long, which would lose the closing
    sentence first, so whole terms are dropped from the end instead."""
    kept = list(terms)
    while kept:
        prompt = _PREFIX + ", ".join(kept) + _SUFFIX
        if count_tokens(prompt) <= max_tokens:
            return prompt, terms[len(kept):]
        kept.pop()
    return None, list(terms)
