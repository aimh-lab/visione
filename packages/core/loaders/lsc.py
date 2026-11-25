import pandas as pd
import os
import csv
from tqdm import tqdm
from langchain_core.documents import Document
from langchain_classic.chains.query_constructor.schema import AttributeInfo
from langchain_postgres.v2.engine import Column

from .media import MediaResource
from .qa_prompt import build_qa_system_prompt


class LSCLoader:
    qa_return_metadata_only_results = True

    def __init__(
            self,
            name,
            data_server_url,
            metadata_file,
            images_root=None,
            extraction=None,
            ):
        self.name = name
        self.data_server_url = data_server_url
        self.metadata_file = metadata_file
        self.images_root = images_root
        self.extraction = extraction or []

    def _generate_metadata(self):
        df = pd.read_csv(
            self.metadata_file,
            usecols=[
                "image_key",
                "Caption",
                "OCR",
                "Tags",
                "heart_rate_bpm",
                "local_time",
                "utc_offset_hours",
                "location",
                "location.gps.elevation",
                "location.gps.latitude",
                "location.gps.longitude",
                "location.vaisl.country",
                "location.vaisl.stop",
                "time.timezone",
                "now_playing"
            ],
            dtype={
                "image_key": str,
                "Caption": str,
                "OCR": str,
                "Tags": str,
                "heart_rate_bpm": float,
                "local_time": str,
                "utc_offset_hours": float,
                "location": str,
                "location.gps.elevation": float,
                "location.gps.latitude": float,
                "location.gps.longitude": float,
                "location.vaisl.country": str,
                "location.vaisl.stop": str,
                "time.timezone": str,
                "now_playing": str,
            },
        )

        # Rename columns to follow lsc26 naming conventions
        df = df.rename(columns={
            "image_key": "image_name",
            "Caption": "caption",
            "OCR": "ocr",
            "Tags": "tags",
            "location.vaisl.stop": "location_stop",
            "location.vaisl.country": "location_country",
            "location.gps.elevation": "gps_elevation",
            "time.timezone": "timezone",
            "now_playing": "music",
        })

        # Derive epoch from filename stem (YYYYMMDD_HHMMSS)
        def stem_to_epoch(image_key):
            stem = image_key.rsplit(".", 1)[0]
            dt = pd.to_datetime("_".join(stem.split("_")[:2]), format="%Y%m%d_%H%M%S", errors="coerce")
            # if pd.isnull(dt):
            #     return None
            return int(dt.timestamp())

        df["epoch"] = df["image_name"].apply(stem_to_epoch)

        # hour_local: hour of day in local time
        local_times = pd.to_datetime(df["local_time"], format="mixed", dayfirst=False, errors="coerce")
        # df["hour_local"] = local_times.apply(lambda x: x.hour if pd.notnull(x) else None)
        df["epoch_local"] = df["epoch"] + (df["utc_offset_hours"] * 3600).fillna(0).astype(int)
        df = df.drop(columns=["local_time"])

        # hour_id: YYYYMMDD_hh (first 11 chars of image_name)
        df["hour_id"] = df["image_name"].str[:11]

        # Temporal components from filename
        df["year"] = local_times.apply(lambda x: x.year) # df["image_name"].str[0:4].astype(int)
        df["month"] = local_times.apply(lambda x: x.month) # df["image_name"].str[4:6].astype(int)
        df["day"] = local_times.apply(lambda x: x.day) # df["image_name"].str[6:8].astype(int)
        df["hour"] = local_times.apply(lambda x: x.hour) # df["image_name"].str[9:11].astype(int)

        # location_stop as boolean
        df["location_stop"] = df["location_stop"].map(
            lambda x: True if str(x).strip().lower() == "true" else (False if str(x).strip().lower() == "false" else None)
        )

        # GPS position: combine lat/lon into a (lat, lon) tuple for PostgreSQL point type
        def make_point(row):
            lat = row["location.gps.latitude"]
            lon = row["location.gps.longitude"]
            if pd.isnull(lat) or pd.isnull(lon):
                return None
            return (lat, lon)

        df["gps_position"] = df.apply(make_point, axis=1)
        df = df.drop(columns=["location.gps.latitude", "location.gps.longitude"])

        # Select final columns
        target_cols = [
            "image_name",
            "epoch",
            "epoch_local",
            "hour_id",
            "year",
            "month",
            "day",
            "hour",
            "timezone",
            "utc_offset_hours",
            "location",
            "location_stop",
            "location_country",
            "gps_position",
            "gps_elevation",
            "caption",
            "ocr",
            "tags",
            "heart_rate_bpm",
            "music",
        ]
        df = df[target_cols]

        # Replace NaN with None
        df = df.where(pd.notnull(df), None)
        return df

    def generate_docs(self):
        metadata_df = self._generate_metadata()
        final_records = metadata_df.to_dict(orient="records")

        documents = [
            Document(page_content=record["image_name"], metadata=record)
            for record in tqdm(final_records)
        ]
        ids = [record["image_name"] for record in final_records]

        return documents, ids

    # TODO: no more collection-specific, move this to a utility class (or to a base class for loaders)
    def get_collection_element_url_from_id(self, id_str, what="images"):
        """
        Given an image name (e.g. '20190101_205237.webp'), construct its URL.
        The relative path is what/id_str, where what is the collection path (e.g. 'images') and id_str is the image name.
        """
        path = id_str + "/" + what
        return self.data_server_url + "/" + self.name + "/" + path

    def iter_media_resources(self):
        image_names = pd.read_csv(
            self.metadata_file,
            usecols=["image_key"],
            dtype={"image_key": str},
        )["image_key"]
        for image_name in image_names:
            date = image_name.split("_", 1)[0]
            path = None
            if self.images_root:
                candidate = os.path.join(
                    self.images_root,
                    date[:6],
                    date[6:8],
                    image_name,
                )
                path = candidate if os.path.isfile(candidate) else None
            yield MediaResource(
                collection=self.name,
                resource_id=image_name,
                element_type="images",
                file_key=f"{self.name}:image:{image_name}",
                file_path=path,
                media_kind="image",
            )

    def get_media_resource_count(self):
        return len(
            pd.read_csv(
                self.metadata_file,
                usecols=["image_key"],
                dtype={"image_key": str},
            )
        )
    
    def get_retrieved_metadata_columns(self):
        return ["epoch"]

    def get_table_name(self):
        return "lsc"

    def get_temporal_column(self):
        return "epoch"

    def get_temporal_groupby_column(self):
        return None

    def get_video_time_reference_columns(self):
        # No video concept for LSC (individual lifelog images, not video
        # segments) — declare nothing, so frontend callers fall back to their
        # own LSC-specific heuristics (hour_msb_middletime / video_offset_seconds).
        return {}
    
    def get_full_text_search_columns(self):
        return ["location", "music"]

    def get_column_schema(self):
        return [
            Column(name="image_name", data_type="text"),
            Column(name="epoch", data_type="bigint"),
            Column(name="epoch_local", data_type="bigint"),
            Column(name="hour_id", data_type="text"),
            Column(name="year", data_type="integer"),
            Column(name="month", data_type="integer"),
            Column(name="day", data_type="integer"),
            Column(name="hour", data_type="integer"),
            Column(name="timezone", data_type="text"),
            Column(name="utc_offset_hours", data_type="float"),
            Column(name="location", data_type="text"),
            Column(name="location_stop", data_type="boolean"),
            Column(name="location_country", data_type="text"),
            Column(name="gps_position", data_type="point"),
            Column(name="gps_elevation", data_type="float"),
            Column(name="caption", data_type="text"),
            Column(name="ocr", data_type="text"),
            Column(name="tags", data_type="text"),
            Column(name="heart_rate_bpm", data_type="float"),
            Column(name="music", data_type="text"),
        ]

    def get_attribute_info(self):
        column_descriptions = {
            "image_name": "Image filename in the collection, formatted as YYYYMMDD_HHMMSS_NNN.jpg.",
            "epoch": "Unix timestamp in seconds for the image capture time (UTC, derived from filename).",
            # "epoch_local": "Unix timestamp in seconds for the image capture time (local time, derived from filename).",
            "hour_id": "Identifier of the hour segment containing the image, formatted as YYYYMMDD_hh.",
            "year": "Four-digit year extracted from the image timestamp (local time).",
            "month": "Month number extracted from the image timestamp (local time).",
            "day": "Day of month extracted from the image timestamp (local time).",
            "hour": "Hour of day in 24-hour format (UTC) extracted from the image timestamp (local time).",
            "timezone": "Timezone in which the image was captured (e.g., Europe/Dublin).",
            "utc_offset_hours": "UTC offset in hours at the time of capture.",
            "location": "Semantic location description (e.g., 'Inside; HOME; Dublin, Ireland, Leinster; Ireland').",
            "location_country": "Country of the capture location.",
            "gps_position": "GPS coordinates as a (latitude, longitude) point.",
            "gps_elevation": "GPS elevation in meters.",
            # "caption": "Auto-generated textual description of the image content.",
            "ocr": "Text extracted from the image via optical character recognition.",
            # "tags": "Comma-separated semantic tags associated with the image.",
            "heart_rate_bpm": "Heart rate in beats per minute at the time of capture.",
            # "music": "The name of the song currently playing in the mp3 player.",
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
                description=column_descriptions.get(column.name, f"Collection metadata field {column.name}."),
                type=type_map.get(column.data_type, "string"),
            )
            for column in self.get_column_schema() if column.name in column_descriptions
        ]

    # ---- QA prompt profile (shared with LSC26Loader) ----
    _qa_collection_description = (
        "The collection is a continuous first-person lifelog photo stream captured "
        "throughout each day and enriched with temporal and location metadata."
    )

    _qa_filter_examples = """\
**Full-text location search:**
```json
{"comparator": "fts", "attribute": "location", "value": "dublin"}
```

**Search by local calendar date:**
```json
{"operator": "and", "arguments": [
  {"comparator": "eq", "attribute": "year", "value": 2019},
  {"comparator": "eq", "attribute": "month", "value": 1},
  {"comparator": "eq", "attribute": "day", "value": 10}
]}
```

**Search an epoch range:**
```json
{"operator": "and", "arguments": [
  {"comparator": "gt", "attribute": "epoch", "value": 1570000000},
  {"comparator": "lt", "attribute": "epoch", "value": 1570003600}
]}
```

**Retrieve one exact image (leave query empty):**
```json
{"comparator": "eq", "attribute": "image_name", "value": "20190110_101531_000.jpg"}
```"""

    _qa_analysis_examples = """\
**Count unique days:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
days = df[["year", "month", "day"]].drop_duplicates()
print(json.dumps({"unique_days": len(days), "days": days.values.tolist()}, default=str))
```

**Count distinct lifelog moments:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
moments = df.groupby("hour_id").size().reset_index(name="frames")
print(json.dumps({"n_moments": len(moments), "moments": moments.to_dict(orient="records")}, default=str))
```

**Aggregate frames by day:**
```python
df = pd.DataFrame([r["metadata"] for r in data])
df["date"] = pd.to_datetime(df[["year", "month", "day"]])
per_day = df.groupby("date").size().reset_index(name="frames")
per_day["date"] = per_day["date"].astype(str)
print(json.dumps({"per_day": per_day.to_dict(orient="records")}, default=str))
```"""

    _qa_reasoning_strategies = """\
1. Start with a broad semantic search using moderate k and one or two images.
2. For what happened before or after a result, search an explicit epoch window around that result. Compute the numeric bounds before constructing the JSON filter.
3. For counts or aggregation, retrieve a large result set and use ``search_and_analyze_frames`` rather than putting hundreds of records into the conversation.
4. Treat frames with the same ``hour_id`` as the same approximate moment. An epoch gap below one hour often indicates the same broader event; contiguous days can belong to one multi-day event.
5. Use several images to verify activities or objects that metadata alone cannot establish.
6. Refine broad results with time, location, or other available metadata filters."""

    _qa_collection_rules = """\
- This is a continuous first-person lifelog photo stream. Nearby frames are often observations of the same real-world moment.
- Use ``fts`` for natural-language location matching and ``eq`` for exact image identifiers or categorical/numeric values.
- Before concluding that metadata cannot confirm a visual hypothesis, inspect images.
- Do not infer activities from stereotypes or contextual bias; rely on visible evidence."""

    @classmethod
    def build_lifelog_qa_system_prompt(cls, attribute_info, max_images_per_call: int) -> str:
        """Assemble the lifelog QA prompt for the given metadata catalog."""
        return build_qa_system_prompt(
            collection_description=cls._qa_collection_description,
            attribute_info=attribute_info,
            max_images_per_call=max_images_per_call,
            filter_examples=cls._qa_filter_examples,
            analysis_examples=cls._qa_analysis_examples,
            reasoning_strategies=cls._qa_reasoning_strategies,
            collection_rules=cls._qa_collection_rules,
        )

    def get_collection_kind(self):
        return "image"

    def get_qa_system_prompt(
        self,
        max_images_per_call: int,
    ) -> str:
        return self.build_lifelog_qa_system_prompt(
            self.get_attribute_info(), max_images_per_call
        )


if __name__ == "__main__":
    data_server_url = "http://localhost:8000"
    metadata_file = "/data1/lsc-common-data/lsc25-data/lsc25_metadata_clean.csv"

    lsc = LSCLoader("lsc", data_server_url, metadata_file)
    url = lsc.get_collection_element_url_from_id("20190101_121948_000.jpg")
    print(url)

    docs, ids = lsc.generate_docs()

    # 10 random idx from 0 to len(ids)-1
    import random
    random.seed(42)
    sample_ids = random.sample(range(len(ids)), min(10, len(ids)))

    print(f"Generated {len(docs)} documents.")
    if len(docs) > 0:
        for idx in sample_ids:
            print(f"Document {idx}:")
            print(f"  ID: {ids[idx]}")
            print(f"  Content: {docs[idx].page_content}")
            print(f"  Metadata: {docs[idx].metadata}")
