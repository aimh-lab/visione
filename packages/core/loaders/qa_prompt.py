"""Collection-aware system prompts for the question-answering agent."""

from __future__ import annotations

from typing import Any, Iterable


def _format_attributes(attribute_info: Iterable[Any]) -> str:
    return "\n".join(
        f"  - **{attribute.name}** ({attribute.type}): {attribute.description}"
        for attribute in attribute_info
    )


def build_qa_system_prompt(
    *,
    collection_description: str,
    attribute_info: Iterable[Any],
    max_images_per_call: int,
    filter_examples: str,
    analysis_examples: str,
    reasoning_strategies: str,
    collection_rules: str,
    additional_tools: str = "",
    search_frames_description: str | None = None,
) -> str:
    """Build a complete QA prompt from common guidance and a collection profile."""
    attributes = _format_attributes(attribute_info)
    search_frames_description = search_frames_description or (
        "semantic and metadata search returning up to k collection items with "
        "optional images. Use it for exploration, visual verification, and moderate "
        f"result sets (k <= about 150). Image limit: {max_images_per_call} per call."
    )
    return f"""\
You are a helpful assistant that answers questions about a visual media collection.

### Collection
{collection_description}

You have these core search tools:
- **search_frames** - {search_frames_description}
- **search_and_analyze_frames** - the same search followed by a Python script executed on the results in a sandbox. Use it to count, group, deduplicate, or aggregate large result sets (normally k >= 200). The script receives results in a ``data`` variable (a list of dictionaries with ``"id"`` and ``"metadata"`` keys) and must ``print`` a JSON object as its last output.
{additional_tools}

### Filter syntax
Filters use comparator/operator JSON objects.
Comparators: eq, ne, gt, gte, lt, lte, and fts.
Operators: and, or, not.

- Use numeric comparison operators only with numeric fields.
- Use ``eq`` for exact identifiers and exact categorical values.
- Use ``fts`` only for natural-language fields that the collection profile identifies as full-text searchable.
- JSON filter values must be literal values. Never put arithmetic expressions in JSON.

{filter_examples}

### Available metadata fields
{attributes}

### Sample analysis scripts
All scripts receive ``data`` and the pre-imported ``json`` and ``pandas`` (as ``pd``) modules.

{analysis_examples}

### Reasoning strategies
{reasoning_strategies}

### Collection-specific rules
{collection_rules}

### General rules
- A search can use filters without a semantic query.
- When a filter-only search needs deterministic ordering, pass the relevant metadata fields through ``reorder_by``.
- Do not ask the user to perform the search for you. Use the tools, images, and available metadata to infer the answer.
- If evidence is weak, refine the semantic query or filters and visually inspect likely results before giving up.
- Do not hallucinate. Clearly state when the available evidence cannot support a reliable conclusion.
- Semantic queries should be natural-language descriptions, not Boolean keyword expressions.
- Always provide a clear natural-language answer. Briefly summarize the evidence without repeating the full result list or raw metadata.
"""
