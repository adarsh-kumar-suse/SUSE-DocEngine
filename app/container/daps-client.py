#!/usr/bin/env python3
"""Send verified document sources to the private DAPS renderer and retrieve its output."""

import json
import os
import shutil
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

SPOOL_ROOT = Path("/render-spool")
RENDER_ENDPOINT = os.environ["DAPS_RENDER_URL"].rstrip("/")
RENDER_TOKEN = os.environ["DAPS_RENDER_TOKEN"]
assert RENDER_ENDPOINT == "http://daps-renderer:8080"


def request(path, data=None):
    """Call the fixed private renderer endpoint with its configured bearer token."""
    render_request = urllib.request.Request(
        RENDER_ENDPOINT + path,
        data=json.dumps(data).encode() if data else None,
        headers={
            "Authorization": "Bearer " + RENDER_TOKEN,
            "Content-Type": "application/json",
        },
    )
    return json.loads(urllib.request.urlopen(render_request, timeout=305).read())


if sys.argv[1] == "--version":
    print(request("/health")["version"])
    sys.exit(0)
source_dir = Path(sys.argv[1]).resolve()
dc_name, output_format, stage_path = sys.argv[2:5]
assert any(
    source_dir.is_relative_to(Path(workspace_root))
    for workspace_root in ("/app/local-data", "/app/references")
)
assert output_format in ("html", "pdf")
render_id = uuid.uuid4().hex
spool_dir = SPOOL_ROOT / render_id
spool_dir.mkdir(mode=0o700)
total_bytes = 0
allowed_roots = [source_dir, Path("/app/common")]


def copy_verified_tree(source_path, destination_path):
    """Copy only allowed paths, following links within the private source/spool roots."""
    global total_bytes
    resolved_path = source_path.resolve(strict=True)
    assert any(
        resolved_path.is_relative_to(allowed_root) for allowed_root in allowed_roots
    ), "Unsafe render source path"
    if resolved_path.is_dir():
        destination_path.mkdir(parents=True, exist_ok=True)
        for child in source_path.iterdir():
            copy_verified_tree(child, destination_path / child.name)
    else:
        assert resolved_path.is_file()
        total_bytes += resolved_path.stat().st_size
        assert total_bytes <= 128 * 1024 * 1024, "Render input exceeds 128 MiB"
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(resolved_path, destination_path)


try:
    copy_verified_tree(source_dir / dc_name, spool_dir / dc_name)
    copy_verified_tree(source_dir / "adoc", spool_dir / "adoc")
    if (source_dir / "media/src").is_dir():
        copy_verified_tree(source_dir / "media/src", spool_dir / "media/src")
        (spool_dir / "images").symlink_to("media")
    if stage_path:
        copy_verified_tree(source_dir / stage_path, spool_dir / stage_path)
    render_result = request(
        "/v1/render",
        {"id": render_id, "dc": dc_name, "format": output_format, "stage": stage_path},
    )
    exit_status = int(render_result["status"])
    if exit_status == 0:
        build_dir = spool_dir / "build/docengine" / dc_name
        assert build_dir.is_dir() and build_dir.resolve().is_relative_to(spool_dir)
        reported_paths = [
            Path(line.strip()).resolve()
            for line in render_result.get("stdout", "").splitlines()
            if line.strip().startswith(str(spool_dir) + "/")
        ]
        verified_artifact = next(
            (
                candidate
                for candidate in reversed(reported_paths)
                if candidate.is_relative_to(build_dir)
                and (
                    (
                        output_format == "html"
                        and candidate.is_dir()
                        and (candidate / "index.html").is_file()
                    )
                    or (
                        output_format == "pdf"
                        and candidate.is_file()
                        and candidate.suffix == ".pdf"
                    )
                )
            ),
            None,
        )
        assert verified_artifact is not None, "DAPS did not report a verified artifact"
        # Transfer only the reported render. Resolve links only inside this private spool, never tool caches or host paths.
        allowed_roots = [spool_dir]
        copy_verified_tree(
            verified_artifact, source_dir / verified_artifact.relative_to(spool_dir)
        )

    print(
        render_result.get("stdout", "").replace(str(spool_dir), str(source_dir)), end=""
    )
    print(
        render_result.get("stderr", "").replace(str(spool_dir), str(source_dir)),
        end="",
        file=sys.stderr,
    )
    sys.exit(exit_status)
finally:
    shutil.rmtree(spool_dir)
