from __future__ import annotations

import json
import math
import os
import sqlite3
import threading
from pathlib import Path
from urllib.parse import quote, urlencode

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response


# Manifest schema "2" adds file_variants (lower-quality renditions); "1" has none.
SUPPORTED_SCHEMA_VERSIONS = {"1", "2"}


class ManifestResolver:
    def __init__(self, manifest_path: str, allowed_roots: tuple[str, ...]):
        self.manifest_path = str(Path(manifest_path).resolve())
        self.allowed_roots = tuple(str(Path(root).resolve()) for root in allowed_roots)
        self._local = threading.local()
        connection = self._connect()
        metadata = dict(connection.execute("SELECT key, value FROM manifest_metadata"))
        if metadata.get("schema_version") not in SUPPORTED_SCHEMA_VERSIONS:
            raise RuntimeError("Unsupported or missing media manifest schema")
        self.has_variants = (
            connection.execute(
                "SELECT 1 FROM sqlite_master "
                "WHERE type = 'table' AND name = 'file_variants'"
            ).fetchone()
            is not None
        )
        connection.close()
        self.metadata = metadata

    def _connect(self):
        uri = Path(self.manifest_path).as_uri() + "?mode=ro&immutable=1"
        connection = sqlite3.connect(uri, uri=True, check_same_thread=False)
        connection.row_factory = sqlite3.Row
        return connection

    def _connection(self):
        connection = getattr(self._local, "connection", None)
        if connection is None:
            connection = self._connect()
            self._local.connection = connection
        return connection

    def _validate_path(self, file_path):
        resolved = str(Path(file_path).resolve())
        if not any(
            os.path.commonpath((resolved, root)) == root for root in self.allowed_roots
        ):
            raise RuntimeError(f"Manifest path is outside allowed roots: {file_path}")
        return resolved

    @staticmethod
    def _parse_manual_range(start, end):
        if start is None and end is None:
            return None
        if start is None:
            raise ValueError("start is required when end is provided")
        try:
            parsed_start = float(start)
            parsed_end = None if end is None else float(end)
        except (TypeError, ValueError) as exc:
            raise ValueError(
                "start and end must be finite, non-negative numbers"
            ) from exc
        if (
            not math.isfinite(parsed_start)
            or parsed_start < 0
            or (
                parsed_end is not None
                and (
                    not math.isfinite(parsed_end)
                    or parsed_end <= parsed_start
                )
            )
        ):
            raise ValueError(
                "start and end must be finite and satisfy "
                "0 <= start < end when end is provided"
            )
        return parsed_start, parsed_end

    def resolve(
        self,
        collection,
        resource_id,
        element_type,
        tpad=None,
        start=None,
        end=None,
        quality=None,
    ):
        if quality is None:
            row = self._connection().execute(
                "SELECT f.path, f.media_kind, r.start_seconds, r.end_seconds "
                "FROM resources AS r JOIN files AS f USING(file_key) "
                "WHERE r.collection = ? AND r.resource_id = ? AND r.element_type = ?",
                (collection, resource_id, element_type),
            ).fetchone()
        elif not self.has_variants:
            row = None
        else:
            # A lower-quality rendition of the same file: same media kind and,
            # for shots, the same time bounds as the original.
            row = self._connection().execute(
                "SELECT v.path, f.media_kind, r.start_seconds, r.end_seconds "
                "FROM resources AS r "
                "JOIN files AS f USING(file_key) "
                "JOIN file_variants AS v USING(file_key) "
                "WHERE r.collection = ? AND r.resource_id = ? "
                "AND r.element_type = ? AND v.quality = ?",
                (collection, resource_id, element_type, quality),
            ).fetchone()
        if row is None:
            return None

        file_path = self._validate_path(row["path"])
        encoded_path = quote(file_path.lstrip("/"), safe="/-._~")
        redirect = f"/_media/{row['media_kind']}/{encoded_path}"
        if row["media_kind"] != "video":
            return redirect

        manual_range = self._parse_manual_range(start, end)
        if row["start_seconds"] is not None:
            try:
                padding = 0.0 if tpad is None else float(tpad)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    "tpad must be a finite, non-negative number"
                ) from exc
            if not math.isfinite(padding) or padding < 0:
                raise ValueError("tpad must be a finite, non-negative number")
            selected_start = max(0.0, row["start_seconds"] - padding)
            if manual_range is None:
                resolved_start = selected_start
                resolved_end = row["end_seconds"] + padding
            else:
                relative_start, relative_end = manual_range
                resolved_start = selected_start + relative_start
                if relative_end is None:
                    resolved_end = row["end_seconds"] + padding
                    if resolved_start >= resolved_end:
                        raise ValueError(
                            "start must precede the selected shot end when end "
                            "is omitted"
                        )
                else:
                    resolved_end = selected_start + relative_end
        elif manual_range is not None:
            resolved_start, resolved_end = manual_range
        else:
            return redirect

        query = {"start": format(resolved_start, ".15g")}
        if resolved_end is not None:
            query["end"] = format(resolved_end, ".15g")
        redirect += "?" + urlencode(query)
        return redirect

    def discovery(self):
        rows = self._connection().execute(
            "SELECT collection, element_type FROM collection_types "
            "ORDER BY collection, element_type"
        )
        result = {}
        for collection, element_type in rows:
            result.setdefault(collection, []).append(element_type)
        return result

    def health(self):
        return {
            "status": "ok",
            "schema_version": self.metadata["schema_version"],
            "generated_at": self.metadata["generated_at"],
            "available_counts": json.loads(self.metadata["available_counts"]),
            "missing_counts": json.loads(self.metadata["missing_counts"]),
        }


def create_app(manifest_path=None, allowed_roots=None):
    path = manifest_path or os.environ.get(
        "MEDIA_MANIFEST_PATH", "/manifest/media.sqlite"
    )
    roots = allowed_roots or tuple(
        root
        for root in os.environ.get("MEDIA_ALLOWED_ROOTS", "/data1:/data2").split(":")
        if root
    )
    resolver = ManifestResolver(path, tuple(roots))
    application = FastAPI()

    @application.get("/resolve/{collection}/{resource_id}/{element_type}")
    @application.get("/resolve/{collection}/{resource_id}/{element_type}/{quality}")
    def resolve(
        collection: str,
        resource_id: str,
        element_type: str,
        quality: str | None = None,
        tpad: str | None = None,
        start: str | None = None,
        end: str | None = None,
    ):
        try:
            redirect = resolver.resolve(
                collection,
                resource_id,
                element_type,
                tpad=tpad,
                start=start,
                end=end,
                quality=quality,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc
        if redirect is None:
            raise HTTPException(status_code=404, detail="Media resource not found")
        return Response(headers={"X-Accel-Redirect": redirect})

    @application.get("/discovery")
    def discovery():
        return resolver.discovery()

    @application.get("/health")
    def health():
        return resolver.health()

    return application


def create_default_app():
    return create_app()
