import calendar

from langchain_classic.chains.query_constructor.schema import AttributeInfo
from langchain_postgres.v2.engine import Column

from .semantic_scenes import SemanticScenesLoader

# Video ids look like "WestPalm_May2023_0012" (site + dive number, month+year, clip)
# or "Sydney_2023_0001" (no month).
_VIDEO_ID_PATTERN = (
    r"^(?P<dive_session>(?P<dive_site>.+?)\d*_"
    r"(?:(?P<month>[A-Za-z]{3})(?P<year>\d{4})|(?P<year_only>\d{4})))_\d+$"
)
_MONTHS = {name.lower(): number for number, name in enumerate(calendar.month_abbr) if name}


class MVKLoader(SemanticScenesLoader):
    """Marine Video Kit (MVK): short underwater / scuba-diving clips."""

    _qa_collection_name = "MVK"

    _qa_collection_description = (
        "The collection is the Marine Video Kit (MVK): short underwater and scuba-diving "
        "video clips (typically 10-30 seconds, often with ambient audio) recorded during dives "
        "at many sites worldwide, divided into temporal segments. Each ``video_id`` encodes the "
        "dive site, dive number, recording month and year, and clip number, e.g. "
        "``WestPalm_May2023_0012``. Clips sharing a ``dive_session`` come from the same dive; "
        "clips from different sessions are unrelated."
    )

    _qa_filter_examples = """\
**Restrict a semantic search to one dive site:**
```json
{"comparator": "eq", "attribute": "dive_site", "value": "WestPalm"}
```

**Restrict a search to one dive (all clips of the same session):**
```json
{"comparator": "eq", "attribute": "dive_session", "value": "HongKong1_Jun2024"}
```

**Restrict a search to a recording period:**
```json
{"operator": "and", "arguments": [
  {"comparator": "gte", "attribute": "recording_year", "value": 2022},
  {"comparator": "eq", "attribute": "recording_month", "value": 7}
]}
```

**Restrict a semantic search to one video:**
```json
{"comparator": "eq", "attribute": "video_id", "value": "WestPalm_May2023_0012"}
```

**Retrieve one exact segment (leave query empty):**
```json
{"comparator": "eq", "attribute": "id", "value": "WestPalm_May2023_0012_2"}
```"""

    _qa_analysis_examples = SemanticScenesLoader._qa_analysis_examples + """

**Count distinct matching videos per dive site:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
per_site = df.groupby("dive_site")["video_id"].nunique().sort_values(ascending=False)
print(json.dumps({"n_sites": int(per_site.size), "videos_per_site": per_site.to_dict()}))
```"""

    _qa_collection_rules = """\
- MVK consists of short independent clips. Different ``dive_session`` values have no temporal or narrative relationship; clips of the same ``dive_session`` come from one dive and may show the same animals, divers, or reef, so do not double count one occurrence across them when the question is about distinct events.
- A clip is short, so a ``video_id`` usually has only a few segments. For "which video" questions, the answer is the ``video_id``.
- The metadata describes the dive site, recording date, and video timing, not semantic content. Visual claims must come from retrieval evidence and image inspection.
- Underwater colour cast, turbidity, lighting, and motion blur make species identification difficult. Verify visually and hedge identifications that are not clearly supported (e.g., say "a moray eel" rather than a specific species when the evidence is ambiguous).
- Audio, when present, is mostly bubbles, breathing, and diver noise; do not rely on it unless the question is about sound.
- Use ``eq`` for ``video_id``, ``id``, ``dive_site``, and ``dive_session``. Site names are raw tokens from the dataset (e.g., ``Eqypt``, and both ``Maldive`` and ``Maldives`` exist), so consider variants. ``recording_month`` is missing for some clips. This collection has no full-text metadata fields, so do not use ``fts``.
- Deduplicate by ``video_id`` for video-level counts. Semantic search returns a ranked top-k sample; if the result cap may omit matching videos, describe the count as based on the retrieved evidence rather than claiming exhaustive coverage."""

    def _generate_metadata(self):
        metadata_df = super()._generate_metadata()
        parsed = metadata_df["video_id"].astype(str).str.extract(_VIDEO_ID_PATTERN)
        metadata_df["dive_site"] = parsed["dive_site"]
        metadata_df["dive_session"] = parsed["dive_session"]
        year = parsed["year"].where(parsed["year"].notna(), parsed["year_only"])
        month = parsed["month"].str.lower().map(_MONTHS)
        # Object dtype with None so missing values become real NULLs downstream.
        metadata_df["recording_year"] = year.astype("Int64").astype(object).where(year.notna(), None)
        metadata_df["recording_month"] = month.astype("Int64").astype(object).where(month.notna(), None)
        return metadata_df

    def get_column_schema(self):
        return super().get_column_schema() + [
            Column(name="dive_site", data_type="text"),
            Column(name="dive_session", data_type="text"),
            Column(name="recording_year", data_type="integer"),
            Column(name="recording_month", data_type="integer"),
        ]

    def get_attribute_info(self):
        return super().get_attribute_info() + [
            AttributeInfo(
                name="dive_site",
                description="Dive site name parsed from the video id (e.g. 'WestPalm', 'Tulamben', 'HongKong').",
                type="string",
            ),
            AttributeInfo(
                name="dive_session",
                description="Dive session (site, dive number, month and year) shared by clips recorded in the same dive, e.g. 'HongKong1_Jun2024'.",
                type="string",
            ),
            AttributeInfo(
                name="recording_year",
                description="Year in which the clip was recorded.",
                type="integer",
            ),
            AttributeInfo(
                name="recording_month",
                description="Month (1-12) in which the clip was recorded; missing for some clips.",
                type="integer",
            ),
        ]
