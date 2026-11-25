import os


class V3CProfile:
    """Settings shared by the V3C loaders (V3C1+2, V3C3 and the combined V3C).

    Mix in before ``SemanticScenesLoader`` so these settings take precedence:
    ``class V3C12Loader(V3CProfile, SemanticScenesLoader)``.
    """

    _qa_collection_name = "V3C"

    _qa_filter_examples = """\
**Restrict a semantic search to one video:**
```json
{"comparator": "eq", "attribute": "video_id", "value": "00003"}
```

**Inspect a time range within one video:**
```json
{"operator": "and", "arguments": [
  {"comparator": "eq", "attribute": "video_id", "value": "00003"},
  {"comparator": "gte", "attribute": "start_time_seconds", "value": 120.0},
  {"comparator": "lte", "attribute": "end_time_seconds", "value": 180.0}
]}
```

**Retrieve one exact segment (leave query empty):**
```json
{"comparator": "eq", "attribute": "id", "value": "00003_17"}
```"""

    _qa_collection_rules = """\
- V3C consists of independent videos. Different ``video_id`` values have no temporal or narrative relationship unless the user explicitly asks for a cross-video aggregate.
- The metadata describes video structure and timing, not semantic content. Visual or audio claims must come from retrieval evidence and image inspection, not from metadata fields.
- Use ``eq`` for ``video_id`` and ``id``. This collection has no full-text metadata fields, so do not use ``fts``.
- Deduplicate by ``video_id`` for video-level counts. Nearby matching segments within one video may describe a single occurrence.
- Semantic search returns a ranked top-k sample. If the result cap may omit matching videos, describe the count as based on the retrieved evidence rather than claiming exhaustive coverage."""

    def get_table_name(self):
        return "v3c"

    def _v3c_original_video_path(self, video_id):
        """Path of the original-quality V3C video, or None if unavailable.

        Originals live flat in ``<video_root>/videos``. Those not stored as MP4
        (mov, m4v, avi, mpe) have an MP4 conversion in
        ``<video_root>/videos-converted-to-mp4``, which nginx can serve.
        """
        if not self.video_root_folder:
            return None
        candidates = [
            os.path.join(self.video_root_folder, "videos", f"{video_id}.mp4"),
            os.path.join(self.video_root_folder, "videos-converted-to-mp4", f"{video_id}.mp4"),
        ]
        return next((path for path in candidates if os.path.isfile(path)), None)
