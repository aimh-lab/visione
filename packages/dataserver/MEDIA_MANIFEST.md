# Media manifest

The dataserver resolves public media URLs through an indexed SQLite manifest.
Nginx never reads collection metadata or filesystem conventions directly.

Build or refresh the manifest from the core environment:

```bash
cd packages/core
.venv/bin/python build_media_manifest.py
```

The command loads `lsc`, `lsc26`, the combined `v3c`, `mvk`, and `lhe` loaders, writes a
temporary database, validates it, and atomically replaces
`../dataserver/nginx/generated/media.sqlite`. Missing files are reported and
their endpoints are omitted.

Start the services after the first build:

```bash
cd ../dataserver/nginx
docker compose up --build -d
```

After later manifest refreshes, only the resolver must reopen the database:

```bash
cd ../../core
.venv/bin/python build_media_manifest.py --collection v3c

cd ../dataserver/nginx
docker compose restart media-resolver
```

`--collection` updates only the selected collection in an atomic copy of the
current database. It may be repeated to update multiple collections. Omit it
to rebuild the complete manifest. If the manifest does not exist, a selective
command creates it with only the selected collection or collections; later
selective commands can add or refresh the others.

To serve a configured rendition when the original video is missing, pass
`--video-fallback-quality` with its quality name. For example, from
`packages/core`:

```bash
.venv/bin/python build_media_manifest.py --collection v3c --video-fallback-quality medium
```

The flag works for full builds and selective updates. Originals take precedence
when available. Otherwise, the selected rendition serves both the default
`/video` URL and its own quality URL, for whole videos and shots. Other
available renditions keep their quality URLs. If the selected rendition is also
missing, the video is omitted. Fallbacks are logged once per source video as
`missing_original_video`.

Each run writes a JSON Lines problem log next to the database as `media.log`.
It includes ignored missing files, invalid video bounds, the final summary, and
failure tracebacks. Use `--log /path/to/build.log` to choose another location.

Canonical V3C URLs (original quality) are:

```text
/v3c/19826/video
/v3c/19826_534/video
/v3c/19826_534/image
```

Shot-video requests may include a non-negative `tpad` value to extend both
manifest boundaries. For example, `?tpad=1.5` changes `[start, end]` to
`[max(0, start - 1.5), end + 1.5]`. The parameter is ignored for whole videos
and images; invalid values return HTTP 400.

Video requests may also provide `start` and an optional `end`. They are
absolute offsets for whole-video IDs and offsets relative to the selected shot
start for shot IDs. With no `end`, whole videos continue to the physical end,
while shots continue to their selected shot end. Explicit ranges may extend
beyond the shot into adjacent shots. When combined with `tpad`, relative
offsets use the padded shot start as their origin. Providing `end` without
`start`, or providing an invalid range, returns HTTP 400.

## Quality levels

`/<collection>/<id>/video` and `/<collection>/<id>/image` serve the original
quality by default. Pre-built lower-quality renditions are served by appending
the quality name:

```text
/v3c/04567/video/medium
/v3c/04567_12/video/tiny?tpad=1.5
/v3c/20929_238/image/tiny
```

Shot bounds, `tpad`, `start`, and `end` work exactly as for the original
(renditions keep the original duration). A quality that is not available for
the requested element returns HTTP 404.

Renditions are configured per loader (`packages/core/configs/loader/*.yaml`) as
quality name to path template, and recorded in the manifest's `file_variants`
table (manifest schema version 2):

```yaml
video_qualities:
  medium: "/data1/v3c-common-data/resized-videos/medium/{video_id}-medium.mp4"
  tiny: "/data1/v3c-common-data/resized-videos/tiny/{video_id}-tiny.mp4"
image_qualities:   # also accepts {scene_number} and {shot_id} (padded like the keyframe)
  tiny: "/data1/v3c-collection/thumbnails/{video_id}/{video_id}-{shot_id}.jpg"
```

Missing renditions are logged as `missing_variant` in `media.log` and counted
under `<collection>:<type>/<quality>`. `/discovery` keeps its
`{collection: [element types]}` shape and lists each available quality as an
extra element type, e.g. `{"v3c": ["image", "image/tiny", "video", "video/medium",
"video/tiny"]}`. A selective `--collection` update upgrades a version 1
manifest in place.

New media roots must also be mounted read-only into the nginx container under
`/media` (see `nginx/docker-compose.yaml`).
