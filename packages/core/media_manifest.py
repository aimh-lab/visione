from __future__ import annotations

import json
import math
import os
import shutil
import sqlite3
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable

from loaders.media import MediaResource, validate_quality_name


SCHEMA_VERSION = "2"
# Version 1 lacks file_variants; update_manifest migrates it in place.
SUPPORTED_SCHEMA_VERSIONS = {"1", SCHEMA_VERSION}


class InvalidVideoBoundsError(ValueError):
    pass


def _validate_resource(resource: MediaResource) -> None:
    for label, value in (
        ("collection", resource.collection),
        ("resource_id", resource.resource_id),
        ("element_type", resource.element_type),
        ("file_key", resource.file_key),
    ):
        if not value or "/" in value or "\x00" in value:
            raise ValueError(f"Invalid {label}: {value!r}")
    if resource.media_kind not in {"image", "video"}:
        raise ValueError(f"Invalid media kind: {resource.media_kind!r}")
    if resource.file_path is not None:
        if not os.path.isabs(resource.file_path):
            raise ValueError(f"Media path must be absolute: {resource.file_path!r}")
        if "\x00" in resource.file_path:
            raise ValueError("Media path contains a null byte")
    qualities = [quality for quality, _ in resource.variant_paths]
    if len(set(qualities)) != len(qualities):
        raise ValueError(f"Duplicate variant qualities: {qualities!r}")
    for quality, variant_path in resource.variant_paths:
        validate_quality_name(quality)
        if variant_path is not None and (
            not os.path.isabs(variant_path) or "\x00" in variant_path
        ):
            raise ValueError(f"Invalid variant path: {variant_path!r}")
    bounds = (resource.start_seconds, resource.end_seconds)
    if any(value is not None for value in bounds):
        if resource.media_kind != "video" or any(value is None for value in bounds):
            raise ValueError("Only videos may have complete start/end bounds")
        if (
            not math.isfinite(resource.start_seconds)
            or not math.isfinite(resource.end_seconds)
            or resource.start_seconds < 0
            or resource.end_seconds <= resource.start_seconds
        ):
            raise InvalidVideoBoundsError(
                f"Invalid video bounds for {resource.resource_id!r}"
            )


def _create_schema(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE TABLE files (
            file_key TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            media_kind TEXT NOT NULL CHECK (media_kind IN ('image', 'video'))
        ) WITHOUT ROWID;

        CREATE TABLE resources (
            collection TEXT NOT NULL,
            resource_id TEXT NOT NULL,
            element_type TEXT NOT NULL,
            file_key TEXT NOT NULL REFERENCES files(file_key),
            start_seconds REAL,
            end_seconds REAL,
            PRIMARY KEY (collection, resource_id, element_type),
            CHECK (
                (start_seconds IS NULL AND end_seconds IS NULL)
                OR
                (start_seconds >= 0 AND end_seconds > start_seconds)
            )
        ) WITHOUT ROWID;

        CREATE INDEX resources_file_key_idx ON resources(file_key);

        CREATE TABLE manifest_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        ) WITHOUT ROWID;

        CREATE TABLE collection_types (
            collection TEXT NOT NULL,
            element_type TEXT NOT NULL,
            PRIMARY KEY (collection, element_type)
        ) WITHOUT ROWID;

        CREATE TRIGGER reject_file_key_conflict
        BEFORE INSERT ON files
        WHEN EXISTS (
            SELECT 1 FROM files
            WHERE file_key = NEW.file_key
              AND (path != NEW.path OR media_kind != NEW.media_kind)
        )
        BEGIN
            SELECT RAISE(ABORT, 'conflicting file key');
        END;
        """
    )
    _create_variants_table(connection)


def _create_variants_table(connection: sqlite3.Connection) -> None:
    """Lower-quality renditions of a file, served at /<id>/<type>/<quality>."""
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS file_variants (
            file_key TEXT NOT NULL REFERENCES files(file_key),
            quality TEXT NOT NULL,
            path TEXT NOT NULL,
            PRIMARY KEY (file_key, quality)
        ) WITHOUT ROWID;
        """
    )


def _delete_orphaned_files(connection: sqlite3.Connection) -> None:
    connection.execute(
        "DELETE FROM file_variants WHERE NOT EXISTS ("
        "SELECT 1 FROM resources WHERE resources.file_key = file_variants.file_key)"
    )
    connection.execute(
        "DELETE FROM files WHERE NOT EXISTS ("
        "SELECT 1 FROM resources WHERE resources.file_key = files.file_key)"
    )


def _insert_resources(
    connection,
    resource_groups,
    progress,
    allowed_collections=None,
    issue_reporter=None,
    video_fallback_quality=None,
):
    if video_fallback_quality is not None:
        validate_quality_name(video_fallback_quality)
    available = Counter()
    missing = Counter()
    collection_types = set()
    reported_missing_files = set()
    video_fallback_paths = {}
    last_file = None
    processed = 0
    for group_name, resources in resource_groups:
        for resource in resources:
            processed += 1
            if progress is not None and processed % 100_000 == 0:
                progress(processed)
            if (
                allowed_collections is not None
                and resource.collection not in allowed_collections
            ):
                raise ValueError(
                    f"Resource collection {resource.collection!r} is not selected"
                )
            counter_key = f"{resource.collection}:{resource.element_type}"
            try:
                _validate_resource(resource)
            except InvalidVideoBoundsError as exc:
                missing[counter_key] += 1
                if issue_reporter is not None:
                    issue_reporter(
                        {
                            "status": "ignored",
                            "reason": "invalid_video_bounds",
                            "message": str(exc),
                            "collection": resource.collection,
                            "resource_id": resource.resource_id,
                            "element_type": resource.element_type,
                            "file_key": resource.file_key,
                            "file_path": resource.file_path,
                            "start_seconds": resource.start_seconds,
                            "end_seconds": resource.end_seconds,
                        }
                    )
                continue
            file_path = resource.file_path
            if file_path is None or not os.path.isfile(file_path):
                file_path = None
                if video_fallback_quality is not None and resource.media_kind == "video":
                    fallback_key = (resource.collection, resource.file_key)
                    fallback_path = dict(resource.variant_paths).get(
                        video_fallback_quality
                    )
                    if fallback_path is not None and os.path.isfile(fallback_path):
                        if (
                            issue_reporter is not None
                            and fallback_key not in video_fallback_paths
                        ):
                            issue_reporter(
                                {
                                    "status": "fallback",
                                    "reason": "missing_original_video",
                                    "collection": resource.collection,
                                    "resource_id": resource.resource_id,
                                    "element_type": resource.element_type,
                                    "file_key": resource.file_key,
                                    "original_file_path": resource.file_path,
                                    "quality": video_fallback_quality,
                                    "file_path": fallback_path,
                                }
                            )
                        video_fallback_paths[fallback_key] = fallback_path
                        file_path = fallback_path
                    else:
                        # The whole-video resource provides variants before its shots.
                        file_path = video_fallback_paths.get(fallback_key)
            if file_path is None:
                missing[counter_key] += 1
                missing_file = (
                    resource.file_key,
                    resource.file_path,
                    resource.media_kind,
                )
                if (
                    issue_reporter is not None
                    and missing_file not in reported_missing_files
                ):
                    issue_reporter(
                        {
                            "status": "ignored",
                            "reason": "missing_file",
                            "collection": resource.collection,
                            "resource_id": resource.resource_id,
                            "element_type": resource.element_type,
                            "file_key": resource.file_key,
                            "file_path": resource.file_path,
                            "media_kind": resource.media_kind,
                        }
                    )
                    reported_missing_files.add(missing_file)
                continue
            current_file = (
                resource.file_key,
                file_path,
                resource.media_kind,
            )
            if current_file != last_file:
                connection.execute(
                    "INSERT OR IGNORE INTO files(file_key, path, media_kind) "
                    "VALUES (?, ?, ?)",
                    current_file,
                )
                last_file = current_file
            try:
                connection.execute(
                    "INSERT INTO resources("
                    "collection, resource_id, element_type, file_key, "
                    "start_seconds, end_seconds"
                    ") VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        resource.collection,
                        resource.resource_id,
                        resource.element_type,
                        resource.file_key,
                        resource.start_seconds,
                        resource.end_seconds,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise ValueError(
                    "Conflicting media resource "
                    f"{resource.collection}/{resource.resource_id}/"
                    f"{resource.element_type} from {group_name}"
                ) from exc
            available[counter_key] += 1
            collection_types.add((resource.collection, resource.element_type))
            for quality, variant_path in resource.variant_paths:
                variant_type = f"{resource.element_type}/{quality}"
                variant_key = f"{resource.collection}:{variant_type}"
                if variant_path is None or not os.path.isfile(variant_path):
                    missing[variant_key] += 1
                    if issue_reporter is not None:
                        issue_reporter(
                            {
                                "status": "ignored",
                                "reason": "missing_variant",
                                "collection": resource.collection,
                                "resource_id": resource.resource_id,
                                "element_type": resource.element_type,
                                "quality": quality,
                                "file_key": resource.file_key,
                                "file_path": variant_path,
                            }
                        )
                    continue
                connection.execute(
                    "INSERT OR IGNORE INTO file_variants(file_key, quality, path) "
                    "VALUES (?, ?, ?)",
                    (resource.file_key, quality, variant_path),
                )
                available[variant_key] += 1
                collection_types.add((resource.collection, variant_type))
    return available, missing, collection_types


def _store_metadata(connection, available, missing, generated_at):
    metadata = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "available_counts": json.dumps(dict(sorted(available.items()))),
        "missing_counts": json.dumps(dict(sorted(missing.items()))),
    }
    connection.executemany(
        "INSERT INTO manifest_metadata(key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        metadata.items(),
    )


def _create_temp_path(destination):
    temp_file = tempfile.NamedTemporaryFile(
        prefix=f".{destination.name}.",
        suffix=".tmp",
        dir=destination.parent,
        delete=False,
    )
    temp_path = Path(temp_file.name)
    temp_file.close()
    return temp_path


def build_manifest(
    output_path: str | os.PathLike[str],
    resource_groups: Iterable[tuple[str, Iterable[MediaResource]]],
    progress: Callable[[int], None] | None = None,
    allowed_collections: set[str] | None = None,
    issue_reporter: Callable[[dict], None] | None = None,
    status_reporter: Callable[[str], None] | None = None,
    *,
    video_fallback_quality: str | None = None,
) -> dict:
    destination = Path(output_path).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp_path = _create_temp_path(destination)
    connection = None
    try:
        connection = sqlite3.connect(temp_path)
        connection.execute("PRAGMA journal_mode=OFF")
        connection.execute("PRAGMA synchronous=OFF")
        connection.execute("PRAGMA foreign_keys=ON")
        _create_schema(connection)

        available, missing, collection_types = _insert_resources(
            connection,
            resource_groups,
            progress,
            allowed_collections=allowed_collections,
            issue_reporter=issue_reporter,
            video_fallback_quality=video_fallback_quality,
        )

        generated_at = datetime.now(timezone.utc).isoformat()
        _store_metadata(connection, available, missing, generated_at)
        connection.executemany(
            "INSERT INTO collection_types(collection, element_type) VALUES (?, ?)",
            sorted(collection_types),
        )
        if status_reporter is not None:
            status_reporter("Validating media manifest")
        foreign_key_errors = connection.execute("PRAGMA foreign_key_check").fetchall()
        if foreign_key_errors:
            raise ValueError(f"Manifest has foreign-key errors: {foreign_key_errors[:5]}")
        if status_reporter is not None:
            status_reporter("Committing media manifest")
        connection.commit()
        connection.close()
        connection = None
        os.replace(temp_path, destination)
        return {
            "path": str(destination),
            "generated_at": generated_at,
            "available": dict(sorted(available.items())),
            "missing": dict(sorted(missing.items())),
        }
    except BaseException:
        if connection is not None:
            connection.close()
        temp_path.unlink(missing_ok=True)
        raise


def update_manifest(
    output_path: str | os.PathLike[str],
    resource_groups: Iterable[tuple[str, Iterable[MediaResource]]],
    collections: Iterable[str],
    progress: Callable[[int], None] | None = None,
    issue_reporter: Callable[[dict], None] | None = None,
    status_reporter: Callable[[str], None] | None = None,
    *,
    video_fallback_quality: str | None = None,
) -> dict:
    destination = Path(output_path).resolve()
    selected = tuple(dict.fromkeys(collections))
    if not selected:
        raise ValueError("At least one collection must be selected")
    if any(not name or "/" in name or "\x00" in name for name in selected):
        raise ValueError(f"Invalid collection selection: {selected!r}")
    if not destination.is_file():
        summary = build_manifest(
            destination,
            resource_groups,
            progress=progress,
            allowed_collections=set(selected),
            issue_reporter=issue_reporter,
            status_reporter=status_reporter,
            video_fallback_quality=video_fallback_quality,
        )
        summary["updated_collections"] = list(selected)
        return summary

    temp_path = _create_temp_path(destination)
    connection = None
    try:
        if status_reporter is not None:
            status_reporter("Copying existing manifest")
        shutil.copy2(destination, temp_path)
        connection = sqlite3.connect(temp_path)
        connection.execute("PRAGMA journal_mode=OFF")
        connection.execute("PRAGMA synchronous=OFF")
        connection.execute("PRAGMA foreign_keys=ON")
        metadata = dict(
            connection.execute("SELECT key, value FROM manifest_metadata")
        )
        if metadata.get("schema_version") not in SUPPORTED_SCHEMA_VERSIONS:
            raise ValueError("Unsupported or missing media manifest schema")
        # Upgrade version 1 in place; _store_metadata records the new version.
        _create_variants_table(connection)

        # Version 1 manifests created before this index was introduced need it
        # for orphan cleanup. Without it, the correlated lookup below becomes
        # prohibitively expensive for multi-million-row collections.
        if status_reporter is not None:
            status_reporter("Indexing existing manifest")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS resources_file_key_idx "
            "ON resources(file_key)"
        )

        if status_reporter is not None:
            status_reporter("Removing previous collection records")
        placeholders = ",".join("?" for _ in selected)
        connection.execute(
            f"DELETE FROM resources WHERE collection IN ({placeholders})",
            selected,
        )
        connection.execute(
            f"DELETE FROM collection_types WHERE collection IN ({placeholders})",
            selected,
        )
        _delete_orphaned_files(connection)

        if status_reporter is not None:
            status_reporter("Building media manifest")
        new_available, new_missing, new_types = _insert_resources(
            connection,
            resource_groups,
            progress,
            allowed_collections=set(selected),
            issue_reporter=issue_reporter,
            video_fallback_quality=video_fallback_quality,
        )
        connection.executemany(
            "INSERT INTO collection_types(collection, element_type) VALUES (?, ?)",
            sorted(new_types),
        )
        if status_reporter is not None:
            status_reporter("Removing orphaned file records")
        _delete_orphaned_files(connection)

        available = Counter(json.loads(metadata.get("available_counts", "{}")))
        missing = Counter(json.loads(metadata.get("missing_counts", "{}")))
        for counts in (available, missing):
            for key in list(counts):
                if key.partition(":")[0] in selected:
                    del counts[key]
        available.update(new_available)
        missing.update(new_missing)
        generated_at = datetime.now(timezone.utc).isoformat()
        _store_metadata(connection, available, missing, generated_at)

        if status_reporter is not None:
            status_reporter("Validating media manifest")
        foreign_key_errors = connection.execute("PRAGMA foreign_key_check").fetchall()
        if foreign_key_errors:
            raise ValueError(f"Manifest has foreign-key errors: {foreign_key_errors[:5]}")
        if status_reporter is not None:
            status_reporter("Committing media manifest")
        connection.commit()
        connection.close()
        connection = None
        os.replace(temp_path, destination)
        return {
            "path": str(destination),
            "generated_at": generated_at,
            "updated_collections": list(selected),
            "available": dict(sorted(available.items())),
            "missing": dict(sorted(missing.items())),
        }
    except BaseException:
        if connection is not None:
            connection.close()
        temp_path.unlink(missing_ok=True)
        raise
