"""Read-only, upload-local metadata evidence. No workspace paths or document defaults."""

import hashlib
import io
import json
import re
import sys
import zipfile
from datetime import date

from docx import Document
from docx.table import Table

if __package__:
    from .extract_structured import (
        iter_block_items,
        is_code_paragraph,
        heading_level,
        is_list_paragraph,
    )
else:
    from extract_structured import (
        iter_block_items,
        is_code_paragraph,
        heading_level,
        is_list_paragraph,
    )


LABELS = {
    "title": "title",
    "document title": "title",
    "subtitle": "subtitle",
    "sub-title": "subtitle",
    "document subtitle": "subtitle",
    "document sub-title": "subtitle",
    "author": "authors",
    "authors": "authors",
    "written by": "authors",
    "authored by": "authors",
    "by": "authors",
    "author name": "authors",
    "executive summary": "executive_summary",
    "disclaimer": "disclaimer",
    "revision history": "revisions",
    "revision": "revisions",
    "revisions": "revisions",
    "version": "revisions",
    "date": "date",
    "publication date": "date",
    "revision date": "date",
}
SCHEMAS = {
    "authors": ("name", "role", "organization"),
    "revisions": ("revision", "date", "description", "author"),
}
COLUMNS = {
    "name": "name",
    "author": "name",
    "author name": "name",
    "full name": "name",
    "role": "role",
    "job title": "role",
    "organization": "organization",
    "company": "organization",
    "revision": "revision",
    "version": "revision",
    "date": "date",
    "revision date": "date",
    "description": "description",
    "change": "description",
    "changes": "description",
}
FIELD = re.compile(r"^([\w ]{1,40}?)\s*[:：]\s*(.*)$")
MAX_INPUT = 16 * 1024 * 1024


def normalize(text):
    return " ".join(text.lower().split())


def date_issue(text):
    if not text:
        return None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return "Date format requires confirmation"
    try:
        date.fromisoformat(text)
    except ValueError:
        return "Invalid calendar date"
    return None


def extract_candidates(blob):
    if not 0 < len(blob) <= MAX_INPUT:
        raise ValueError("File size")
    stream = io.BytesIO(blob)
    with zipfile.ZipFile(stream) as archive:
        parts = archive.infolist()
        if (
            len(parts) > 2048
            or sum(p.file_size for p in parts) > 48 * 1024 * 1024
            or len({p.filename for p in parts}) != len(parts)
        ):
            raise ValueError("Package limits")
    stream.seek(0)
    doc = Document(stream)
    groups = {name: [] for name in dict.fromkeys(LABELS.values())}
    context = None
    label_source = None
    count = 0

    def add(group, fields, evidence, reason=None, *, dated_entry=False):
        nonlocal count
        count += 1
        if count > 500:
            raise ValueError("Too many candidates")
        schema = SCHEMAS.get(group, ("value",))
        values = {k: fields.get(k) or None for k in schema}
        if group in ("date", "revisions"):
            reason = reason or date_issue(values.get("date", values.get("value")))
        if not dated_entry and not values[schema[0]]:
            reason = reason or "No explicit " + schema[0]
        if (
            group == "authors"
            and values["name"]
            and re.search(r"[,;|/&()<>@]|\s(?:and|[-–—])\s|\n|:", values["name"], re.I)
        ):
            values["name"] = None
            reason = "Multiple or mixed details. Confirm names and roles separately"
        if (
            group == "revisions"
            and values["revision"]
            and re.search(r"\s|[|;,]", values["revision"])
        ):
            reason = reason or "Revision and other details may be combined"
        row = dict(
            fields=values,
            evidence=evidence,
            status="uncertain" if reason else "candidate",
        )
        if reason:
            row["reason"] = reason
        groups[group].append(row)
        return row

    def author_list_entry(value, evidence):
        parts = [part.strip() for part in value.split(",")]
        if len(parts) != 3 or not all(parts):
            return add(
                "authors",
                {},
                evidence,
                "Expected exactly three fields: name, role, organization",
            )
        name, role, organization = parts
        # The list supplies positions. Do not infer fields from a mixed byline.
        if (
            not all(any(c.isalpha() for c in part) for part in parts)
            or re.search(r"[;|/:<>@]|\s[-–—]\s", value)
            or re.search(r"[&()]|\band\b", name, re.I)
            or any(normalize(part) in COLUMNS for part in parts)
        ):
            return add(
                "authors",
                {},
                evidence,
                "Ambiguous author list entry. Check the original text",
            )
        return add(
            "authors", dict(name=name, role=role, organization=organization), evidence
        )

    def history_list_entry(value, evidence):
        stamp, separator, description = value.partition(":")
        stamp, description = stamp.strip(), description.strip()
        if not separator or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", stamp):
            return add("revisions", {}, evidence, "Expected YYYY-MM-DD: description")
        # A dated change is complete without a version number or author.
        return add(
            "revisions",
            dict(date=stamp, description=description),
            evidence,
            None if description else "Missing revision description",
            dated_entry=True,
        )

    def add_text(group, value, evidence, implicit=False):
        if implicit and evidence[-1]["kind"] == "list" and not FIELD.match(value):
            label = normalize(evidence[0]["text"]).rstrip(":：").strip()
            if group == "authors" and label == "authors":
                return author_list_entry(value, evidence)
            if (
                group == "revisions"
                and label == "revision history"
                and (
                    re.match(r"^\d{4}-", value)
                    or not re.search(
                        r"[;|]\s*(?:date|description|changes?|author)\s*:", value, re.I
                    )
                )
            ):
                return history_list_entry(value, evidence)
        if group in SCHEMAS:
            fields = {}
            reason = None
            for index, piece in enumerate(re.split(r"\s*[;|]\s*", value)):
                pair = FIELD.match(piece)
                key = COLUMNS.get(normalize(pair[1])) if pair else None
                if group == "revisions" and key == "name":
                    key = "author"
                if key in SCHEMAS[group] and key not in fields:
                    fields[key] = pair[2].strip()
                elif index == 0 and not pair:
                    fields[SCHEMAS[group][0]] = piece.strip()
                else:
                    reason = "Ambiguous or repeated fields"
            if reason and group == "authors":
                fields.pop("name", None)
            if implicit and group == "authors" and not FIELD.match(value):
                fields.pop("name", None)
                reason = "Unlabelled author entry. Confirm name and role from evidence"
            return add(group, fields, evidence, reason)
        return add(group, {"value": value}, evidence)

    def table_rows(table, order, section, label):
        if len(table.rows) > 1000 or len(table.columns) > 64:
            raise ValueError("Table limits")
        headers = None
        header_group = None
        for ri, row in enumerate(table.rows, 1):
            cells = list(row.cells)
            values = [cell.text.strip() for cell in cells]
            if not any(values):
                continue
            if sum(map(len, values)) > 16384:
                raise ValueError("Row size")
            evidence = [
                dict(source_order=order, kind="table", row=ri, column=i, text=cell.text)
                for i, cell in enumerate(cells, 1)
            ]
            names = [normalize(v) for v in values]
            keys = [COLUMNS.get(n) for n in names]
            if headers:
                if names == headers[0]:
                    continue
                fields = {}
                problem = None
                if len(keys) != len(headers[1]) or len({c._tc for c in cells}) != len(
                    cells
                ):
                    problem = "Merged or irregular table cells"
                for key, value in zip(headers[1], values):
                    if not key:
                        if value:
                            problem = "Unmapped column"
                    elif key in fields:
                        problem = "Duplicate column"
                        fields[key] = None
                    else:
                        fields[key] = value
                add(header_group, fields, headers[2] + evidence, problem)
                continue
            if (
                "revision" in keys
                and (len(keys) == 1 or sum(bool(k) for k in keys) >= 2)
            ) or (section == "revisions" and "date" in keys and "description" in keys):
                header_group = "revisions"
                # Only a column explicitly labelled Author denotes a revision author.
                keys = [
                    "author" if n in ("author", "author name") else k
                    for k, n in zip(keys, names)
                ]
            elif (
                "name" in keys
                and (
                    section == "authors" or "author" in names or "author name" in names
                )
                and (len(keys) == 1 or sum(bool(k) for k in keys) >= 2)
            ):
                header_group = "authors"
            if header_group:
                headers = (
                    names,
                    [k if k in SCHEMAS[header_group] else None for k in keys],
                    ([label] if label and section == header_group else []) + evidence,
                )
            elif names[0] in LABELS and len(values) >= 2:
                group = LABELS[names[0]]
                if len(values) == 2:
                    add_text(group, values[1], evidence)
                else:
                    add(group, {}, evidence, "Multiple unlabelled table cells")

    # Keep incomplete headings as evidence, without turning a label into a value.
    def finish_section():
        if context and not prose:
            add(context, {}, [label_source], "Label has no explicit value")

    prose = None
    last_author = None
    for order, item in enumerate(iter_block_items(doc), 1):
        if order > 10000:
            raise ValueError("Block limit")
        if isinstance(item, Table):
            last_author = None
            prior = len(groups[context]) if context else 0
            table_rows(item, order, context, label_source)
            if context and len(groups[context]) == prior:
                finish_section()
            context = label_source = prose = None
            continue
        style = item.style.name if item.style else ""
        raw = item.text
        if len(raw) > 16384:
            raise ValueError("Paragraph size")
        if not raw.strip() or is_code_paragraph(item, raw.strip()):
            last_author = None
            continue
        heading = heading_level(style)
        kind = (
            "heading"
            if heading
            else "list" if is_list_paragraph(item, raw) else "paragraph"
        )
        explicit_styles = ("title", "subtitle")
        style_role = normalize(item.style.style_id or "") if item.style else ""
        # Word style IDs are stable even when localized. Avoid substring
        # matching such as Book Title, and don't infer any Heading 1.
        styled_role = (
            style_role
            if style_role in explicit_styles
            else (
                normalize(style)
                if item.style
                and item.style.builtin
                and normalize(style) in explicit_styles
                else None
            )
        )
        for line_no, line in enumerate(raw.split("\n"), 1):
            # A numbered heading or a styled title has literal text. Only strip
            # list-marker syntax when the source is actually a list, never
            # from document headings or title/subtitle content.
            text = (
                re.sub(r"^(?:[-*•]|\d+[.)])\s+", "", line.strip())
                if not styled_role
                and (
                    kind == "list"
                    or (kind == "paragraph" and line.strip().startswith("• "))
                )
                else line.strip()
            )
            if not text:
                continue
            line_kind = (
                "list"
                if kind == "paragraph" and line.strip().startswith("• ")
                else kind
            )
            source = dict(
                source_order=order, kind=line_kind, style=style, line=line_no, text=line
            )
            if context in SCHEMAS and re.match(r"^by\s+default\b", text, re.I):
                context = label_source = prose = last_author = None
                continue
            match = FIELD.match(text)
            name = normalize(match[1] if match else text)
            group = LABELS.get(name)
            byline = re.fullmatch(r"(?:written by|authored by)\s+(.+)", text, re.I)
            field = COLUMNS.get(name) if match else None
            if (
                last_author
                and field in ("role", "organization")
                and kind == "paragraph"
                and not last_author["fields"][field]
                and match[2].strip()
            ):
                last_author["fields"][field] = match[2].strip()
                last_author["evidence"].append(source)
                continue
            last_author = None
            if styled_role and group != styled_role:
                finish_section()
                # Word's built-in role is direct evidence, but a conflicting
                # written role must produce an uncertain candidate. Keep the
                # complete literal value and provenance for manual review.
                reason = (
                    "Word style conflicts with an explicit metadata label"
                    if group or byline
                    else None
                )
                add(styled_role, {"value": text}, [source], reason)
                context = label_source = prose = None
            elif group or byline:
                finish_section()
                context = label_source = prose = None
                group = group or "authors"
                value = (
                    match[2].strip() if match else byline[1].strip() if byline else ""
                )
                if value:
                    entry = add_text(group, value, [source])
                    if group == "authors" and entry["fields"]["name"]:
                        last_author = entry
                else:
                    context, label_source = group, source
            elif heading:
                finish_section()
                context = label_source = prose = None
            elif context:
                if context in ("executive_summary", "disclaimer") and prose:
                    prose["fields"]["value"] += "\n" + text
                    prose["evidence"].append(source)
                else:
                    prose = add_text(
                        context, text, [label_source, source], implicit=True
                    )
                if context == "authors" and prose["fields"]["name"]:
                    last_author = prose
                if context in ("title", "subtitle", "date"):
                    context = label_source = None

    finish_section()
    result = {}
    for group, rows in groups.items():
        seen = {}
        for row in rows:
            identity = tuple(normalize(v or "") for v in row["fields"].values())
            if not any(identity):
                continue
            if group in SCHEMAS and identity[0] and identity not in seen:
                for prior_key, prior in seen.items():
                    if prior_key[0] == identity[0]:
                        for conflict in (prior, row):
                            conflict.update(
                                status="uncertain",
                                reason="Same identifier with different details",
                            )
            if identity in seen:
                for duplicate in (seen[identity], row):
                    duplicate.update(
                        status="uncertain", reason="Duplicate source entries"
                    )
            else:
                seen[identity] = row
        if len(seen) > 1 and group not in SCHEMAS:
            for row in rows:
                row.update(
                    status="uncertain",
                    reason="Multiple values. Confirm the intended source",
                )
        status = (
            "unknown"
            if not rows
            else (
                "uncertain"
                if any(r["status"] == "uncertain" for r in rows)
                else "candidate"
            )
        )
        result[group] = dict(status=status, rows=rows)
    return dict(document_sha256=hashlib.sha256(blob).hexdigest(), groups=result)


if __name__ == "__main__":
    try:
        print(
            json.dumps(
                extract_candidates(sys.stdin.buffer.read(MAX_INPUT + 1)),
                ensure_ascii=False,
            )
        )
    except Exception:
        sys.exit(1)
