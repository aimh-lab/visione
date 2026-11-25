import re
from collections.abc import Mapping
from dataclasses import dataclass

QUALITY_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")
RESERVED_QUALITY_NAMES = frozenset({"original"})


def validate_quality_name(quality):
    """Quality names become URL path segments: /<id>/<type>/<quality>."""
    if (
        not isinstance(quality, str)
        or not QUALITY_NAME_PATTERN.match(quality)
        or quality in RESERVED_QUALITY_NAMES
    ):
        raise ValueError(f"Invalid quality name: {quality!r}")
    return quality


def normalize_qualities(qualities):
    """Return ``{quality: path_template}`` as a plain dict (accepts Hydra DictConfig)."""
    if not qualities:
        return {}
    if not isinstance(qualities, Mapping):
        raise ValueError("Qualities must be a mapping of quality name to path template")
    return {
        validate_quality_name(str(quality)): str(template)
        for quality, template in qualities.items()
    }


@dataclass(frozen=True)
class MediaResource:
    collection: str
    resource_id: str
    element_type: str
    file_key: str
    file_path: str | None
    media_kind: str
    start_seconds: float | None = None
    end_seconds: float | None = None
    # Alternative renditions of the same file as (quality, path) pairs, e.g.
    # (("medium", "/.../00001-medium.mp4"),). Served as /<id>/<type>/<quality>.
    # A path may be None when the rendition is unavailable.
    variant_paths: tuple[tuple[str, str | None], ...] = ()
