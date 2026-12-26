"""Rebuild the local catalog from pinned UTF-8 blobs, or verify it offline."""

import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import urllib.request

REPO = "SUSE/technical-reference-documentation"
PIN = "18a136c905a5e8fe19105567b325989eb6811801"
# SHA-256 over sorted path/blob pairs from the pinned recursive Git tree.
INVENTORY_HASH = "dff03e47cc3f2143b2217dc51428fa4683d35510dd8c7b01c08d52b493159bb2"
OUTPUT = Path(__file__).resolve().parents[1] / "catalog" / "trd.json"


def fetch(url):
    with urllib.request.urlopen(url, timeout=40) as response:
        return response.read()


def inventory():
    tree = json.loads(
        fetch(f"https://api.github.com/repos/{REPO}/git/trees/{PIN}?recursive=1")
    )
    if tree["sha"] != PIN or tree["truncated"]:
        raise ValueError("Incomplete or unexpected tree")
    return {
        i["path"]: i["sha"]
        for i in tree["tree"]
        if i["mode"] in ("100644", "100755")
        and re.fullmatch(
            r"(references|kubernetes/start|linux/start)/[a-z0-9-]+/adoc/[^/]+-vars\.adoc",
            i["path"],
        )
    }


def download(name):
    return fetch(f"https://raw.githubusercontent.com/{REPO}/{PIN}/{name}").decode(
        "utf-8"
    )


def sources(paths, texts):
    inventory_text = "".join(f"{name} {paths[name]}\n" for name in sorted(paths))
    if hashlib.sha256(inventory_text.encode()).hexdigest() != INVENTORY_HASH:
        raise ValueError("Pinned path/blob inventory mismatch")
    result = []
    for name in sorted(paths):
        raw = texts[name].encode()
        blob = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
        if paths[name] != blob:
            raise ValueError(f"Blob mismatch for {name}")
        stem = Path(name).name.removesuffix("-vars.adoc")
        result.append(
            dict(
                path=name,
                blob=blob,
                sha256=hashlib.sha256(raw).hexdigest(),
                provider=name.split("/")[-3],
                solution=stem[3:],
                type=stem[:2].upper(),
                archived=not name.startswith("references/"),
                source=texts[name],
            )
        )
    current = [f for f in result if not f["archived"]]
    if (len(current), len({f["provider"] for f in current}), len(result)) != (
        13,
        11,
        17,
    ):
        raise ValueError("Inventory mismatch")
    return result


def classify(key):
    if re.match(
        r"^(?:author|contrib|editor|other\d|rev\d|revision|doc(?:date|year|title|subtitle|slug|id)|article-id|title|subtitle|summary|executive-summary|description|disclaimer|meta|usecase|trdtype|keywords|abstract|copyright|date|task\d)",
        key,
    ):
        return "Document only"
    if re.search(
        r"(?:^comp\d+$|-(?:provider|brand|long|short|full|website|version\d*|docs?|url|repo|registry|support-matrix)(?:-|$))",
        key,
    ):
        return "Reusable"
    return "Review"


def parse(source):
    lines = source.lstrip("\ufeff").splitlines()
    rows, comments = [], []
    block = False
    i = 0
    while i < len(lines):
        start = i
        line = lines[i]
        i += 1
        if line.strip() == "////":
            block = not block
            comments.append(line)
            continue
        if block or line.startswith("//"):
            comments.append(line)
            continue
        match = re.fullmatch(r":([\w.-]+):[ \t]*(.*)", line)
        if not match:
            comments = []
            continue
        name, value = match.groups()
        key = name.lower()
        while i < len(lines) and value.rstrip().endswith(" " + chr(92)):
            value = value.rstrip()[:-2] + " " + lines[i].lstrip()
            i += 1
        refs = sorted(
            set(r.lower() for r in re.findall(r"(?<!\\)\{([\w.-]+)\}", value))
        )
        rows.append(
            dict(
                name=name,
                key=key,
                value=value,
                line=start + 1,
                end=i,
                comments="\n".join(comments),
                refs=refs,
                category=classify(key),
            )
        )
        comments = []
    by_key = {}
    for row in rows:
        by_key.setdefault(row["key"], []).append(row)
    for row in rows:
        peers = by_key[row["key"]]
        row["duplicates"] = [r["line"] for r in peers if r is not row]
        row["conflict"] = any(r["value"] != row["value"] for r in peers)
        row["missing"] = [key for key in row["refs"] if key not in by_key]
        if row["category"] == "Review" and any(
            row["key"] + "-" + suffix in by_key
            for suffix in ("brand", "provider", "website", "long")
        ):
            row["category"] = "Reusable"
    # Document dependencies and ambiguous references cannot qualify as reusable.
    changed = True
    while changed:
        changed = False
        for row in rows:
            if row["category"] != "Reusable":
                continue
            if (
                row["conflict"]
                or row["missing"]
                or any(
                    dep["category"] != "Reusable" or dep["conflict"]
                    for ref in row["refs"]
                    for dep in by_key[ref]
                )
            ):
                row["category"] = "Review"
                changed = True
    return rows


def build(files):
    for file in files:
        file["rows"] = parse(file["source"])
    return (
        json.dumps(
            dict(repository=REPO, commit=PIN, files=files), ensure_ascii=False, indent=2
        )
        + "\n"
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--check", action="store_true", help="Offline verification of hashes and index"
    )
    args = cli.parse_args()
    if args.check:
        cached = json.loads(OUTPUT.read_text(encoding="utf-8"))["files"]
        paths = {f["path"]: f["blob"] for f in cached}
        texts = {f["path"]: f["source"] for f in cached}
    else:
        paths = inventory()
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            texts = dict(zip(paths, pool.map(download, paths)))
    index = build(sources(paths, texts))
    if args.check:
        if index.encode() != OUTPUT.read_bytes():
            raise SystemExit("Catalog drift")
    else:
        OUTPUT.parent.mkdir(exist_ok=True)
        tmp = OUTPUT.with_suffix(".tmp")
        tmp.write_bytes(index.encode())
        tmp.replace(OUTPUT)
    print(
        f"{len(paths)} verified sources, {hashlib.sha256(index.encode()).hexdigest()}"
    )
