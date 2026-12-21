# VISIONE Interaction Logs

Reference for analysing the logs written by VISIONE. It describes the files, their format, every logged action and the semantics needed to interpret them. The classification of the actions is defined in [HIERARCHY.md](HIERARCHY.md).

<!-- BEGIN:stats -->
_Log format version 1, hierarchy version 1.1-draft: 84 of 84 interactions are logged._
<!-- END:stats -->

## 1. Overview

VISIONE logs every user interaction that changes the system state or the search process, together with the result sets the user worked on. The logs are meant to support, after the fact:

- reconstructing a search session step by step;
- the analyses of B. Jäckl et al., *What Drove Success at the 15th Video Browser Showdown?* (ICMR '26): rank of the target per query, overlooks, time between queries, unique frames seen, time per interaction class;
- re-running any logged query on VISIONE: each query carries the exact request body sent to the backend.

Three kinds of files are written:

| File | One per | Contains |
|---|---|---|
| **Event log** | segment (about one task) | The chronological stream of events. |
| **Result log** | executed query | The request and the ranked results, in the order returned by the backend. |
| **Display log** | arrangement shown in a grid (result grid or video summary) | The keyframes in the order shown to the user, each with its display position and its backend rank. |

Every keyframe is identified in the same way in all three files (section 8, *Identifying a keyframe*): `item`, `frame_id` and `frame_t`.

The format follows the logs of the PraK system (a flat event stream `{timestamp, action, value, …}` plus one result file per query, referenced by `data_file`). The result log is also a valid DRES/VBS result log with extra fields.

All logging happens in the browser; nothing is sent to a server.

## 2. Folders, file names and segments

Logs are saved under the folder chosen by the user, in one sub-folder per user:

```
<user>/
├─ eventlog/<startTs>_<endTs>_<user>.json
├─ results/<ts>_<user>.json
└─ display/<ts>_<user>.json
```

- `<user>` is the DRES user name configured in VISIONE (or the member id, or `unknown-user`), with characters outside `a-z A-Z 0-9 . _ -` replaced by `-`.
- All timestamps, in file names and inside the files, are **Unix time in milliseconds** read from the clock of the user's computer.
- `data_file` and `display_file` values are paths relative to the user folder (e.g. `results/1769091715640_ann.json`).

### Segments

An event log file holds one **segment**: the events between two saves, within one page load.

- A segment starts when the page loads, and after every save.
- A save happens when the user resets VISIONE (click on the logo, then confirm), or presses *Save logs now* in *Settings › DRES*. A reset is normally done between two tasks, so a segment covers about one task. This is a convention of use, not a guarantee: use the timestamps to assign events to tasks (section 8).
- `<startTs>` and `<endTs>` are the timestamps of the first and the last event of the segment, not the time of the save.
- If the page is closed or reloaded without a reset, the segment stays in the browser and is written at the next save as its own file. Segments are never merged.
- A different user name starts a new segment.

Result and display files are named with the `timestamp` they contain. When two files of the same kind fall in the same millisecond, the later one gets the next millisecond in its name.

### Where the logs are before they are saved

Events and files are buffered in the browser (IndexedDB database `visione-vbs-logs`) and removed from it only after they have been written to disk successfully. *Settings › DRES* shows how many records are still in the browser.

- **Chrome and Edge**: the folder is asked once, at the first reset with DRES submission enabled (or with *Save logs now*), and remembered. Later resets save without asking.
- **Firefox and Safari** cannot write to a folder. *Export logs* downloads everything as one bundle file. Expand it into the layout above with:

  ```bash
  node docs/logging/tools/unpack-bundle.mjs <bundle.json> <output-folder>
  ```

  Exporting a bundle does not remove the logs from the browser; delete them from Settings once the bundle is safe.
- While the guided tour is running, nothing is logged.

## 3. Event log

A JSON array of events in chronological order. Every event is a flat object:

```json
{
  "timestamp": 1794590473642,
  "action": "query_submission.textual.text_query",
  "value": "a dog running on the beach",
  "queryId": "q-1794590473643-1",
  "trigger": "explicit",
  "request": { "query": { "item": "a dog running on the beach", "model": "smart", "k": 10000 }, "metadata_to_retrieve": [] },
  "translation": { "applied": false, "steps": [] },
  "steps": 1,
  "modality": "text"
}
```

| Key | Meaning |
|---|---|
| `timestamp` | When the interaction happened (Unix ms). |
| `action` | What happened: the id of a leaf of the interaction hierarchy, or a system record (`system.*`). |
| `value` | The main value of the action (query text, keyframe id, video id, …); its meaning per action is in section 5. |
| other keys | Attributes from the shared vocabulary of section 4. Only the attributes listed for the action can appear; empty ones are omitted. |

The **class** of an event is the first part of its `action`: `formulation`, `query_submission`, `traversing`, `answer_submission`, `browsing`, `other`, or `system`. The second part of `browsing.*` tells `inter_video` from `intra_video`.

The first event of every file is `system.segment_start`, which describes the session (section 6).

Events are sorted by `timestamp`. An interaction with a duration (a hover, a shot preview) is stamped with the moment it *started*, and `durationMs` gives its length. A scroll or `system.viewport` is stamped when the grid stopped moving; the view lasts until the next one with the same `view`.

## 4. Attribute vocabulary

Every attribute has one meaning wherever it appears.

<!-- BEGIN:attributes -->
| Attribute | Type | Meaning |
|---|---|---|
| `queryId` | string | Identifier of an executed search. Links a Query Submission event to its system.query_result, to system.display records and to the result/display files. Browsing events carry the queryId of the result set they refer to. |
| `displayId` | string | Identifier of a display file. Events about a grid carry the displayId of the display file describing what the grid showed; position refers to it. |
| `trigger` | string | Why a search was executed: 'explicit' (Search button or Enter) or the id of the leaf whose gesture caused it. |
| `request` | object | Exact JSON body sent to the backend (POST /search for queries). Re-sending it reproduces the query. |
| `translation` | object | Automatic translation state of a query: {applied: boolean, steps: [{step (1-based), original, translated}]}. |
| `steps` | integer | Number of enabled query steps in the submitted query. |
| `modality` | string | Content modality of the submitted query: text \| image \| multimodal \| metadata. |
| `filters` | string[] | Metadata filter families used in the query: time, location, sensor, identifier, other. |
| `feedback` | object | Relevance feedback sent with the query: {positive: n, negative: n} (the labelled ids are in request). |
| `item` | string | DRES media item the keyframe belongs to: the video id for video collections (V3C, LHE, MVK); for image collections (LSC) the image id itself, equal to frame_id. |
| `frame_id` | string | VISIONE identifier of the keyframe (image) shown, e.g. '14062_78'. Specific to VISIONE: use item and frame_t to compare with other systems. |
| `frame_t` | number | Time in seconds, from the start of item, at which frame_id appears (the dataset's declared item time, e.g. middle_time_seconds). Absent for image collections and when unknown. |
| `group` | string | Image collections only: the group of images a summary or slideshow covers (e.g. the LSC hour bucket '20190101_12'). For video collections the video is given as item. |
| `rank` | integer | 1-based rank of the keyframe in the backend result set of queryId (for temporal queries, the rank of its tuple), as in the result file. Not the on-screen position. |
| `position` | integer | 1-based position of the keyframe in the displayed order, counted left to right and top to bottom, as in the display file displayId. |
| `view` | string | Grid the event happened in: results \| summary. |
| `first` | integer | Smallest display position on screen (1-based; the position of the display file named by displayId). |
| `last` | integer | Largest display position on screen (1-based). |
| `durationMs` | integer | Duration of the interaction in milliseconds; the interaction started at timestamp - durationMs. |
| `step` | integer | 1-based number of the query step the action applies to (the first step is 1), as shown in the UI. |
| `text` | string | Text content (query step text, answer text, question). |
| `keystrokes` | integer | Number of input events of the formulation: each typed character, deletion, paste or undo counts one, whatever its length. The sum of inserts, deletes and pastes, plus undo/redo. |
| `inserts` | integer | Input events of the formulation that typed text (characters, new lines, IME composition, autocorrect). |
| `deletes` | integer | Input events of the formulation that deleted text (backspace, delete, cut). |
| `pastes` | integer | Input events of the formulation that pasted or dropped text, each counting one whatever its length. |
| `editMs` | integer | Time from the first to the last input event of the formulation, in milliseconds: how long the user took to write the text. |
| `awayMs` | integer | On page_visibility "visible": how long the page was hidden, in milliseconds. |
| `enabled` | boolean | New on/off state after the action. |
| `origin` | string | UI element the gesture came from: grid \| image_viewer \| keyboard \| player \| slideshow \| summary \| feedback_list \| pinned \| toolbar \| drop. |
| `kind` | string | Variant of the action; allowed values are given in the leaf definition. |
| `from` | number\|string | Previous value (1-based index or step number, frame_id, setting value, previous collection name, or the text of a query step when the user started editing it; absent when the step was empty). Playback positions use from_t. |
| `to` | number\|string | New value (1-based index or step number, or setting value). Playback positions use t. |
| `via` | string | Control used: timeline \| keyframe \| wheel \| key \| button \| start \| drag. |
| `t` | number | Playback position of the player in seconds from the start of item (not necessarily a keyframe: see frame_t). |
| `from_t` | number | Playback position in seconds before the action (seek, frame step); t is the position after it. |
| `viewer` | string | Viewer that was opened or closed: video \| slideshow. |
| `scope` | string | Scope of a video summary: video \| hour \| day. |
| `field` | string | Metadata field of a filter (e.g. year, location_country, video_id). |
| `token` | string | Metadata filter as typed/stored (e.g. 'y:2019'). |
| `polarity` | string | positive \| negative. |
| `name` | string | Name of a model, method, template, example or panel. |
| `direction` | string | back \| forward \| previous \| next \| unknown. |
| `moveBy` | string | What a keyboard move skipped over: frame (previous/next keyframe in display order) \| row (first keyframe of the previous/next row) \| group (first keyframe of the previous/next video or metadata group, e.g. dive site). |
| `all` | boolean | True when the action applied to all items at once. |
| `count` | integer | Number of items involved (keyframes, steps, files, or repeated frame steps). |
| `submissionId` | string | Identifier linking an Answer Submission event to its system.submission_result. |
| `evaluationId` | string | DRES evaluation the answer was sent to. Absent when DRES submission is disabled. |
| `challengeType` | string | Task type selected in VISIONE when the event happened (KIS, AVS, Q&A, ...). Absent when DRES submission is disabled. |
| `changes` | object | Changed settings as {key: newValue}. |
| `fileName` | string | Name of an uploaded file. |
| `url` | string | URL of an external image, or of the API service of the new collection (change_collection). |
| `videoAlreadySubmitted` | number | Frames of the same video already submitted in this session when another one is submitted (absent when none). In AVS the user confirmed a warning before sending. |
<!-- END:attributes -->

## 5. Actions

One table per class. *Logged* tells whether the current version of VISIONE writes the action.

<!-- BEGIN:actions -->
### Formulation

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `formulation.text_input.edit_text` | yes | The user types or edits the text of a query step. One event per formulation, however many pauses it has: written when the text is searched or the steps change (removed, moved, cleared), stamped at the first input event, with the text of the step before the first input (`from`) and its final text (`value`). A metadata filter typed inline is removed from the text and logged as Add Filter. | Text of the step at the end of the formulation. | `step`, `from`, `keystrokes`, `inserts`, `deletes`, `pastes`, `editMs` |
| `formulation.text_input.clear_text` | yes | The text of one step is deleted with its clear button; images and filters of the step are kept. | Text that was cleared. | `step` |
| `formulation.text_input.toggle_auto_translate` | yes | Automatic translation of the query text into English is switched on or off. The translation itself is done by the system at submission time and is logged as an attribute of the Query Submission event. | New state: true \| false. | `enabled` |
| `formulation.query_steps.add_step` | yes | A new empty query step is appended. | 1-based number of the new step. | `step` |
| `formulation.query_steps.remove_step` | yes | A query step is deleted. | Text of the removed step. | `step` |
| `formulation.query_steps.toggle_step` | yes | A query step is excluded from or re-included in the query without deleting it. | New state: true \| false. | `step`, `enabled` |
| `formulation.query_steps.reorder_step` | yes | Two steps are swapped (arrow buttons) or a step is moved by drag and drop, changing the temporal order. | '<from>-><to>' 1-based step numbers. | `from`, `to`, `kind` |
| `formulation.query_steps.clear_all` | yes | Text, images and filters of all steps are cleared at once (results are kept). | Number of steps cleared. | `count` |
| `formulation.model_selection.change_model` | yes | The set of text or image models used by a step changes (attribute: kind = text \| image). | Selected models, comma separated. | `step`, `kind` |
| `formulation.metadata_filters.add_filter` | yes | One or more metadata filters are added to a step, through a filter dialog (kind = dialog) or by typing them in the step text with the shortcut syntax, e.g. 'y:2019' (kind = inline). Families: time, location, sensor, identifier. | Filter token(s) added, space separated. | `step`, `field`, `token`, `kind` |
| `formulation.metadata_filters.edit_filter` | yes | An existing metadata filter chip is modified. | Filter token(s) after the edit. | `step`, `field`, `token`, `from` |
| `formulation.metadata_filters.remove_filter` | yes | A single metadata filter is removed by clicking the x on its chip. | Filter token(s) removed. | `step`, `field`, `token` |
| `formulation.image_input.upload_file` | yes | A local image file is attached to a step. | Name of the uploaded file. | `step`, `fileName` |
| `formulation.image_input.image_url` | yes | An image URL is attached to a step. | Image URL. | `step`, `url` |
| `formulation.image_input.pick_from_results` | yes | The user enters the picker mode and selects a result keyframe to attach to a step. | frame_id of the picked keyframe. | `step`, `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position` |
| `formulation.image_input.drag_to_step` | yes | A result keyframe (or an image of another step) is dragged onto a step: it is attached to the step (kind = attach) or replaces the step's similarity image (kind = replace). | frame_id of the dragged keyframe. | `step`, `kind`, `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position` |
| `formulation.image_input.remove_image` | yes | An attached or similarity image is removed from a step, with its remove button or because it was dragged to another step. | frame_id or local id of the removed image. | `step` |
| `formulation.state_based.relevance_feedback.add_positive` | yes | A keyframe is marked as relevant (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| summary). | frame_id of the labelled keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `origin` |
| `formulation.state_based.relevance_feedback.add_negative` | yes | A keyframe is marked as not relevant. | frame_id of the labelled keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `origin` |
| `formulation.state_based.relevance_feedback.remove_label` | yes | A positive or negative label is removed: by labelling the keyframe again with the same polarity, or from the feedback lists (attribute: polarity). Labelling with the opposite polarity is logged as Add Positive / Add Negative and replaces the previous label. | frame_id of the keyframe. | `item`, `frame_id`, `frame_t`, `polarity`, `origin` |
| `formulation.state_based.relevance_feedback.add_submitted_positives` | yes | All previously submitted keyframes are added as positives in one action. | Number of keyframes added. | `count` |
| `formulation.state_based.relevance_feedback.toggle_feedback` | yes | Relevance feedback is switched on or off for subsequent queries. | New state: true \| false. | `enabled` |
| `formulation.state_based.relevance_feedback.change_method` | yes | The relevance feedback algorithm is changed. | New method name. | `name`, `from` |

### Query Submission

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `query_submission.textual.text_query` | yes | One enabled step whose content is text only (metadata filters may be attached as attribute). | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.textual.temporal_text_query` | yes | Two or more enabled steps, all with text-only content (metadata filters may be attached as attribute). | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.textual.metadata_query` | yes | One enabled step containing only metadata filters, with no text and no image. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.textual.temporal_metadata_query` | yes | Two or more enabled steps, all containing only metadata filters. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.multimodal.multimodal_query` | yes | One enabled step containing both text and an example image. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.multimodal.temporal_multimodal_query` | yes | Two or more enabled steps where text and images both occur, in the same step or in different steps. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.state_based.visual_similarity_query` | yes | One enabled step whose content is an example image only. Also the leaf of one-gesture 'more like this' searches (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| drop). | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback`, `origin` |
| `query_submission.state_based.temporal_visual_similarity_query` | yes | Two or more enabled steps, all with image-only content. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.state_based.relevance_feedback_query` | yes | The query is executed with relevance feedback enabled and at least one labelled keyframe. Takes precedence over all other types; structure and modality remain attributes. | Text of the enabled steps joined with ' >> ' (image steps as 'image:<frame_id>'). | `queryId`, `trigger`, `request`, `translation`, `steps`, `modality`, `filters`, `feedback` |
| `query_submission.qa_agent.ask` | yes | A natural-language question is sent to the QA agent. | Question text. | `text` |
| `query_submission.qa_agent.stop` | yes | A running QA agent answer is interrupted, by the user or by a reset. | Question being answered. | `durationMs` |
| `query_submission.reset.reset_application` | yes | Query, results and feedback are cleared after confirmation. | Empty. | `origin` |
| `query_submission.reset.clear_results` | yes | The current result set is cleared, the query is kept. | Empty. | `queryId` |

### Traversing

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `traversing.session_history.history_navigation` | yes | Browser back or forward restores a previous query state (attribute: direction, when determinable). | URL query string of the restored state. | `direction` |
| `traversing.session_history.restore_recent_search` | yes | A query from the recent-searches list is restored. | Text of the restored query (steps joined with ' >> '). | `steps` |
| `traversing.saved_queries.load_template` | yes | A user-saved query template replaces the current query and its results are shown. | Template name. | `name`, `steps` |
| `traversing.saved_queries.load_example` | yes | A built-in example query from the welcome screen replaces the current query and its results are shown. | Text of the example query (steps joined with ' >> '). | `steps` |

### Answer Submission

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `answer_submission.frame_answer` | yes | A keyframe or a player timestamp is submitted (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| summary). | frame_id of the submitted keyframe (or of the nearest keyframe for player submissions). | `submissionId`, `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `t`, `origin`, `challengeType`, `videoAlreadySubmitted` |
| `answer_submission.text_answer` | yes | A textual answer is submitted (Q&A tasks). | Submitted answer text. | `submissionId`, `text`, `challengeType` |

### Browsing

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `browsing.inter_video.inspection.scroll` | yes | The user scrolls the result grid (wheel, touch, scrollbar, scroll keys, scroll-to-top button). One event once the grid stops moving, with the range of display positions now on screen; the keyframes are in the display file. Changes the user did not make (the first view of a display, back to the top after a search, a resize) are system.viewport records. | Range of the display positions on screen, '<first>-<last>'. | `queryId`, `displayId`, `view`, `first`, `last` |
| `browsing.inter_video.inspection.hover` | yes | The pointer rests on a result keyframe. One event per keyframe, stamped when the pointer entered, with the time it stayed on it; leaving and coming back within 1 s without resting on another keyframe is the same hover. Hovers shorter than 300 ms (the pointer passing over) are not logged. | frame_id of the hovered keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `durationMs` |
| `browsing.inter_video.inspection.move_selection` | yes | The keyboard selection moves across the grid without opening the image viewer (attribute: moveBy = frame \| row \| group). | frame_id of the newly selected keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `direction`, `moveBy` |
| `browsing.inter_video.inspection.image_viewer.open` | yes | A result keyframe is opened in the enlarged image viewer. | frame_id of the opened keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `origin` |
| `browsing.inter_video.inspection.image_viewer.navigate` | yes | The image viewer moves to the previous/next result, or to the first keyframe of the previous/next row or group (attribute: moveBy). | frame_id of the keyframe now shown. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `from`, `direction`, `moveBy` |
| `browsing.inter_video.inspection.image_viewer.close` | yes | The image viewer is closed. | frame_id shown when closing. | `item`, `frame_id`, `frame_t`, `durationMs` |
| `browsing.inter_video.inspection.close_up.enlarge_keyframes` | yes | Keyframes in the grid are made larger (fewer per row). | New keyframe size. | `view`, `from`, `to` |
| `browsing.inter_video.inspection.close_up.shrink_keyframes` | yes | Keyframes in the grid are made smaller (more per row). | New keyframe size. | `view`, `from`, `to` |
| `browsing.inter_video.arrangement.group_by` | yes | The grouping mode changes (e.g. by rank, by video, by date, by a metadata field such as dive site or dive session). | New grouping mode (the value configured in the dataset's runtime profile, e.g. byrank, byvideo, bydivesite). | `from`, `to`, `queryId` |
| `browsing.inter_video.arrangement.sort` | yes | The ordering of the result set changes. | New sort mode: relevance \| time_asc \| time_desc \| id. | `from`, `to`, `queryId` |
| `browsing.inter_video.load_video_summary` | yes | The keyframes of a video, or of all videos in the same hour/day, are shown in the summary view (attribute: scope = video \| hour \| day). Covers opening the summary and changing its scope. | Video (or, for image collections, group) whose summary is loaded. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `group`, `scope`, `origin` |
| `browsing.inter_video.pinning.pin_image` | yes | A keyframe is added to the pinned images. | frame_id of the pinned keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `origin` |
| `browsing.inter_video.pinning.unpin_image` | yes | A pinned keyframe is removed, or all pinned images are cleared (attribute: all). | frame_id of the unpinned keyframe (empty when all). | `item`, `frame_id`, `frame_t`, `all` |
| `browsing.inter_video.pinning.open_pinned_image` | yes | A pinned keyframe is opened in the image viewer. | frame_id of the opened keyframe. | `item`, `frame_id`, `frame_t` |
| `browsing.intra_video.video_player.open` | yes | The player opens at a keyframe or at the video start (attribute: viewer = video \| slideshow; the slideshow replaces the video player for image collections or when configured). | Video (or, for image collections, group) opened. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `group`, `t`, `viewer`, `origin` |
| `browsing.intra_video.video_player.close` | yes | The player (video or slideshow) is closed. | Video (or, for image collections, group) closed. | `item`, `group`, `viewer`, `durationMs` |
| `browsing.intra_video.video_player.shot_preview` | yes | The shot around a keyframe is played in place over the grid (right click), without opening the player. Logged when the preview closes, stamped when it opened. | frame_id of the previewed keyframe. | `queryId`, `displayId`, `item`, `frame_id`, `frame_t`, `rank`, `position`, `durationMs` |
| `browsing.intra_video.video_player.play` | yes | Playback starts. | item. | `item`, `t` |
| `browsing.intra_video.video_player.pause` | yes | Playback stops. | item. | `item`, `t` |
| `browsing.intra_video.video_player.seek` | yes | The playback position jumps (attribute: via = timeline \| keyframe strip \| wheel \| key \| start = back to the point the player opened at \| drag = the timeline knob dragged, one event per drag). | item. | `item`, `frame_id`, `frame_t`, `from_t`, `t`, `via` |
| `browsing.intra_video.video_player.frame_step` | yes | Playback moves frame by frame, backward or forward. A held key or button is logged as one event, with the number of frames stepped in count. | item. | `item`, `from_t`, `t`, `count`, `direction` |
| `browsing.intra_video.video_player.change_speed` | yes | The playback rate changes. | New playback rate. | `item`, `from`, `to` |
| `browsing.intra_video.video_player.change_volume` | yes | Volume changes or audio is muted/unmuted. | New volume (0-1), or 'muted' / 'unmuted'. | `item`, `from`, `to` |
| `browsing.intra_video.summary_inspection.scroll` | yes | The user scrolls the summary grid (wheel, touch, scrollbar, scroll keys). One event once the grid stops moving, with the range of display positions now on screen; the keyframes are in the summary's display file. Changes the user did not make (the first view, VISIONE scrolling to the selected keyframe) are system.viewport records. | Range of the display positions on screen, '<first>-<last>'. | `displayId`, `view`, `first`, `last` |
| `browsing.intra_video.summary_inspection.hover` | yes | The pointer rests on a summary keyframe. Same rules as the results Hover. | frame_id of the hovered keyframe. | `displayId`, `item`, `frame_id`, `frame_t`, `position`, `durationMs` |
| `browsing.intra_video.summary_inspection.open_frame` | yes | A summary keyframe is opened in the image viewer. | frame_id of the opened keyframe. | `displayId`, `item`, `frame_id`, `frame_t`, `position` |
| `browsing.intra_video.summary_inspection.navigate_frame` | yes | The image viewer moves to the previous/next summary keyframe. | frame_id of the keyframe now shown. | `displayId`, `item`, `frame_id`, `frame_t`, `position`, `from`, `direction` |
| `browsing.intra_video.summary_inspection.close` | yes | The summary view is closed. | Video (or, for image collections, group) of the summary. | `item`, `group`, `scope`, `durationMs` |
| `browsing.intra_video.summary_inspection.pin_summary` | yes | The current video summary is pinned, unpinned or a pinned summary is reopened (attribute: op = pin \| unpin \| open). | Video (or, for image collections, group) of the summary. | `item`, `group`, `scope`, `kind` |
| `browsing.intra_video.slideshow.step` | yes | The slideshow moves to the previous or next keyframe (via = button \| timeline \| image_viewer), or autoplay advances it (via = autoplay). | frame_id of the keyframe now shown. | `item`, `frame_id`, `frame_t`, `group`, `to`, `direction`, `via` |
| `browsing.intra_video.slideshow.jump` | yes | The slideshow jumps to a keyframe via the timeline. | frame_id of the keyframe now shown. | `item`, `frame_id`, `frame_t`, `group`, `to`, `via` |
| `browsing.intra_video.slideshow.autoplay` | yes | Automatic advance is switched on/off or its delay changes. | 'on' \| 'off' \| new delay in ms. | `item`, `group`, `kind`, `enabled`, `to` |

### Other

| `action` | Logged | When | `value` | Other fields |
|---|---|---|---|---|
| `other.session.session_start` | yes | The application is loaded and logging starts (including the initial URL restore). | Page URL query string at load. | `challengeType`, `evaluationId` |
| `other.session.change_collection` | yes | The user switches to another collection (a named API service, one per dataset) from the toolbar. VISIONE then reloads on its API service: the next records belong to a new page load, whose segment_start settings name the collection. | Name of the new collection as set in Settings ("default" = the built-in API service). | `from`, `url` |
| `other.session.logging_paused` | yes | Logging is suspended during the guided tour and resumed afterwards. | 'paused' \| 'resumed'. | `kind` |
| `other.session.page_visibility` | yes | The VISIONE tab is hidden (another tab, window minimized, screen locked) or shown again. Window focus is not logged: it also changes with DevTools, the address bar or a confirmation dialog while the page stays in view. | 'hidden' \| 'visible'. | `awayMs` |
| `other.configuration.change_settings` | yes | Application settings change (attribute: changed keys and values). | Changed setting keys, comma separated. | `changes` |
| `other.configuration.change_challenge` | yes | The competition task type (KIS, AVS, Q&A, ...) is changed. | New challenge type. | `from`, `to` |
| `other.configuration.select_evaluation` | yes | The target DRES evaluation is selected. | New evaluation id. | `evaluationId`, `name` |
| `other.interface.toggle_panel` | yes | The left (query) or right (feedback and pins) side panel is shown or hidden. | Panel: left \| right. | `name`, `kind`, `enabled` |
| `other.interface.manage_saved` | yes | A query template is saved, renamed or deleted, or recent searches are removed (kind = save_template \| rename_template \| delete_template \| remove_recent_search \| clear_recent_searches). | Template name or recent-search text. | `kind`, `name` |
| `other.interface.manage_logs` | yes | Interaction logs are exported or deleted. | 'save' \| 'export' \| 'delete' \| 'change_folder'. | `kind`, `count` |

<!-- END:actions -->

## 6. System records

System records are not user gestures. They describe the session and the outcome of asynchronous operations, and are linked by an id to the event that caused them.

<!-- BEGIN:system -->
### `system.segment_start`

First record of every event log file. Describes the session the segment belongs to.

`value`: User folder name.

| Field | Meaning |
|---|---|
| `logVersion` | Version of this log format. |
| `hierarchyVersion` | Version of the interaction hierarchy. |
| `user` | User name used in file names. |
| `memberId` | DRES member/user id; absent if not known. |
| `segmentId` | Identifier of the segment (start timestamp of the segment). |
| `pageLoadId` | Identifier of the page load; segments of the same page load share it. |
| `challengeType` | Task type selected at segment start; absent when DRES submission is disabled. |
| `evaluationId` | DRES evaluation selected at segment start; absent when DRES submission is disabled or none is selected. |
| `settings` | Relevant settings at segment start (grouping, sorting, result limit, dedupe, translation, relevance feedback, models, collection name and its API service URL). |
| `userAgent` | Browser user agent. |
| `url` | Page URL query string. |

### `system.query_result`

Outcome of an executed search. One per Query Submission event with the same queryId.

`value`: Status: ok | cache | error | discarded (a newer query replaced it before the response was used).

| Field | Meaning |
|---|---|
| `queryId` | Query this result belongs to. |
| `elapsedMs` | Time from sending the request to receiving the response. |
| `count` | Number of results returned by the backend. |
| `logged` | Number of results written to the result file. |
| `data_file` | Relative path of the result file (for status 'cache', the file written when the query was first executed in this segment, if any). |
| `error` | Error message for status 'error'. |

### `system.display`

A logged grid (the result grid, or a video summary) was (re)built and a display file describing it was written. A summary opened again is a new display. The first system.viewport with the same displayId tells what was on screen.

`value`: Cause: query (a new result set) | group_by | sort | layout (another setting changed the order, e.g. the per-group cap) | summary (a video summary was opened).

| Field | Meaning |
|---|---|
| `displayId` | Identifier of the display; events about this grid carry it. |
| `view` | Grid described: results \| summary. |
| `queryId` | Results: query whose results are displayed. |
| `item` | Summary: video of the summary (video collections). |
| `group` | Summary: group of images of the summary (image collections). |
| `scope` | Summary: video \| hour \| day. |
| `display_file` | Relative path of the display file. |
| `count` | Number of keyframes in the displayed order. |
| `groupBy` | Results: grouping mode. |
| `sort` | Results: sort mode. |
| `dedupe` | Results: whether duplicate keyframes were removed when the result set was loaded. |

### `system.viewport`

What a logged grid shows on screen changed without a user scroll: the first view of a display (after any automatic positioning, e.g. the summary centred on the selected keyframe), VISIONE scrolling the grid by itself, or a resize. Written once the grid has not moved for 600 ms. User scrolls are the Scroll events.

`value`: Range of the display positions on screen, '<first>-<last>'.

| Field | Meaning |
|---|---|
| `displayId` | Display the positions refer to. |
| `view` | Grid: results \| summary. |
| `first` | Smallest display position on screen (1-based). |
| `last` | Largest display position on screen (1-based). |
| `cause` | display (first view of this display) \| auto_scroll (VISIONE scrolled the grid: back to the top, restored position, scroll to a keyframe) \| layout (resize, card size). |

### `system.submission_result`

Outcome of an Answer Submission event with the same submissionId.

`value`: Status: accepted | rejected | not_sent (the answer never reached DRES: submission disabled, cancelled by the user, or no evaluation selected) | error.

| Field | Meaning |
|---|---|
| `submissionId` | Submission this outcome belongs to. |
| `verdict` | DRES verdict, when returned. |
| `description` | DRES response message. |
| `elapsedMs` | Time from sending to receiving the response. |
| `evaluationId` | DRES evaluation the answer was sent to. |

### `system.summary_loaded`

Keyframes of a video summary were received.

`value`: Status: ok | error.

| Field | Meaning |
|---|---|
| `item` | Video of the summary (video collections). |
| `group` | Group of images of the summary (image collections). |
| `scope` | video \| hour \| day. |
| `count` | Number of keyframes loaded. |
| `elapsedMs` | Loading time. |

<!-- END:system -->

### How records link together

```
query_submission.* ──queryId──► system.query_result ──data_file──► results/<ts>_<user>.json
        │                                                                   ▲
        └──queryId──► system.display ──display_file──► display/<ts>_<user>.json (its data_file)
                            │
                            ├──displayId──► system.viewport, …scroll: positions first..last on screen
                            └──displayId──► browsing.* events on that grid (hover, image viewer, player, …)
                                            (they also carry the queryId of the result set)

answer_submission.* ──submissionId──► system.submission_result
```

## 7. Result log and display log

### Result log

A JSON array with one object (the DRES result-log shape, plus `queryId`, `action` and `request`):

```json
[{
  "timestamp": 1794590473658,
  "queryId": "q-1794590473643-1",
  "action": "query_submission.textual.text_query",
  "request": { "query": { "item": "a dog running on the beach", "model": "smart", "k": 10000 }, "metadata_to_retrieve": ["video_id", "middle_time_seconds"] },
  "sortType": "relevance/byvideo",
  "source": "rankingModel",
  "resultSetAvailability": "all",
  "events": [{ "timestamp": 1794590473658, "category": "TEXT", "type": "jointEmbedding", "value": "a dog running on the beach", "model": "smart" }],
  "results": [
    { "rank": 1, "score": 1, "item": "14062", "frame_id": "14062_78", "frame_t": 78.4 },
    { "rank": 2, "score": 0.9967, "item": "00101", "frame_id": "00101_2", "frame_t": 3.12 }
  ]
}]
```

| Key | Meaning |
|---|---|
| `request` | The exact body of `POST /search`. The same object was sent to the backend. |
| `action` | The query type (section 8). |
| `events` | The query in DRES categories (`TEXT`, `IMAGE`, `FILTER`), one entry per sub-query and per filter, for tools that read DRES result logs. |
| `results` | The results **in the order returned by the backend**, before any de-duplication or grouping. At most 10,000 are written; `system.query_result.count` is the number returned and `logged` the number written. |
| `results[].rank` | 1-based position in the backend response. |
| `results[].item` / `frame_id` / `frame_t` | The keyframe (section 8, *Identifying a keyframe*). |
| `results[].score` | Backend score, or `null` when the backend returns none. |
| `results[].tuple` | Temporal queries only: the keyframe matched by each step, as `{item, frame_id, frame_t}` (`null` for an unmatched step). The row's own `item`/`frame_id`/`frame_t` are those of the first matched member. |

```json
{ "rank": 1, "score": 0.41, "item": "14062", "frame_id": "14062_78", "frame_t": 78.4,
  "tuple": [ { "item": "14062", "frame_id": "14062_78", "frame_t": 78.4 },
             null,
             { "item": "14062", "frame_id": "14062_81", "frame_t": 85.0 } ] }
```

A query answered from VISIONE's client-side cache (`system.query_result` with value `cache`) does not write a new file when the same request was already logged since the page was loaded: its `data_file` points to the file written the first time.

### Display log

```json
{
  "timestamp": 1794590473668,
  "displayId": "d-1794590473668-3",
  "view": "results",
  "queryId": "q-1794590473643-1",
  "data_file": "results/1794590473658_VISIONE.json",
  "groupBy": "byvideo",
  "sort": "relevance",
  "dedupe": true,
  "items": [
    { "position": 1, "rank": 1, "item": "14062", "frame_id": "14062_78", "frame_t": 78.4 },
    { "position": 2, "rank": 38, "item": "14062", "frame_id": "14062_12", "frame_t": 21.0 },
    { "position": 3, "rank": 2, "item": "00101", "frame_id": "00101_2", "frame_t": 3.12 }
  ]
}
```

`items` lists the keyframes in the order they are laid out on screen, reading left to right and top to bottom. Rows and columns are not logged: how many keyframes fit on a line depends on the keyframe and window sizes and can differ from line to line, and a long grid renders only the part near the viewport, so they cannot be known for the whole display. What was on screen is given by the viewport records (section 8).

| Key | Meaning |
|---|---|
| `displayId` | Identifier of this arrangement. Every event about the grid while it showed this arrangement carries it. |
| `view` | `results` (the result grid) or `summary` (a video summary; it has `item` or `group` and `scope` instead of `queryId`, `data_file`, `groupBy`, `sort`, `dedupe`). |
| `items[].position` | 1-based display position: the 9th keyframe shown has position 9. Events refer to it. |
| `items[].rank` | Rank in the result log (for temporal queries, the rank of its tuple). Result grid only. |
| `items[].item` / `frame_id` / `frame_t` | The keyframe (section 8). |

A display log is written each time the order shown changes: for a new result set (`system.display` value `query`), when the user changes grouping (`group_by`) or sorting (`sort`), and when another setting changes the order (`layout`, e.g. the per-group cap). A resize or a different keyframe size does not change the order, so it writes no display file (it may write a `system.viewport`). A video summary writes one each time it opens (`summary`), also for a summary opened again, and when its keyframes change. The display file and its `system.display` are written as soon as the grid gets its rows; the first `system.viewport` with the same `displayId` follows.

The displayed set can be smaller than the result set:

- with `dedupe`, a keyframe returned more than once is shown once, at its best rank;
- grouped views show at most a fixed number of keyframes per group (per video, for `byvideo`).

A keyframe that is in the result log but not in the display log was never available on screen for that arrangement.

## 8. Semantics to know

**Identifying a keyframe.** Every keyframe, in the result log, the display log and the events, is described by the same three fields:

| Field | Video collections (V3C, LHE, MVK) | Image collections (LSC) |
|---|---|---|
| `item` | The video, as submitted to DRES (`"14062"`). | The image itself (= `frame_id`). |
| `frame_id` | VISIONE's keyframe id (`"14062_78"`). | The image id (`"20190101_121948_000"`). |
| `frame_t` | Seconds from the start of the video at which the keyframe appears (its `middle_time_seconds`). | Absent: an image has no time. |

`frame_id` is specific to VISIONE: other systems extract different keyframes, with other names. To compare what VISIONE showed with other systems, or with the DRES ground truth, use **`item` and `frame_t`**. A keyframe matches a target segment when `item` is the target video and `frame_t` falls within the segment. `t` is a different quantity: the playback position of the player (`video_player.*`), which is not necessarily a keyframe. For image collections, summaries and the slideshow cover a group of images (an hour or a day); its id is `group`, not `item`.

**Rank and position.** Both are 1-based, and an event about a keyframe of the result grid carries both:

| Name | Where | Meaning |
|---|---|---|
| `rank` | events, result log, display `items` | Position in the backend response for `queryId`. Stable for the query. |
| `position` | events, display `items` | Position in the order shown on screen, in the display file `displayId`. Changes with grouping and sorting. |
| `first` / `last` | `system.viewport`, `…scroll` | The smallest and largest `position` on screen; `value` is the same range as `"first-last"`. |

An event about a keyframe that is not in the current result grid (a pinned image, a keyframe of the summary or of the player) has no `rank`; it has a `position` only if it is in the display it refers to.

**What was on screen: viewport records and scrolls.** For each grid (`view`: `results` or `summary`) the log gives the sequence of views, each one a range of display positions `first..last` of the display `displayId`. The keyframes themselves are in the display file: the items with `first ≤ position ≤ last`. A keyframe counts as on screen when at least half of its height is inside the grid's viewport. Two kinds of records make up the sequence:

- `system.viewport` is a change the user did not make by scrolling. Its `cause` is `display` for the first view of a display (it always follows `system.display`, and already reflects any automatic positioning, e.g. the summary centred on the keyframe it was opened from), `auto_scroll` when VISIONE scrolled the grid by itself (back to the top after a search, the position restored when switching tab), `layout` when a resize or a different keyframe size changed what fits on screen. It is written when the grid has not moved for 600 ms.
- `…inspection.scroll` / `…summary_inspection.scroll` is a scroll made by the user: wheel, trackpad, touch, scrollbar, scroll and arrow keys, the scroll-to-top button. It is written when the grid has not moved for 200 ms.

A view lasts until the next viewport record or scroll of the same `view` (or until the grid is covered or closed: the image viewer, the player and the summary have open/close events). Ranges are only recorded when they change.

**Text edits.** `formulation.text_input.edit_text` is one event per formulation of a step, not per keystroke or per pause. It is written when the text is used or the steps change (a search, a step removed or moved, the text cleared) and is stamped at the first input event. `value` is the final text of the step and `from` the text the step had before the first input: absent when the user started from an empty step, present when they edited a query restored from history, a template or a previous search. `keystrokes` counts input events, each counting one whatever its length, and is split into `inserts` (typed characters), `deletes` (backspace, delete, cut) and `pastes` (paste or drop); undo and redo count only in `keystrokes`. `"a dog"` typed without corrections has `keystrokes` 5 and `inserts` 5; the same text pasted has `keystrokes` 1 and `pastes` 1. Length and ratios are left to the analysis: compare `inserts` with `value.length - from.length` to see how much was rewritten, or the edit distance between `from` and `value` to see what changed. `editMs` is the time from the first to the last input event, i.e. how long the user took to write the text; the time from `timestamp + editMs` to the query is the time before searching. If VISIONE changes the text in between (a loaded template, a cleared query), the next input starts a new formulation, whose `from` is the text VISIONE set. The text actually searched is always in the query's `request`.

**Step numbers.** `step` is the 1-based position of the step when the event happened (the first step is 1, as in the UI), like `rank` and `position`. Adding, removing or reordering steps renumbers them: follow `query_steps.*` events to track a step through a session.

**Relevance feedback labels.** Labels are toggles. Labelling a keyframe that already has the same label removes it (`remove_label`); labelling it with the other polarity replaces the label and is logged only as the new `add_positive` / `add_negative`. The labels actually used by a query are in its `request.relevance_feedback`.

**Guided tour.** While the tour runs nothing is logged. `other.session.logging_paused` marks the gap: `paused` just before it, `resumed` just after.

**Page visibility.** `other.session.page_visibility` tells when the VISIONE tab was hidden (another tab, window minimized, screen locked) and shown again; the `visible` event carries `awayMs`, how long it was hidden. While hidden the user certainly did not see VISIONE: subtract that time when measuring the time spent on a task or between a query and a submission. Window focus is not logged: it also changes when the user clicks DevTools or the address bar, or when the submit confirmation opens, while the page stays in view, so it does not tell whether the user was looking at VISIONE.

**Collection (dataset).** Each page load works with one collection, i.e. one named API service set in Settings, given in the `settings.collection` and `settings.collectionUrl` of `system.segment_start` (`default` is the API service built into the deployment). The name is the one chosen in Settings; the dataset the service declares in `/discovery` (e.g. `lhe`) may differ. Switching to another collection from the toolbar logs `other.session.change_collection` (`value` the new name, `from` the old one, `url` its API service) and reloads the page without the previous query: the following records have a new `pageLoadId`, and their segment names the new collection. Group queries and submissions by the collection of their page load to tell which dataset they searched.

**Hover events.** One event per keyframe the pointer rested on, stamped when the pointer entered, with `durationMs` = the time it stayed on it. Leaving the keyframe and coming back within 1 s without resting on another one (pointer jitter on the card edge, a small scroll) continues the same hover, and the time outside is not counted. Hovers shorter than 300 ms are not logged: crossing a card takes about 100–200 ms and a single visual fixation about 200–300 ms, so shorter ones are the pointer travelling. Use a stricter threshold on `durationMs` in the analysis when needed (e.g. ≥ 1 s for a deliberate inspection); shorter hovers cannot be recovered. Hover shows where the pointer was, which is weaker evidence of attention than a click.

**Close events.** `image_viewer.close`, `video_player.close` and `summary_inspection.close` are logged whenever the viewer closes, however it was closed (button, Esc, opening another viewer, reset), with `durationMs` since it opened. Opening the player from outside the video summary closes the summary.

**Query types.** The `action` of a Query Submission event is derived from the request:

| Content of the enabled steps | 1 step | ≥ 2 steps |
|---|---|---|
| text only | `textual.text_query` | `textual.temporal_text_query` |
| metadata filters only | `textual.metadata_query` | `textual.temporal_metadata_query` |
| images only | `state_based.visual_similarity_query` | `state_based.temporal_visual_similarity_query` |
| text and images | `multimodal.multimodal_query` | `multimodal.temporal_multimodal_query` |

When relevance feedback is active with at least one labelled keyframe, the action is `state_based.relevance_feedback_query` whatever the content. `steps`, `modality` and `filters` always describe the structure, so other groupings can be computed. One step searched with several models counts as one step. `filters` lists filter families: `time`, `location`, `sensor`, `identifier`, `other`.

**`trigger`.** `explicit` means the user pressed Search or Enter, or started a one-gesture similarity search ("more like this"; `origin` tells from where). Any other value is the `action` id of the gesture that caused the search as a side effect, e.g. `formulation.query_steps.remove_step` or `traversing.session_history.history_navigation`. The search run for a query present in the URL at page load has `trigger = other.session.session_start`. To count only deliberate queries, keep `trigger == "explicit"`.

**Query outcome.** Every Query Submission event has exactly one `system.query_result`: `ok` (answered by the backend), `cache` (answered by the client-side cache, no request sent), `error`, or `discarded` (a newer query replaced it before its answer was used; its results were never shown). A query missing its result means the page was closed while it was running.

**Translation.** When automatic translation is on, the query text is translated before the request is built. `request` contains the translated text actually searched, and `translation.steps` lists `{step, original, translated}` for the steps that were changed.

**Answer submissions.** `answer_submission.*` is stamped when the user submits. `system.submission_result` follows with `accepted`, `rejected`, `not_sent` (the answer never reached DRES: submission disabled, cancelled in the confirmation dialog, or no evaluation selected) or `error`. In Q&A mode, submitting a keyframe opens the text-answer dialog and logs nothing until the text is submitted.

**Clock.** Timestamps come from the client clock. To align with DRES, compare the timestamps of `answer_submission.*` events with the submission times recorded by DRES for the same user and compute the offset.

**Sensitive values.** Passwords and tokens are never logged; settings whose name contains `password` or `token` are skipped in `other.configuration.change_settings`.

## 9. Analysis recipes

The examples use Python with pandas. `USER` is a user folder.

**Load the events of a user**

```python
import json, glob, pandas as pd

USER = "logs/ann"
events = pd.DataFrame([e for f in sorted(glob.glob(f"{USER}/eventlog/*.json")) for e in json.load(open(f))])
events["time"] = pd.to_datetime(events["timestamp"], unit="ms")
events["cls"] = events["action"].str.split(".").str[0]
```

**Select the events of a task.** Take the task start and end from DRES (as Unix ms, corrected by the clock offset) and filter:

```python
task = events[(events.timestamp >= task_start) & (events.timestamp <= task_end)]
```

**Queries with their outcome and result file**

```python
queries = events[events.cls.eq("query_submission") & events.request.notna()]
outcome = events[events.action.eq("system.query_result")][["queryId", "value", "elapsedMs", "count", "data_file"]]
queries = queries.merge(outcome.rename(columns={"value": "status"}), on="queryId", how="left")
deliberate = queries[queries.trigger.eq("explicit")]
```

**Rank of the target per query.** `target` is the DRES target segment: its video and its start and end in seconds. For image collections, compare `frame_id` with the target images instead.

```python
def is_target(r, target):
    return r and r["item"] == target["item"] and target["start"] <= r.get("frame_t", -1) <= target["end"]

def target_rank(data_file, target):
    results = json.load(open(f"{USER}/{data_file}"))[0]["results"]
    ranks = [r["rank"] for r in results if is_target(r, target) or any(is_target(m, target) for m in r.get("tuple") or [])]
    return min(ranks) if ranks else None      # None: not within the logged results

queries["target_rank"] = queries.data_file.dropna().map(lambda f: target_rank(f, target))
```

**Time between consecutive queries, and between display reloads**

```python
queries.timestamp.diff() / 1000                                            # seconds between queries
events[events.action.eq("system.display")].timestamp.diff() / 1000         # seconds between reloads
```

**Unique frames seen**

```python
views = events[events.action.isin(["system.viewport", "browsing.inter_video.inspection.scroll"])
               & events.view.eq("results")]
display_items = {}                                  # displayId -> items of its display file
for f in glob.glob(f"{USER}/display/*.json"):
    d = json.load(open(f))
    display_items[d["displayId"]] = d["items"]

def on_screen(view):
    return [it for it in display_items.get(view.displayId, []) if view.first <= it["position"] <= view.last]

views["items"] = views.apply(on_screen, axis=1)
seen = {it["frame_id"] for items in views["items"] for it in items}
```

**Overlooks.** A target keyframe was on screen and the user moved on without submitting it. For each view (above) showing a target, check that no answer with that keyframe follows before the next query:

```python
shown = views[views["items"].map(lambda items: any(is_target(it, target) for it in items))]
answers = events[events.action.eq("answer_submission.frame_answer")]

def overlooked(row):
    later = queries[queries.timestamp > row.timestamp].timestamp
    until = later.min() if len(later) else float("inf")
    hit = answers[(answers.timestamp >= row.timestamp) & (answers.timestamp <= until)
                  & answers.apply(lambda a: is_target(a.to_dict(), target), axis=1)]
    return hit.empty

overlooks = shown[shown.apply(overlooked, axis=1)]
```

**Time per interaction class.** As in the paper, the interval between two consecutive events is assigned to the class of the later one:

```python
user_events = events[events.cls.ne("system")].sort_values("timestamp")
cls = user_events.cls.where(user_events.cls.ne("browsing"), user_events.action.str.split(".").str[:2].str.join("."))
user_events.timestamp.diff().groupby(cls).sum() / 1000
```

**Re-run a logged query**

```python
import requests
request = json.load(open(f"{USER}/{data_file}"))[0]["request"]
requests.post("https://<visione-host>/search", json=request).json()
```

**Validate a folder of logs** before analysing it:

```bash
node docs/logging/tools/check-logs.mjs <folder> --actions
```

It checks every event against the catalog, that all referenced files exist and are well formed, and prints the number of events per class and per action.

## 10. Known limits

- **History direction**: the browser does not tell *back* from *forward*; `traversing.session_history.history_navigation` has `direction = "unknown"`.
- **Shot preview and frame stepping** are logged once, when they end: a preview still open, or a step series still running, when the page is closed is lost.
- **Slideshow autoplay**: each frame shown by autoplay is logged as a `slideshow.step` with `via = "autoplay"`; it is not a user gesture. Exclude it when counting actions.
- **External images**: an image uploaded or dropped from outside VISIONE appears in the request only as a local id (`image:upload-<ts>`); the image itself is not saved, so that query cannot be reproduced from the log.
- **QA agent**: the question is logged, not the request body nor the answer.
- **Side panels opened by VISIONE**: `other.interface.toggle_panel` is logged whenever a side panel is shown or hidden, also when VISIONE opens it by itself (the right panel opens when the first relevance feedback label is added).
- **Text edits made by VISIONE** (a restored or loaded query, the translated text shown after a search) are not `edit_text` events; they are covered by the Traversing event or by the query's `translation`.
- **Image viewer events** (`image_viewer.*`) are logged for the viewer opened from the result grid. The viewer opened inside the video summary is logged as `summary_inspection.open_frame` / `navigate_frame` (its closing is not logged); the one opened from pinned images only as `pinning.open_pinned_image`.
- **`origin`** is filled where VISIONE can tell the starting point (keyboard, player, slideshow, summary, pinned images, image viewer for similarity searches). When absent on an action that declares it, the gesture came from the result grid or the origin is not known.
- **DRES task boundaries** are not in the log (VISIONE does not know when a task starts or ends): assign events to tasks by time.
- **No gaze data**: a keyframe within the range of a view was on screen, which does not prove it was looked at.
- **`frame_t`** comes from the keyframe's metadata (`middle_time_seconds` for V3C, LHE and MVK). It is absent if the backend did not return it for that keyframe and VISIONE had not fetched it for another reason.
- **No on-screen rows and columns**: the display files give the order, not the layout; the viewport records give which positions were on screen, not where on the screen they were.

## 11. Format versions

| `logVersion` | Changes |
|---|---|
| 1 | First version: event log, result log, display log; all the interactions of the hierarchy. Keyframes identified by `item`, `frame_id`, `frame_t`; `rank` and `position` 1-based; display files with `displayId` and `position`; views as `system.viewport` and scroll ranges `first..last`. |

`system.segment_start` carries `logVersion` and `hierarchyVersion`. New actions and new optional attributes do not change `logVersion`; a change in the meaning of an existing action or attribute does.

## 12. Maintaining this document

Sections 4, 5 and 6 are generated from `hierarchy.json`, the single catalog also used by the code (`src/services/logging/catalog.js`). After editing it, run from `visioneUI/`:

```bash
node docs/logging/render-hierarchy.mjs
```

Do not edit the text between the `BEGIN`/`END` markers by hand.
