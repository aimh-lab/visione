from .semantic_scenes import SemanticScenesLoader


class LHELoader(SemanticScenesLoader):
    """LHE75 (GynSurgLHE): laparoscopic gynecology surgery recordings."""

    _qa_collection_name = "LHE"

    _qa_collection_description = (
        "The collection contains 75 recordings of laparoscopic gynecology surgeries "
        "(``video_id`` ``LHE01`` to ``LHE75``), filmed through the endoscope and lasting from "
        "a few minutes to more than three hours, divided into temporal segments. The videos "
        "have no audio. Segments from the same video share a ``video_id``; different videos "
        "are independent surgeries."
    )

    _qa_filter_examples = """\
**Restrict a semantic search to one surgery:**
```json
{"comparator": "eq", "attribute": "video_id", "value": "LHE07"}
```

**Inspect a time window within one surgery (here minutes 30-40):**
```json
{"operator": "and", "arguments": [
  {"comparator": "eq", "attribute": "video_id", "value": "LHE07"},
  {"comparator": "gte", "attribute": "start_time_seconds", "value": 1800.0},
  {"comparator": "lte", "attribute": "end_time_seconds", "value": 2400.0}
]}
```

**Retrieve one exact segment (leave query empty):**
```json
{"comparator": "eq", "attribute": "id", "value": "LHE07_215"}
```"""

    _qa_analysis_examples = SemanticScenesLoader._qa_analysis_examples + """

**Timeline of matching segments within each surgery (in minutes):**
```python
df = pd.DataFrame([r["metadata"] for r in data])
df["minute"] = (df["middle_time_seconds"] / 60).round(1)
timeline = df.sort_values(["video_id", "minute"]).groupby("video_id")["minute"].apply(list)
print(json.dumps({"timeline": timeline.to_dict()}))
```"""

    _qa_collection_rules = """\
- LHE consists of independent surgical recordings. Different ``video_id`` values have no temporal relationship unless the user explicitly asks for a cross-video aggregate.
- The videos have no audio track. Never make claims about sound or speech.
- The metadata describes video structure and timing only. Ground every answer in visible evidence: instruments (e.g., graspers, scissors, bipolar or monopolar devices, suction-irrigation, needle holders, trocars, clips, specimen bags), anatomy (e.g., uterus, ovaries, fallopian tubes, peritoneum), and events (e.g., dissection, coagulation, bleeding, surgical smoke, suturing, specimen retrieval, camera cleaning or out-of-body views).
- Surgeries are long and many consecutive segments look alike. To determine surgical phase, order, or duration, constrain the search by ``video_id`` and a time window, use ``reorder_by`` with ``["start_time_seconds"]``, and use ``inspect_shot_video`` or ``inspect_video_interval`` to observe motion and instrument use. Report times within the video (e.g., minutes from the start).
- Do not provide clinical diagnoses or judgements beyond what is visually evident; describe what is seen.
- Use ``eq`` for ``video_id`` and ``id``. This collection has no full-text metadata fields, so do not use ``fts``.
- Deduplicate by ``video_id`` for video-level counts. Nearby matching segments within one surgery may describe a single occurrence. Semantic search returns a ranked top-k sample; if the result cap may omit matches, describe counts as based on the retrieved evidence rather than claiming exhaustive coverage."""
