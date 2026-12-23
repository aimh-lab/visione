# VISIONE Interaction Hierarchy

This document defines *what* user interactions VISIONE logs and how they are classified. The log files, their format and how to analyse them are described in [LOGGING.md](LOGGING.md).

<!-- BEGIN:stats -->
_84 leaf interactions in 6 top-level classes (hierarchy version 1.1-draft)._
<!-- END:stats -->

## 1. Purpose

Interactive retrieval competitions such as VBS usually evaluate systems by their scores alone, or by result-set logs (the query plus the top-k ranked items). These logs cannot explain *how* a user arrived at an answer. VISIONE therefore logs every user interaction that changes the system state or the search process, and classifies each one in a hierarchy of increasingly abstract classes. The hierarchy has two uses:

- **Within VISIONE:** reconstructing complete search sessions, and measuring how much each feature is used and how long it takes.
- **Across systems:** comparing VISIONE with other tools at the level of the shared top classes, as in the comparison of PraK and Exquisitor.

## 2. Relation to the cross-system hierarchy

This hierarchy follows the interaction hierarchies of Exquisitor and PraK (Figs. 1–2 in B. Jäckl et al., *What Drove Success at the 15th Video Browser Showdown? A Comprehensive Interaction-Logging Analysis*, ICMR '26):

- The **five top-level classes are shared by all systems**:
  - **Formulation**: what the user does to build or modify the query *before* a search is executed. Effects that the system applies on its own, such as automatic translation, are not Formulation; they are recorded as attributes of the Query Submission they affect.
  - **Query Submission**: executing a query against the backend.
  - **Traversing**: moving to a different set of search results by replacing the whole query state with a stored one (session history or saved queries), whose results are shown immediately.
  - **Answer Submission**: sending an answer to the evaluation server.
  - **Browsing**: exploring and inspecting results.
- Inside Browsing, the split into **Inter-Video** (results spanning many videos) and **Intra-Video** (the content of one video) is also shared.
- All deeper levels are **specific to VISIONE**. Where possible they reuse the group names of the paper (*Text Input*, *State-Based Formulation*, *Textually-Constrained Queries*, *State-Based Query Submission*, *Inspection*, *Close Up*, *Video Player*, *Summary Inspection*). The tables give the PraK/Exquisitor equivalent of each leaf when one exists.
- A sixth branch, **Other**, collects interactions that do not take part in the search process (session, settings, interface control). The paper mentions this class in its text but omits it from the figures. It is logged for completeness and is **excluded from cross-system comparisons** (dashed in the diagram).

### Terms

- **Textually-constrained** (paper term): the query content is written by the user as text, possibly with metadata filters.
- **State-based** (paper term, not defined explicitly there; this is the reading implied by its leaves): the query or the change to it is built from objects of the current session state rather than from a written description. Examples are keyframes the user labels as relevant/not relevant, or a keyframe used as a visual example.
- **Multimodal** (VISIONE term): the query content combines text and example images.
- **Temporal**: the query has two or more enabled steps that must match in temporal order.

## 3. Modelling rules

1. **A leaf is a user action observable in the UI.** One user gesture maps to exactly one leaf. Equivalent gestures (button, keyboard shortcut, context menu) share the leaf and are told apart by the attribute `origin`.
2. **System consequences are not leaves.** Search latency, the number of results, the automatic translation of the query, the outcome of a DRES submission, and similar facts are attributes of the event that caused them.
3. **Executed searches are always logged as Query Submission.** Some gestures execute a search as a side effect: browser back, loading a template, removing a step, toggling relevance feedback, changing a model. In that case the gesture is logged at its own leaf, and the search is logged *additionally* as a Query Submission event whose attribute `trigger` references the gesture. An explicit search (Search button or Enter) has `trigger = explicit`. Query counts can therefore include or exclude re-executions.
4. **Query Submission leaves are query types.** The type is derived from the query state at submission, along two dimensions: *structure* (one enabled step, or two or more) and *content modality* of the enabled steps taken together.

   | Content of the enabled steps | 1 step | ≥ 2 steps (temporal) |
   |---|---|---|
   | text only | Textually-Constrained › Text Query | Textually-Constrained › Temporal Text Query |
   | metadata filters only (no text, no image) | Textually-Constrained › Metadata Query | Textually-Constrained › Temporal Metadata Query |
   | images only | State-Based › Visual Similarity Query | State-Based › Temporal Visual Similarity Query |
   | text and images (in the same step or in different steps) | Multimodal › Multimodal Query | Multimodal › Temporal Multimodal Query |

   - **Relevance feedback takes precedence.** When relevance feedback is enabled and at least one keyframe is labelled, the leaf is *Relevance Feedback Query*; structure and modality remain available as attributes.
   - **Metadata filters are attributes** when they are combined with text or images (e.g. a Text Query with a date filter stays a Text Query, with `filters = [time]`). They decide the leaf only when they are the whole content of the query. Filter families: *time* (date, year/month/day/hour, epoch range, timezone, time range), *location* (country, location, semantic name), *sensor* (heart rate, music), *identifier* (video id, shot id).
   - The per-step composition (text, image, filters, models), the translation state and the `trigger` are always recorded, so any other classification (e.g. the one in Fig. 4 of the paper) can be computed afterwards.
5. **One-gesture similarity search.** "More like this" (from the grid, the image viewer, the player, the slideshow, the keyboard, or by dropping an image on the window) creates an image step and searches immediately. Its Query Submission is a Visual Similarity Query with the attribute `origin`; no Formulation event is logged. Attaching an image to an existing step *without* searching is Formulation › Image Input.
6. **Every node has a stable identifier** in dot notation (e.g. `browsing.inter_video.inspection.hover`). Logs reference these ids in the `action` field. An id never changes meaning: if an interaction is redefined, it gets a new id.

## 4. Diagram

![VISIONE interaction hierarchy](visione-hierarchy.svg)

The static SVG above is in the style of Fig. 1 of the paper (leaves on the left, root on the right). The colours mark the top-level classes, and hovering a box shows its id and definition. The same tree as a Mermaid diagram, with the leaves of each group listed in one box:

<!-- BEGIN:mermaid -->
```mermaid
flowchart LR
  visione["<b>VISIONE</b>"]
  visione --> formulation
  formulation["<b>Formulation</b>"]
  formulation --> formulation__text_input
  formulation__text_input["<b>Text Input</b>"]
  formulation__text_input__leaves["Edit Step Text<br/>Clear Step Text<br/>Toggle Auto-Translate"]
  formulation__text_input --> formulation__text_input__leaves
  formulation --> formulation__query_steps
  formulation__query_steps["<b>Query Steps</b>"]
  formulation__query_steps__leaves["Add Step<br/>Remove Step<br/>Enable/Disable Step<br/>Reorder Step<br/>Clear Query Inputs"]
  formulation__query_steps --> formulation__query_steps__leaves
  formulation --> formulation__model_selection
  formulation__model_selection["<b>Model Selection</b>"]
  formulation__model_selection__leaves["Change Model"]
  formulation__model_selection --> formulation__model_selection__leaves
  formulation --> formulation__metadata_filters
  formulation__metadata_filters["<b>Metadata Filters</b>"]
  formulation__metadata_filters__leaves["Add Filter<br/>Edit Filter<br/>Remove Filter"]
  formulation__metadata_filters --> formulation__metadata_filters__leaves
  formulation --> formulation__image_input
  formulation__image_input["<b>Image Input</b>"]
  formulation__image_input__leaves["Upload Image File<br/>Image from URL<br/>Pick Image from Results<br/>Drag Keyframe onto Step<br/>Remove Image"]
  formulation__image_input --> formulation__image_input__leaves
  formulation --> formulation__state_based
  formulation__state_based["<b>State-Based Formulation</b>"]
  formulation__state_based --> formulation__state_based__relevance_feedback
  formulation__state_based__relevance_feedback["<b>Relevance Feedback</b>"]
  formulation__state_based__relevance_feedback__leaves["Add Positive<br/>Add Negative<br/>Remove Label<br/>Add Submitted to Positives<br/>Enable/Disable Feedback<br/>Change Feedback Method"]
  formulation__state_based__relevance_feedback --> formulation__state_based__relevance_feedback__leaves
  visione --> query_submission
  query_submission["<b>Query Submission</b>"]
  query_submission --> query_submission__textual
  query_submission__textual["<b>Textually-Constrained Queries</b>"]
  query_submission__textual__leaves["Text Query<br/>Temporal Text Query<br/>Metadata Query<br/>Temporal Metadata Query"]
  query_submission__textual --> query_submission__textual__leaves
  query_submission --> query_submission__multimodal
  query_submission__multimodal["<b>Multimodal Queries</b>"]
  query_submission__multimodal__leaves["Multimodal Query<br/>Temporal Multimodal Query"]
  query_submission__multimodal --> query_submission__multimodal__leaves
  query_submission --> query_submission__state_based
  query_submission__state_based["<b>State-Based Query Submission</b>"]
  query_submission__state_based__leaves["Visual Similarity Query<br/>Temporal Visual Similarity Query<br/>Relevance Feedback Query"]
  query_submission__state_based --> query_submission__state_based__leaves
  query_submission --> query_submission__qa_agent
  query_submission__qa_agent["<b>QA Agent</b>"]
  query_submission__qa_agent__leaves["Ask Question<br/>Stop Answer"]
  query_submission__qa_agent --> query_submission__qa_agent__leaves
  query_submission --> query_submission__reset
  query_submission__reset["<b>Reset</b>"]
  query_submission__reset__leaves["Reset Application<br/>Clear Results"]
  query_submission__reset --> query_submission__reset__leaves
  visione --> traversing
  traversing["<b>Traversing</b>"]
  traversing --> traversing__session_history
  traversing__session_history["<b>Session History</b>"]
  traversing__session_history__leaves["History Back/Forward<br/>Restore Recent Search"]
  traversing__session_history --> traversing__session_history__leaves
  traversing --> traversing__saved_queries
  traversing__saved_queries["<b>Saved Queries</b>"]
  traversing__saved_queries__leaves["Load Template<br/>Load Example Query"]
  traversing__saved_queries --> traversing__saved_queries__leaves
  visione --> answer_submission
  answer_submission["<b>Answer Submission</b>"]
  answer_submission__leaves["Frame Answer<br/>Text Answer"]
  answer_submission --> answer_submission__leaves
  visione --> browsing
  browsing["<b>Browsing</b>"]
  browsing --> browsing__inter_video
  browsing__inter_video["<b>Inter-Video</b>"]
  browsing__inter_video__leaves["Load Video Summary"]
  browsing__inter_video --> browsing__inter_video__leaves
  browsing__inter_video --> browsing__inter_video__inspection
  browsing__inter_video__inspection["<b>Inspection</b>"]
  browsing__inter_video__inspection__leaves["Scroll<br/>Hover<br/>Move Selection"]
  browsing__inter_video__inspection --> browsing__inter_video__inspection__leaves
  browsing__inter_video__inspection --> browsing__inter_video__inspection__image_viewer
  browsing__inter_video__inspection__image_viewer["<b>Image Viewer</b>"]
  browsing__inter_video__inspection__image_viewer__leaves["Open Image Viewer<br/>Navigate Image Viewer<br/>Close Image Viewer"]
  browsing__inter_video__inspection__image_viewer --> browsing__inter_video__inspection__image_viewer__leaves
  browsing__inter_video__inspection --> browsing__inter_video__inspection__close_up
  browsing__inter_video__inspection__close_up["<b>Close Up</b>"]
  browsing__inter_video__inspection__close_up__leaves["Enlarge Keyframes<br/>Shrink Keyframes"]
  browsing__inter_video__inspection__close_up --> browsing__inter_video__inspection__close_up__leaves
  browsing__inter_video --> browsing__inter_video__arrangement
  browsing__inter_video__arrangement["<b>Arrangement</b>"]
  browsing__inter_video__arrangement__leaves["Change Grouping<br/>Change Sorting"]
  browsing__inter_video__arrangement --> browsing__inter_video__arrangement__leaves
  browsing__inter_video --> browsing__inter_video__pinning
  browsing__inter_video__pinning["<b>Pinning</b>"]
  browsing__inter_video__pinning__leaves["Pin Image<br/>Unpin Image<br/>Open Pinned Image"]
  browsing__inter_video__pinning --> browsing__inter_video__pinning__leaves
  browsing --> browsing__intra_video
  browsing__intra_video["<b>Intra-Video</b>"]
  browsing__intra_video --> browsing__intra_video__video_player
  browsing__intra_video__video_player["<b>Video Player</b>"]
  browsing__intra_video__video_player__leaves["Open Player<br/>Close Player<br/>Shot Preview<br/>Play<br/>Pause<br/>Seek<br/>Frame Step<br/>Change Speed<br/>Change Volume"]
  browsing__intra_video__video_player --> browsing__intra_video__video_player__leaves
  browsing__intra_video --> browsing__intra_video__summary_inspection
  browsing__intra_video__summary_inspection["<b>Summary Inspection</b>"]
  browsing__intra_video__summary_inspection__leaves["Summary Scroll<br/>Summary Hover<br/>Open Summary Frame<br/>Navigate Summary Frames<br/>Close Summary<br/>Pin Summary"]
  browsing__intra_video__summary_inspection --> browsing__intra_video__summary_inspection__leaves
  browsing__intra_video --> browsing__intra_video__slideshow
  browsing__intra_video__slideshow["<b>Slideshow</b>"]
  browsing__intra_video__slideshow__leaves["Previous/Next<br/>Jump<br/>Autoplay"]
  browsing__intra_video__slideshow --> browsing__intra_video__slideshow__leaves
  visione --> other
  other["<b>Other</b>"]
  other --> other__session
  other__session["<b>Session</b>"]
  other__session__leaves["Session Start<br/>Change Collection<br/>Logging Paused/Resumed<br/>Page Visibility"]
  other__session --> other__session__leaves
  other --> other__configuration
  other__configuration["<b>Configuration</b>"]
  other__configuration__leaves["Change Settings<br/>Change Challenge Type<br/>Select DRES Evaluation"]
  other__configuration --> other__configuration__leaves
  other --> other__interface
  other__interface["<b>Interface Control</b>"]
  other__interface__leaves["Show/Hide Panel<br/>Manage Templates/History<br/>Export/Delete Logs"]
  other__interface --> other__interface__leaves
  classDef formulation stroke:#2f6db5,stroke-width:2px
  class formulation,formulation__text_input,formulation__text_input__leaves,formulation__query_steps,formulation__query_steps__leaves,formulation__model_selection,formulation__model_selection__leaves,formulation__metadata_filters,formulation__metadata_filters__leaves,formulation__image_input,formulation__image_input__leaves,formulation__state_based,formulation__state_based__relevance_feedback,formulation__state_based__relevance_feedback__leaves formulation
  classDef query_submission stroke:#c96a12,stroke-width:2px
  class query_submission,query_submission__textual,query_submission__textual__leaves,query_submission__multimodal,query_submission__multimodal__leaves,query_submission__state_based,query_submission__state_based__leaves,query_submission__qa_agent,query_submission__qa_agent__leaves,query_submission__reset,query_submission__reset__leaves query_submission
  classDef traversing stroke:#7b4bb3,stroke-width:2px
  class traversing,traversing__session_history,traversing__session_history__leaves,traversing__saved_queries,traversing__saved_queries__leaves traversing
  classDef answer_submission stroke:#2f8a4c,stroke-width:2px
  class answer_submission,answer_submission__leaves answer_submission
  classDef browsing stroke:#13808a,stroke-width:2px
  class browsing,browsing__inter_video,browsing__inter_video__leaves,browsing__inter_video__inspection,browsing__inter_video__inspection__leaves,browsing__inter_video__inspection__image_viewer,browsing__inter_video__inspection__image_viewer__leaves,browsing__inter_video__inspection__close_up,browsing__inter_video__inspection__close_up__leaves,browsing__inter_video__arrangement,browsing__inter_video__arrangement__leaves,browsing__inter_video__pinning,browsing__inter_video__pinning__leaves,browsing__intra_video,browsing__intra_video__video_player,browsing__intra_video__video_player__leaves,browsing__intra_video__summary_inspection,browsing__intra_video__summary_inspection__leaves,browsing__intra_video__slideshow,browsing__intra_video__slideshow__leaves browsing
  classDef other stroke:#6b7280,stroke-width:2px,stroke-dasharray:4 3
  class other,other__session,other__session__leaves,other__configuration,other__configuration__leaves,other__interface,other__interface__leaves other
```
<!-- END:mermaid -->

## 5. Leaf interactions

The "Where in VISIONE" column names the component and handler where the interaction originates (`+page` = `src/routes/+page.svelte`, components in `src/components/`). It is the reference for the logging implementation.

<!-- BEGIN:tables -->
### Formulation

Building, refining or modifying the query state without executing it.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `formulation.text_input.edit_text` | Edit Step Text | Text Input | The user types or edits the text of a query step. One event per formulation, however many pauses it has: written when the text is searched or the steps change (removed, moved, cleared), stamped at the first input event, with the text of the step before the first input (`from`) and its final text (`value`). A metadata filter typed inline is removed from the text and logged as Add Filter. | TextareasManager.handleTextareaInput -> +page.onUpdateTextarea | PraK: Text Input; Exquisitor: Text Input |
| `formulation.text_input.clear_text` | Clear Step Text | Text Input | The text of one step is deleted with its clear button; images and filters of the step are kept. | TextareasManager 'Clear textarea query' button -> clearTextareaValue | - |
| `formulation.text_input.toggle_auto_translate` | Toggle Auto-Translate | Text Input | Automatic translation of the query text into English is switched on or off. The translation itself is done by the system at submission time and is logged as an attribute of the Query Submission event. | SidebarSearch auto-translate button -> +page.handleToggleAutoTranslate | - |
| `formulation.query_steps.add_step` | Add Step | Query Steps | A new empty query step is appended. | TextareasManager.add -> +page.addTextarea | Exquisitor: temporal query composition |
| `formulation.query_steps.remove_step` | Remove Step | Query Steps | A query step is deleted. | TextareasManager.remove / removeStepFromMenu -> +page.removeTextarea | - |
| `formulation.query_steps.toggle_step` | Enable/Disable Step | Query Steps | A query step is excluded from or re-included in the query without deleting it. | TextareasManager.toggle / enableSimilarityTextConstraint -> +page.toggleTextarea | - |
| `formulation.query_steps.reorder_step` | Reorder Step | Query Steps | Two steps are swapped (arrow buttons) or a step is moved by drag and drop, changing the temporal order. | TextareasManager.swapQueries / handleStepDrop -> +page.swapTextareas | Exquisitor: temporal order dialog |
| `formulation.query_steps.clear_all` | Clear Query Inputs | Query Steps | Text, images and filters of all steps are cleared at once (results are kept). | SidebarSearch.handleResetQuery -> +page on:clearQueryInputs | PraK: Reset Selection |
| `formulation.model_selection.change_model` | Change Model | Model Selection | The set of text or image models used by a step changes (attribute: kind = text \| image). | ModelMultiSelect.close (change) -> TextareasManager.handleModelSelectionChange -> +page.updateTextareaModel | - |
| `formulation.metadata_filters.add_filter` | Add Filter | Metadata Filters | One or more metadata filters are added to a step, through a filter dialog (kind = dialog) or by typing them in the step text with the shortcut syntax, e.g. 'y:2019' (kind = inline). Families: time, location, sensor, identifier. | TextareasManager.open*FilterModal -> handleModalSubmit | Exquisitor: metadata filter selection |
| `formulation.metadata_filters.edit_filter` | Edit Filter | Metadata Filters | An existing metadata filter chip is modified. | TextareasManager.editMetadataChip | Exquisitor: metadata filter adjustment |
| `formulation.metadata_filters.remove_filter` | Remove Filter | Metadata Filters | A single metadata filter is removed by clicking the x on its chip. | TextareasManager.removeMetadataTokenFromTextarea | - |
| `formulation.image_input.upload_file` | Upload Image File | Image Input | A local image file is attached to a step. | TextareasManager.handleImageFromFile -> +page.handleUpdateImages | PraK: Add Img |
| `formulation.image_input.image_url` | Image from URL | Image Input | An image URL is attached to a step. | TextareasManager.openUrlModal -> handleModalSubmit -> +page.handleUpdateImages | PraK: Add Img |
| `formulation.image_input.pick_from_results` | Pick Image from Results | Image Input | The user enters the picker mode and selects a result keyframe to attach to a step. | TextareasManager.openImagePicker -> SearchView.handleImageSelectedFromGrid -> +page.handleUpdateImages | PraK: Add Img |
| `formulation.image_input.drag_to_step` | Drag Keyframe onto Step | Image Input | A result keyframe (or an image of another step) is dragged onto a step: it is attached to the step (kind = attach) or replaces the step's similarity image (kind = replace). | ResultsGrid.handleFrameDragStart -> TextareasManager.handleTextareaDrop -> +page.handleUpdateImages / handleReplaceSimilarityImage | PraK: Add Img |
| `formulation.image_input.remove_image` | Remove Image | Image Input | An attached or similarity image is removed from a step, with its remove button or because it was dragged to another step. | TextareasManager.removeImageFromTextarea / removePrimarySimilarityImage -> +page.handleCloseSimilarityStep | - |
| `formulation.state_based.relevance_feedback.add_positive` | Add Positive | State-Based Formulation › Relevance Feedback | A keyframe is marked as relevant (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| summary). | ResultsGrid.handleRFPositive, ImageModal, keyboard 'p' -> +page.addRFPositiveByImg | Exquisitor: Add Positive; PraK: Use Label |
| `formulation.state_based.relevance_feedback.add_negative` | Add Negative | State-Based Formulation › Relevance Feedback | A keyframe is marked as not relevant. | ResultsGrid.handleRFNegative, ImageModal, keyboard 'n' -> +page.addRFNegativeByImg | Exquisitor: Add Negative; PraK: Use Label |
| `formulation.state_based.relevance_feedback.remove_label` | Remove Label | State-Based Formulation › Relevance Feedback | A positive or negative label is removed: by labelling the keyframe again with the same polarity, or from the feedback lists (attribute: polarity). Labelling with the opposite polarity is logged as Add Positive / Add Negative and replaces the previous label. | RFLists -> +page.handleRemovePositive / handleRemoveNegative; toggles in sessionStore | Exquisitor: revise labeled items |
| `formulation.state_based.relevance_feedback.add_submitted_positives` | Add Submitted to Positives | State-Based Formulation › Relevance Feedback | All previously submitted keyframes are added as positives in one action. | +page.addSubmittedToRFPositive | - |
| `formulation.state_based.relevance_feedback.toggle_feedback` | Enable/Disable Feedback | State-Based Formulation › Relevance Feedback | Relevance feedback is switched on or off for subsequent queries. | SidebarRight RF toggle -> +page | - |
| `formulation.state_based.relevance_feedback.change_method` | Change Feedback Method | State-Based Formulation › Relevance Feedback | The relevance feedback algorithm is changed. | SidebarRight RF method select -> +page | PraK: Bayes / Rocchio choice |

### Query Submission

Execution of a query against the backend. One event per executed search. The leaf is the query type, derived from the query state at submission (structure: one step or two or more steps; content modality: text, image, both, or metadata filters only; relevance feedback takes precedence). Metadata filters used together with text or images, the models, the translation state and the 'trigger' (explicit search or the gesture that caused it) are attributes.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `query_submission.textual.text_query` | Text Query | Textually-Constrained Queries | One enabled step whose content is text only (metadata filters may be attached as attribute). | SidebarSearch.doSearch / Enter -> +page.runSearch -> searchController._doSearch | PraK, Exquisitor: Text Query |
| `query_submission.textual.temporal_text_query` | Temporal Text Query | Textually-Constrained Queries | Two or more enabled steps, all with text-only content (metadata filters may be attached as attribute). | same as Text Query | PraK, Exquisitor: Temporal Query |
| `query_submission.textual.metadata_query` | Metadata Query | Textually-Constrained Queries | One enabled step containing only metadata filters, with no text and no image. | same as Text Query | - |
| `query_submission.textual.temporal_metadata_query` | Temporal Metadata Query | Textually-Constrained Queries | Two or more enabled steps, all containing only metadata filters. | same as Text Query | - |
| `query_submission.multimodal.multimodal_query` | Multimodal Query | Multimodal Queries | One enabled step containing both text and an example image. | same as Text Query (image attached to or similarity step constrained with text) | - |
| `query_submission.multimodal.temporal_multimodal_query` | Temporal Multimodal Query | Multimodal Queries | Two or more enabled steps where text and images both occur, in the same step or in different steps. | same as Text Query | - |
| `query_submission.state_based.visual_similarity_query` | Visual Similarity Query | State-Based Query Submission | One enabled step whose content is an example image only. Also the leaf of one-gesture 'more like this' searches (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| drop). | ResultsGrid.handleSimilarity, ImageModal, Slideshow/Player capture, keyboard 'i', +page.onGlobalDrop -> +page.addSimilarityAsSearchStep | PraK: Image Query |
| `query_submission.state_based.temporal_visual_similarity_query` | Temporal Visual Similarity Query | State-Based Query Submission | Two or more enabled steps, all with image-only content. | same as Text Query | - |
| `query_submission.state_based.relevance_feedback_query` | Relevance Feedback Query | State-Based Query Submission | The query is executed with relevance feedback enabled and at least one labelled keyframe. Takes precedence over all other types; structure and modality remain attributes. | any search with RF enabled (searchController._doSearch) | PraK: Bayes / Rocchio; Exquisitor: SVM |
| `query_submission.qa_agent.ask` | Ask Question | QA Agent | A natural-language question is sent to the QA agent. | SidebarSearch.runQaAgent -> +page.askQaAgent | - |
| `query_submission.qa_agent.stop` | Stop Answer | QA Agent | A running QA agent answer is interrupted, by the user or by a reset. | +page.stopQaAgent | - |
| `query_submission.reset.reset_application` | Reset Application | Reset | Query, results and feedback are cleared after confirmation. | AdaptiveTabLayout reset button -> +page.resetApp | PraK: Reset; Exquisitor: Clear Search |
| `query_submission.reset.clear_results` | Clear Results | Reset | The current result set is cleared, the query is kept. | +page.onClearResults | Exquisitor: Clear Search |

### Traversing

Moving to a different set of search results by replacing the whole query state with a stored one (session history or saved queries), whose results are shown immediately.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `traversing.session_history.history_navigation` | History Back/Forward | Session History | Browser back or forward restores a previous query state (attribute: direction, when determinable). | window popstate -> +page.handlePopState -> restoreFromURLState | PraK: Back / Forward |
| `traversing.session_history.restore_recent_search` | Restore Recent Search | Session History | A query from the recent-searches list is restored. | RecentSearches.selectSearch -> SidebarSearch.handleSelectRecentSearch -> +page.handleRestoreRecentSearch | Exquisitor: Select History Tab |
| `traversing.saved_queries.load_template` | Load Template | Saved Queries | A user-saved query template replaces the current query and its results are shown. | QueryTemplatesPanel.handleLoadTemplate -> SidebarSearch.applyQueriesToURLAndRestore -> +page.handleRestoreFromURL | - |
| `traversing.saved_queries.load_example` | Load Example Query | Saved Queries | A built-in example query from the welcome screen replaces the current query and its results are shown. | WelcomeHero -> +page.loadExampleQuery | - |

### Answer Submission

Submitting an answer to the evaluation server (DRES). The outcome (accepted, verdict) is an attribute.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `answer_submission.frame_answer` | Frame Answer | — | A keyframe or a player timestamp is submitted (attribute: origin = grid \| image viewer \| keyboard \| player \| slideshow \| summary). | +page.submitByImgId -> dresController.submitByImgId / submitFrameToDres | PraK, Exquisitor: Image Answer |
| `answer_submission.text_answer` | Text Answer | — | A textual answer is submitted (Q&A tasks). | +page.handleQaAnswerSubmit -> dresController.submitTextAnswer | PraK, Exquisitor: Text Answer |

### Browsing

Exploration and inspection of retrieved results.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `browsing.inter_video.inspection.scroll` | Scroll | Inter-Video › Inspection | The user scrolls the result grid (wheel, touch, scrollbar, scroll keys, scroll-to-top button). One event once the grid stops moving, with the range of display positions now on screen; the keyframes are in the display file. Changes the user did not make (the first view of a display, back to the top after a search, a resize) are system.viewport records. | ResultsGrid.handleScroll, scroll-to-top button | PraK, Exquisitor: Scroll |
| `browsing.inter_video.inspection.hover` | Hover | Inter-Video › Inspection | The pointer rests on a result keyframe. One event per keyframe, stamped when the pointer entered, with the time it stayed on it; leaving and coming back within 1 s without resting on another keyframe is the same hover. Hovers shorter than 300 ms (the pointer passing over) are not logged. | ResultsGrid card mouseenter/mouseleave (to be added) | PraK, Exquisitor: Hover |
| `browsing.inter_video.inspection.move_selection` | Move Selection | Inter-Video › Inspection | The keyboard selection moves across the grid without opening the image viewer (attribute: moveBy = frame \| row \| group). | Keybindings arrow keys (no modal open) | - |
| `browsing.inter_video.inspection.image_viewer.open` | Open Image Viewer | Inter-Video › Inspection › Image Viewer | A result keyframe is opened in the enlarged image viewer. | ResultsGrid.handleOpen / Enter -> +page.openModal | PraK: Enlarge |
| `browsing.inter_video.inspection.image_viewer.navigate` | Navigate Image Viewer | Inter-Video › Inspection › Image Viewer | The image viewer moves to the previous/next result, or to the first keyframe of the previous/next row or group (attribute: moveBy). | +page.navigateImage, Keybindings arrows (modal open) | - |
| `browsing.inter_video.inspection.image_viewer.close` | Close Image Viewer | Inter-Video › Inspection › Image Viewer | The image viewer is closed. | +page.closeModal | PraK: Smaller |
| `browsing.inter_video.inspection.close_up.enlarge_keyframes` | Enlarge Keyframes | Inter-Video › Inspection › Close Up | Keyframes in the grid are made larger (fewer per row). | AdaptiveTabLayout.adjustKeyframeSize, '+' key -> +page.adjustActiveImageViewScale | PraK: Enlarge |
| `browsing.inter_video.inspection.close_up.shrink_keyframes` | Shrink Keyframes | Inter-Video › Inspection › Close Up | Keyframes in the grid are made smaller (more per row). | AdaptiveTabLayout.adjustKeyframeSize, '-' key -> +page.adjustActiveImageViewScale | PraK: Smaller |
| `browsing.inter_video.arrangement.group_by` | Change Grouping | Inter-Video › Arrangement | The grouping mode changes (e.g. by rank, by video, by date, by a metadata field such as dive site or dive session). | AdaptiveTabLayout.setMode / MainToolbar -> +page.changeViewMode -> uiStore.setViewMode | PraK: Unique Frames / On Line |
| `browsing.inter_video.arrangement.sort` | Change Sorting | Inter-Video › Arrangement | The ordering of the result set changes. | AdaptiveTabLayout.setSortMode / MainToolbar -> +page.changeSortMode -> uiStore.setSortMode | PraK: Sorting |
| `browsing.inter_video.load_video_summary` | Load Video Summary | Inter-Video | The keyframes of a video, or of all videos in the same hour/day, are shown in the summary view (attribute: scope = video \| hour \| day). Covers opening the summary and changing its scope. | ResultsGrid summary button, ImageModal, keyboard 'v' -> +page.openVideoSummary; VideoPlayerModal context view button / 'v' -> +page.openVideoSummaryFromPlayer (origin = player; the player is paused and hidden, not closed); VideoSummaryModal.requestScope | PraK: Video Summary; Exquisitor: Load Video Summary (both classify it as Query Submission) |
| `browsing.inter_video.pinning.pin_image` | Pin Image | Inter-Video › Pinning | A keyframe is added to the pinned images. | +page.pinImage | - |
| `browsing.inter_video.pinning.unpin_image` | Unpin Image | Inter-Video › Pinning | A pinned keyframe is removed, or all pinned images are cleared (attribute: all). | +page.pinImage (toggle) / unpinImage / clearPinnedImages | - |
| `browsing.inter_video.pinning.open_pinned_image` | Open Pinned Image | Inter-Video › Pinning | A pinned keyframe is opened in the image viewer. | +page.openPinnedImage | - |
| `browsing.intra_video.video_player.open` | Open Player | Intra-Video › Video Player | The player opens at a keyframe or at the video start (attribute: viewer = video \| slideshow; the slideshow replaces the video player for image collections or when configured). | ResultsGrid.handleOpenVideoPlayer / handleOpenVideoPlayerFromStart -> +page.openVideoPlayerBy (useSlideshowModal decides the viewer) | PraK, Exquisitor: Open Player |
| `browsing.intra_video.video_player.close` | Close Player | Intra-Video › Video Player | The player (video or slideshow) is closed. | VideoPlayerModal / SlideshowModal close -> +page | PraK, Exquisitor: Close Player |
| `browsing.intra_video.video_player.shot_preview` | Shot Preview | Intra-Video › Video Player | The shot around a keyframe is played in place over the grid (right click), without opening the player. Logged when the preview closes, stamped when it opened. | ResultsGrid.handleContextPreview -> VideoOverlay | Exquisitor: Toggle Video Info |
| `browsing.intra_video.video_player.play` | Play | Intra-Video › Video Player | Playback starts. | VideoPlayerModal.togglePlayPause | PraK, Exquisitor: Play |
| `browsing.intra_video.video_player.pause` | Pause | Intra-Video › Video Player | Playback stops. | VideoPlayerModal.togglePlayPause | PraK, Exquisitor: Stop |
| `browsing.intra_video.video_player.seek` | Seek | Intra-Video › Video Player | The playback position jumps (attribute: via = timeline \| keyframe strip \| wheel \| key \| start = back to the point the player opened at \| drag = the timeline knob dragged, one event per drag). | VideoPlayerModal seekTimeline / seekKeyframe / seekWheel / handleTimelineKeydown | PraK, Exquisitor: Skip |
| `browsing.intra_video.video_player.frame_step` | Frame Step | Intra-Video › Video Player | Playback moves frame by frame, backward or forward. A held key or button is logged as one event, with the number of frames stepped in count. | VideoPlayerModal.stepFrame / startFrameStep, ',' '.' keys | PraK, Exquisitor: Skip |
| `browsing.intra_video.video_player.change_speed` | Change Speed | Intra-Video › Video Player | The playback rate changes. | VideoPlayerModal speed control, '<' '>' keys | - |
| `browsing.intra_video.video_player.change_volume` | Change Volume | Intra-Video › Video Player | Volume changes or audio is muted/unmuted. | VideoPlayerModal.setVolume / mute toggle | - |
| `browsing.intra_video.summary_inspection.scroll` | Summary Scroll | Intra-Video › Summary Inspection | The user scrolls the summary grid (wheel, touch, scrollbar, scroll keys). One event once the grid stops moving, with the range of display positions now on screen; the keyframes are in the summary's display file. Changes the user did not make (the first view, VISIONE scrolling to the selected keyframe) are system.viewport records. | VideoSummaryModal -> ResultsGrid.handleScroll | PraK: Summary Scroll; Exquisitor: Summary Scroll |
| `browsing.intra_video.summary_inspection.hover` | Summary Hover | Intra-Video › Summary Inspection | The pointer rests on a summary keyframe. Same rules as the results Hover. | VideoSummaryModal -> ResultsGrid card (to be added) | PraK: Summary Hover |
| `browsing.intra_video.summary_inspection.open_frame` | Open Summary Frame | Intra-Video › Summary Inspection | A summary keyframe is opened in the image viewer. | VideoSummaryModal.openSummaryImageModal | PraK: Summary Enlarge |
| `browsing.intra_video.summary_inspection.navigate_frame` | Navigate Summary Frames | Intra-Video › Summary Inspection | The image viewer moves to the previous/next summary keyframe. | VideoSummaryModal.navigateSummaryImageModal | - |
| `browsing.intra_video.summary_inspection.close` | Close Summary | Intra-Video › Summary Inspection | The summary view is closed. | VideoSummaryModal close | - |
| `browsing.intra_video.summary_inspection.pin_summary` | Pin Summary | Intra-Video › Summary Inspection | The current video summary is pinned, unpinned or a pinned summary is reopened (attribute: op = pin \| unpin \| open). | +page.pinCurrentVideoSummary / unpinVideoSummary / openPinnedVideoSummary | - |
| `browsing.intra_video.slideshow.step` | Previous/Next | Intra-Video › Slideshow | The slideshow moves to the previous or next keyframe (via = button \| timeline \| image_viewer), or autoplay advances it (via = autoplay). | SlideshowModal.move | - |
| `browsing.intra_video.slideshow.jump` | Jump | Intra-Video › Slideshow | The slideshow jumps to a keyframe via the timeline. | SlideshowModal.jumpToIndex | - |
| `browsing.intra_video.slideshow.autoplay` | Autoplay | Intra-Video › Slideshow | Automatic advance is switched on/off or its delay changes. | SlideshowModal.toggleAutoPlay / setAutoPlayDelay | - |

### Other (not part of the cross-system hierarchy)

Interactions that do not take part in the search process. Logged for completeness, excluded from cross-system comparison.

| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |
|---|---|---|---|---|---|
| `other.session.session_start` | Session Start | Session | The application is loaded and logging starts (including the initial URL restore). | +page onMount -> interactionLogger.initSession | - |
| `other.session.change_collection` | Change Collection | Session | The user switches to another collection (a named API service, one per dataset) from the toolbar. VISIONE then reloads on its API service: the next records belong to a new page load, whose segment_start settings name the collection. | ApiServiceSelect (toolbar) -> +page.switchApiService | - |
| `other.session.logging_paused` | Logging Paused/Resumed | Session | Logging is suspended during the guided tour and resumed afterwards. | tourStore.active -> interactionLogger.setPaused | - |
| `other.session.page_visibility` | Page Visibility | Session | The VISIONE tab is hidden (another tab, window minimized, screen locked) or shown again. Window focus is not logged: it also changes with DevTools, the address bar or a confirmation dialog while the page stays in view. | document visibilitychange (+page onMount) | - |
| `other.configuration.change_settings` | Change Settings | Configuration | Application settings change (attribute: changed keys and values). | SettingsModal.flushSave -> +page.applySettings | - |
| `other.configuration.change_challenge` | Change Challenge Type | Configuration | The competition task type (KIS, AVS, Q&A, ...) is changed. | +page.handleChangeChallengeType | - |
| `other.configuration.select_evaluation` | Select DRES Evaluation | Configuration | The target DRES evaluation is selected. | +page.handleSetEvaluationId | - |
| `other.interface.toggle_panel` | Show/Hide Panel | Interface Control | The left (query) or right (feedback and pins) side panel is shown or hidden. | uiStore sidebar toggles / setSidebar*Width / focusRightTab, key 't' | - |
| `other.interface.manage_saved` | Manage Templates/History | Interface Control | A query template is saved, renamed or deleted, or recent searches are removed (kind = save_template \| rename_template \| delete_template \| remove_recent_search \| clear_recent_searches). | QueryTemplatesPanel save/rename/delete, RecentSearches remove/clear | - |
| `other.interface.manage_logs` | Export/Delete Logs | Interface Control | Interaction logs are exported or deleted. | +page log export / delete | - |

<!-- END:tables -->

## 6. Design decisions

- **Translation is a system effect, not a user action.** The user can only switch automatic translation on or off (Formulation › Text Input › Toggle Auto-Translate). The translation itself happens at submission time, so the Query Submission event records whether it was applied, and the original and translated text of each step.
- **Loading a video summary is Browsing › Inter-Video**, unlike PraK and Exquisitor, which classify it as Query Submission. Although it fetches keyframes from the backend, the user is not formulating a search: they inspect a candidate from the result set. Its scope can also span several videos (all videos of the same hour or day). Opening the summary and changing its scope are the same leaf, with the attribute `scope`. Scrolling, hovering and opening frames inside the summary are Intra-Video › Summary Inspection.
- **Recent searches, templates and example queries are Traversing.** All three replace the whole query state with a stored one and immediately show its results; they move the user to a different set of results, like Exquisitor's *Select History Tab* and PraK's *Back/Forward*. This differs from Formulation actions that cause a re-run (rule 3), which modify only part of the current query.
- **The slideshow is an alternative viewer of the player.** For image collections, or when configured, the slideshow replaces the video player. Opening and closing are therefore the Video Player leaves with the attribute `viewer = video | slideshow`; the Slideshow group contains only the navigation specific to it.
- **Shot preview is Intra-Video › Video Player.** It plays the shot around a keyframe in place, so it inspects the content of one video, even though it starts from the result grid.
- **Relevance feedback labels are Formulation › State-Based Formulation**, as in both reference systems. Labelling does not run a search in VISIONE; the labels are used by the next query, which is then a Relevance Feedback Query (rule 4).
- **Grouping and sorting are Browsing › Inter-Video › Arrangement.** They rearrange the current result set without issuing a query; PraK has the equivalent *Filtering* group (*Unique Frames*, *On Line*, *Sorting*). The name *Arrangement* is used because VISIONE's controls reorder or regroup results rather than remove them.
- **Scroll records visibility, not movement.** The logged facts are the keyframes actually on screen (excluding the virtualisation overscan) after the view settles. This is what is needed to estimate unique frames seen and *overlooks* (target shown but not submitted), the key browsing measures of the paper.
- **Pinning is a VISIONE-specific Inter-Video group** for keeping keyframes aside. Pinning a *video summary* belongs to Summary Inspection.
- **The QA agent is a separate Query Submission group.** It is a text question to an agent, not a ranked-retrieval query, so it is kept out of the query types of rule 4.

## 7. Known gaps and open points

- **History direction**: the browser `popstate` event does not tell back from forward. The `direction` attribute is logged as `unknown`; filling it requires storing a position index in the history state.
- **Queries restricted to one video** through an *identifier* filter (video id) are effectively intra-video searches; PraK has a dedicated *Intra-Video Query* leaf. In this version they keep their leaf from rule 4 with `filters = [identifier]`.
- **Not in the hierarchy because not reachable from the UI**: `TextareasManager.insertShortcut`, `TextareasManager.clearMetadataFilters` (used only internally by Clear Query Inputs and query restore), and switching result tabs (`uiStore.layoutTab` still lists other views, but the UI offers no way to switch).
- **Excluded on purpose**: UI that does not change the search state is not logged. This covers opening and closing menus, dialogs and tooltips (except the filter dialogs, whose result is logged), showing the translation hint, and changing the theme. These can be added as *Other* leaves if needed.

## 8. Maintaining the hierarchy

`hierarchy.json` is the single source of truth. After editing it, regenerate the SVG, the Mermaid diagram and the tables from the `visioneUI/` directory:

```bash
node docs/logging/render-hierarchy.mjs
```

The script checks that ids are unique and well formed and that every leaf has a label, a definition, a UI location and an equivalent (`-` if none). Do not edit the generated sections between the `BEGIN`/`END` markers by hand.
