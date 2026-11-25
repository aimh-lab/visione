import glob
import math
import os

import pandas as pd
from langchain_classic.chains.query_constructor.schema import AttributeInfo
from langchain_core.documents import Document
from langchain_postgres.v2.engine import Column
from tqdm import tqdm

from .media import MediaResource, normalize_qualities
from .qa_prompt import build_qa_system_prompt


class SemanticScenesLoader:
    """Generic loader for video collections segmented into scenes.

    Each video has a scene CSV (PySceneDetect format) and one keyframe per scene.
    The default layout is:
      - ``<scenes_root_folder>/<video_id>/<video_id>-scenes-semantic.csv``
      - ``<frames_root_folder>/<video_id>/<video_id>-<scene_number>.jpg``
      - ``<video_root_folder>/<video_id>.mp4``

    Subclasses adapt it by overriding the layout hooks (``_get_scene_files``,
    ``_format_shot_id``, ``_image_file_path``, ``_video_file_path``,
    ``_get_media_collection_name``, ``get_table_name``) and the ``_qa_*``
    attributes that customize the question-answering prompt.
    """

    supports_qa_video_inspection = True
    qa_return_metadata_only_results = False

    # ---- QA prompt profile (subclasses override these hooks) ----
    _qa_collection_name = "Video"

    _qa_collection_description = (
        "The collection contains independent videos divided into temporal segments. "
        "Segments from the same video share a ``video_id``; different videos are unrelated."
    )

    _qa_filter_examples = """\
**Restrict a semantic search to one video:**
```json
{"comparator": "eq", "attribute": "video_id", "value": "<video_id>"}
```

**Inspect a time range within one video:**
```json
{"operator": "and", "arguments": [
  {"comparator": "eq", "attribute": "video_id", "value": "<video_id>"},
  {"comparator": "gte", "attribute": "start_time_seconds", "value": 120.0},
  {"comparator": "lte", "attribute": "end_time_seconds", "value": 180.0}
]}
```

**Retrieve one exact segment (leave query empty):**
```json
{"comparator": "eq", "attribute": "id", "value": "<video_id>_<scene_number>"}
```"""

    _qa_analysis_examples = """\
**Count distinct matching videos rather than matching segments:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
video_ids = sorted(df["video_id"].dropna().astype(str).unique().tolist())
print(json.dumps({"n_videos": len(video_ids), "video_ids": video_ids}))
```

**Order candidate segments inside each video:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
segments = df.sort_values(["video_id", "start_time_seconds"])
print(json.dumps({"segments": segments[["video_id", "start_time_seconds", "end_time_seconds"]].to_dict(orient="records")}, default=str))
```

**Count candidate segments per video:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
counts = df.groupby("video_id").size().reset_index(name="matching_segments")
print(json.dumps({"per_video": counts.to_dict(orient="records")}, default=str))
```"""

    _qa_collection_rules = """\
- The collection consists of independent videos. Different ``video_id`` values have no temporal or narrative relationship unless the user explicitly asks for a cross-video aggregate.
- The metadata describes video structure and timing, not semantic content. Visual or audio claims must come from retrieval evidence and image inspection, not from metadata fields.
- Use ``eq`` for ``video_id`` and ``id``. This collection has no full-text metadata fields, so do not use ``fts``.
- Deduplicate by ``video_id`` for video-level counts. Nearby matching segments within one video may describe a single occurrence.
- Semantic search returns a ranked top-k sample. If the result cap may omit matching videos, describe the count as based on the retrieved evidence rather than claiming exhaustive coverage."""

    def __init__(
        self,
        name,
        data_server_url,
        scenes_root_folder,
        frames_root_folder,
        video_root_folder=None,
        extraction=None,
        debug=False,
        video_qualities=None,
        image_qualities=None,
    ):
        """
        ``video_root_folder`` holds the original-quality videos.

        ``video_qualities`` / ``image_qualities`` map a quality name (e.g.
        ``medium``, ``low``) to a path template of a pre-built lower-quality
        rendition. Video templates may use ``{video_id}``; image templates may
        also use ``{scene_number}`` and ``{shot_id}`` (the scene number
        formatted like the keyframe filename, see ``_format_shot_id``).
        """
        self.name = name
        self.debug = debug
        self.data_server_url = data_server_url
        self.scenes_root_folder = scenes_root_folder
        self.frames_root_folder = frames_root_folder
        self.video_root_folder = video_root_folder
        self.video_qualities = normalize_qualities(video_qualities)
        self.image_qualities = normalize_qualities(image_qualities)
        self.extraction = extraction or []
        self.metadata_df = self._generate_metadata()

    # ---- Layout hooks ----
    def _get_scene_files(self):
        pattern = os.path.join(self.scenes_root_folder, "*", "*-scenes-semantic.csv")
        return sorted(glob.glob(pattern))

    def _format_shot_id(self, shot_id, pad_to):
        return f"{shot_id:0{pad_to}d}"

    def _get_media_collection_name(self):
        return self.name

    def _video_file_path(self, video_id):
        """Path of the original-quality video, or None if unavailable."""
        if not self.video_root_folder:
            return None
        path = os.path.join(self.video_root_folder, f"{video_id}.mp4")
        return path if os.path.isfile(path) else None

    def _image_file_path(self, video_id, shot_id, pad_to):
        formatted_shot_id = self._format_shot_id(shot_id, pad_to)
        path = os.path.join(
            self.frames_root_folder,
            str(video_id),
            f"{video_id}-{formatted_shot_id}.jpg",
        )
        return path if os.path.isfile(path) else None

    def _video_quality_file_path(self, video_id, quality):
        """Path of a lower-quality video rendition, or None if unavailable."""
        template = self.video_qualities[quality]
        path = template.format(video_id=video_id)
        return path if os.path.isfile(path) else None

    def _image_quality_file_path(self, video_id, shot_id, pad_to, quality):
        """Path of a lower-quality keyframe (thumbnail), or None if unavailable."""
        template = self.image_qualities[quality]
        path = template.format(
            video_id=video_id,
            scene_number=shot_id,
            shot_id=self._format_shot_id(shot_id, pad_to),
        )
        return path if os.path.isfile(path) else None

    def get_video_qualities(self):
        """Video qualities available besides the original."""
        return list(getattr(self, "video_qualities", {}))

    def get_image_qualities(self):
        """Image qualities available besides the original."""
        return list(getattr(self, "image_qualities", {}))

    def get_collection_kind(self):
        return "video"

    def get_table_name(self):
        return self.name

    # ---- Metadata ----
    def _generate_metadata(self):
        dfs = []
        for i, file_path in tqdm(enumerate(self._get_scene_files())):
            df = pd.read_csv(
                file_path,
                dtype={
                    "Scene Number": int,
                    "Start Timecode": str,
                    "End Timecode": str,
                    "Start Frame": int,
                    "End Frame": int,
                    "Length (frames)": int,
                    "Length (timecode)": str,
                    "Start Time (seconds)": float,
                    "End Time (seconds)": float,
                    "Length (seconds)": float,
                },
            )
            df["pad_to"] = max(3, len(str(df["Scene Number"].max())))
            stem = os.path.splitext(os.path.basename(file_path))[0]
            df["video_id"] = stem.split("-")[0]
            df["id"] = df["video_id"] + "_" + df["Scene Number"].astype(str)
            dfs.append(df)
            if self.debug and i >= 30:
                break

        metadata_df = pd.concat(dfs, ignore_index=True) if dfs else pd.DataFrame()
        for column in ["Start Timecode", "End Timecode", "Length (timecode)"]:
            if column in metadata_df.columns:
                metadata_df[column] = metadata_df[column].apply(
                    self._timecode_to_seconds
                )
        metadata_df.columns = [
            column.lower().replace(" ", "_").replace("(", "").replace(")", "")
            for column in metadata_df.columns
        ]

        # Add middle frame and middle time
        metadata_df["middle_frame"] = (metadata_df["start_frame"] + metadata_df["end_frame"]) / 2
        metadata_df["middle_time_seconds"] = (metadata_df["start_time_seconds"] + metadata_df["end_time_seconds"]) / 2


        # Sort by length_frames
        metadata_df.sort_values(by=["length_frames"], inplace=True, ascending=False)
        # Detection artifact of semantic scene CSVs; not part of the schema.
        metadata_df = metadata_df.drop(columns=["cut_source"], errors="ignore")
        return metadata_df

    @staticmethod
    def _timecode_to_seconds(timecode):
        hours, minutes, remainder = timecode.split(":")
        seconds, milliseconds = remainder.split(".", 1)
        return (
            int(hours) * 3600
            + int(minutes) * 60
            + int(seconds)
            + int(milliseconds) / 1000
        )

    def generate_docs(self):
        records = self.metadata_df.to_dict(orient="records")
        documents = [
            Document(page_content=record["id"], metadata=record)
            for record in tqdm(records)
        ]
        return documents, [record["id"] for record in records]

    def get_collection_element_url_from_id(
        self,
        id_str,
        what="image",
        tpad=1.5,
        quality=None,
    ):
        """URL of a collection element; ``quality`` selects a lower-quality
        rendition (e.g. ``medium``/``low``) instead of the original."""
        collection = self._get_media_collection_name()
        url = f"{self.data_server_url}/{collection}/{id_str}/{what}"
        if quality is not None:
            available = {
                "video": self.get_video_qualities,
                "image": self.get_image_qualities,
            }.get(what, list)()
            if quality not in available:
                raise ValueError(
                    f"Quality {quality!r} is not available for {what!r} "
                    f"(available: {available})"
                )
            url = f"{url}/{quality}"
        _, separator, shot_id = str(id_str).rpartition("_")
        if what != "video" or not separator or not shot_id.isdigit() or tpad is None:
            return url
        tpad = float(tpad)
        if not math.isfinite(tpad) or tpad < 0:
            raise ValueError("tpad must be a finite, non-negative number")
        return f"{url}?tpad={tpad:g}"

    def iter_media_resources(self, metadata_df=None):
        metadata_df = self.metadata_df if metadata_df is None else metadata_df
        collection = self._get_media_collection_name()
        video_paths = {
            str(video_id): self._video_file_path(str(video_id))
            for video_id in metadata_df["video_id"].unique()
        }
        for video_id, video_path in video_paths.items():
            # Shot videos share this file_key, so they inherit these variants.
            yield MediaResource(
                collection=collection,
                resource_id=video_id,
                element_type="video",
                file_key=f"{collection}:video:{video_id}",
                file_path=video_path,
                media_kind="video",
                variant_paths=tuple(
                    (quality, self._video_quality_file_path(video_id, quality))
                    for quality in self.get_video_qualities()
                ),
            )

        for record in metadata_df.itertuples(index=False):
            video_id = str(record.video_id)
            resource_id = str(record.id)
            video_key = f"{collection}:video:{video_id}"
            yield MediaResource(
                collection=collection,
                resource_id=resource_id,
                element_type="video",
                file_key=video_key,
                file_path=video_paths[video_id],
                media_kind="video",
                start_seconds=float(record.start_time_seconds),
                end_seconds=float(record.end_time_seconds),
            )
            scene_number = int(record.scene_number)
            pad_to = int(record.pad_to)
            yield MediaResource(
                collection=collection,
                resource_id=resource_id,
                element_type="image",
                file_key=f"{collection}:image:{resource_id}",
                file_path=self._image_file_path(video_id, scene_number, pad_to),
                media_kind="image",
                variant_paths=tuple(
                    (
                        quality,
                        self._image_quality_file_path(
                            video_id, scene_number, pad_to, quality
                        ),
                    )
                    for quality in self.get_image_qualities()
                ),
            )

    def get_media_resource_count(self, metadata_df=None):
        metadata_df = self.metadata_df if metadata_df is None else metadata_df
        if metadata_df.empty:
            return 0
        return 2 * len(metadata_df) + metadata_df["video_id"].nunique()

    def get_retrieved_metadata_columns(self):
        return ["video_id"]

    def get_temporal_column(self):
        return "middle_time_seconds"

    def get_temporal_groupby_column(self):
        return "video_id"

    def get_video_time_reference_columns(self):
        return {
            "item_time": "middle_time_seconds",
            "item_start_time": "start_time_seconds",
            "item_end_time": "end_time_seconds"
        }

    def get_full_text_search_columns(self):
        return []

    def get_column_schema(self):
        return [
            Column(name="id", data_type="text"),
            Column(name="video_id", data_type="text"),
            Column(name="scene_number", data_type="integer"),
            Column(name="start_timecode", data_type="float"),
            Column(name="end_timecode", data_type="float"),
            Column(name="start_frame", data_type="integer"),
            Column(name="end_frame", data_type="integer"),
            Column(name="middle_frame", data_type="float"),
            Column(name="length_frames", data_type="integer"),
            Column(name="length_timecode", data_type="float"),
            Column(name="start_time_seconds", data_type="float"),
            Column(name="end_time_seconds", data_type="float"),
            Column(name="middle_time_seconds", data_type="float"),
            Column(name="length_seconds", data_type="float"),
        ]

    def get_attribute_info(self):
        descriptions = {
            "id": "Unique identifier for the video segment.",
            "video_id": "Identifier for the parent video.",
            "scene_number": "The scene number within the video.",
            "start_timecode": "The start timecode of the video segment.",
            "end_timecode": "The end timecode of the video segment.",
            "start_frame": "The start frame number of the video segment.",
            "end_frame": "The end frame number of the video segment.",
            "length_frames": "The length of the video segment in frames.",
            "length_timecode": "The length of the video segment in timecode.",
            "start_time_seconds": "The start time of the video segment in seconds.",
            "end_time_seconds": "The end time of the video segment in seconds.",
            "middle_time_seconds": "The middle time of the video segment in seconds.",
            "middle_frame": "The middle frame of the video segment.",
            "length_seconds": "The length of the video segment in seconds.",
        }
        type_map = {
            "text": "string",
            "integer": "integer",
            "bigint": "integer",
            "float": "float",
            "boolean": "boolean",
            "point": "string",
        }
        return [
            AttributeInfo(
                name=column.name,
                description=descriptions.get(
                    column.name, f"Collection metadata field {column.name}."
                ),
                type=type_map.get(column.data_type, "string"),
            )
            for column in self.get_column_schema()
            if column.name in descriptions
        ]

    def get_qa_system_prompt(
        self,
        max_images_per_call: int,
        grouped_frames_per_video: int = 3,
        max_grouped_videos: int = 5,
        max_video_interval_seconds: float = 30,
    ) -> str:
        """Build the QA prompt shared by video collections from the ``_qa_*`` hooks."""
        max_grouped_images = grouped_frames_per_video * max_grouped_videos
        reasoning_strategies = f"""\
1. ``k`` is always the ranked frame-pool size. ``group_by_video`` defaults to false. Keep it false when you need the strongest globally ranked matches or when searching inside a known video; this shows the first {max_images_per_call} ranked frames without grouping.
2. Set ``group_by_video`` to true when broad coverage and diversity across independent videos matter. Then choose ``frames_per_video`` and ``max_videos`` for the evidence needed by the task. Their configured caps are {grouped_frames_per_video} frames per video and {max_grouped_videos} videos, for at most {max_grouped_images} images per call. Omitting either grouping argument uses its cap.
3. Once a likely video is identified, repeat the semantic search with an exact ``video_id`` filter and ``group_by_video=false`` to find the strongest details only inside that video.
4. For chronological inspection of a known video, use a filter-only search constrained by ``video_id`` and set ``reorder_by`` to ``["start_time_seconds"]``.
5. When a returned frame is promising but ambiguous, use ``inspect_shot_video`` to watch its short segment. Use ``inspect_video_interval`` for a targeted interval of at most {max_video_interval_seconds:g} seconds when broader temporal context is needed.
6. For before/after questions, keep the same ``video_id`` and use the segment timing fields to define the search window. Never use temporal proximity to connect different videos.
7. For questions asking how many videos contain something, use a broad result set and count distinct ``video_id`` values. Never report the number of matching segments as the number of videos.
8. For cross-video aggregation, group by ``video_id`` first, then aggregate or compare the per-video evidence.
9. Visually verify representative segments, especially when several nearby segments from one video describe the same occurrence."""

        additional_tools = f"""\
- **inspect_shot_video** - watch the short video segment for an exact returned frame ID. Supply a focused question about the temporal context.
- **inspect_video_interval** - watch a selected interval in one video. Intervals must satisfy ``0 <= start < end`` and may be at most {max_video_interval_seconds:g} seconds long.
- {self._qa_collection_name} search returns only frames actually supplied for visual inspection. There is no trial-wide image cap."""

        search_frames_description = (
            "semantic and metadata search over a ranked pool of k frames. By default, "
            f"group_by_video is false and the first {max_images_per_call} ranked frames "
            "are shown without grouping. Set group_by_video=true for video diversity; "
            f"then the configured caps are {grouped_frames_per_video} frames from each "
            f"of the first {max_grouped_videos} videos (at most {max_grouped_images} frames)."
        )

        return build_qa_system_prompt(
            collection_description=self._qa_collection_description,
            attribute_info=self.get_attribute_info(),
            max_images_per_call=max_images_per_call,
            filter_examples=self._qa_filter_examples,
            analysis_examples=self._qa_analysis_examples,
            reasoning_strategies=reasoning_strategies,
            collection_rules=self._qa_collection_rules,
            additional_tools=additional_tools,
            search_frames_description=search_frames_description,
        )
