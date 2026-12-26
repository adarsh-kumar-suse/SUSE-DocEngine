"""Refresh the public variable catalog only; never touch working documents/templates."""

import argparse
import concurrent.futures
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import urllib.error
import urllib.request
from urllib.parse import quote
from trd_catalog import REPO, parse

API = f"https://api.github.com/repos/{REPO}"
RAW = f"https://raw.githubusercontent.com/{REPO}"
SHA = re.compile(r"[0-9a-f]{40}\Z")
SOURCE = re.compile(
    r"(references|kubernetes/start|linux/start)/[a-z0-9-]+/adoc/(gs|rc)[_-][A-Za-z0-9._-]+-vars\.adoc\Z",
    re.I,
)
MAX_TREE = 12 * 1024 * 1024
MAX_SOURCE = 512 * 1024
MAX_FILES = 200
MAX_CATALOG = 24 * 1024 * 1024


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected upstream redirect")


def fetch(url, limit):
    if not (url.startswith(API + "/") or url.startswith(RAW + "/")):
        raise ValueError("Unexpected upstream URL")
    opener = urllib.request.build_opener(NoRedirect())
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "SUSE-DocEngine-catalog-sync",
            "Accept": "application/json" if url.startswith(API) else "text/plain",
        },
    )
    with opener.open(req, timeout=15) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Upstream resource too large")
        return data


def oid(value):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise ValueError("Invalid Git object ID")
    return value


def read_catalog(path):
    data = json.loads(path.read_bytes())
    if (
        data.get("repository") != REPO
        or not isinstance(data.get("files"), list)
        or not data["files"]
    ):
        raise ValueError("Invalid catalog snapshot")
    oid(data.get("commit"))
    return data


def atomic_write(target, data):
    raw = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()
    if len(raw) > MAX_CATALOG:
        raise ValueError("Catalog exceeds size limit")
    fd, tmp = tempfile.mkstemp(prefix=".trd-", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def refresh(target, fallback, loader=fetch):
    target = Path(target)
    fallback = Path(fallback)
    target.parent.mkdir(parents=True, exist_ok=True)
    with (target.parent / "trd-catalog.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"status": "busy"}
        current = read_catalog(target if target.exists() else fallback)
        head = json.loads(loader(API + "/commits/main", MAX_SOURCE))
        commit = oid(head.get("sha"))
        tree_id = oid(head.get("commit", {}).get("tree", {}).get("sha"))
        if commit == current["commit"]:
            return {
                "status": "up-to-date",
                "commit": commit,
                "files": len(current["files"]),
                "declarations": sum(len(f["rows"]) for f in current["files"]),
            }
        tree = json.loads(
            loader(API + "/git/trees/" + tree_id + "?recursive=1", MAX_TREE)
        )
        if (
            tree.get("sha") != tree_id
            or tree.get("truncated") is not False
            or not isinstance(tree.get("tree"), list)
        ):
            raise ValueError("Incomplete upstream tree")
        entries = {}
        for entry in tree["tree"]:
            name = entry.get("path", "")
            if (
                entry.get("type") != "blob"
                or entry.get("mode") not in ("100644", "100755")
                or not SOURCE.fullmatch(name)
            ):
                continue
            if name in entries:
                raise ValueError("Duplicate upstream path")
            size = entry.get("size")
            if not isinstance(size, int) or not (0 < size <= MAX_SOURCE):
                raise ValueError("Invalid source size")
            entries[name] = (oid(entry.get("sha")), size)
        current_paths = [name for name in entries if name.startswith("references/")]
        if not current_paths or len(entries) > MAX_FILES:
            raise ValueError("Unexpected source inventory")
        old = {f["path"]: f for f in current["files"]}

        def download(name):
            blob, size = entries[name]
            saved = old.get(name)
            if saved and saved["blob"] == blob:
                raw = saved["source"].encode()
            else:
                raw = loader(
                    RAW + "/" + commit + "/" + quote(name, safe="/"), MAX_SOURCE
                )
            if (
                len(raw) != size
                or hashlib.sha1(
                    b"blob " + str(len(raw)).encode() + b"\0" + raw
                ).hexdigest()
                != blob
            ):
                raise ValueError("Git blob verification failed")
            source = raw.decode("utf-8")
            stem = Path(name).name[: -len("-vars.adoc")]
            rows = parse(source)
            if not rows:
                raise ValueError("Empty variable source")
            return dict(
                path=name,
                blob=blob,
                sha256=hashlib.sha256(raw).hexdigest(),
                provider=name.split("/")[-3],
                solution=stem[3:],
                type=stem[:2].upper(),
                archived=not name.startswith("references/"),
                source=source,
                rows=rows,
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            files = list(pool.map(download, sorted(entries)))
        result = dict(repository=REPO, commit=commit, files=files)
        atomic_write(target, result)
        return {
            "status": "updated",
            "commit": commit,
            "files": len(files),
            "declarations": sum(len(f["rows"]) for f in files),
        }


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--target", type=Path, required=True)
    p.add_argument("--fallback", type=Path, required=True)
    a = p.parse_args()
    print(json.dumps(refresh(a.target, a.fallback)))
