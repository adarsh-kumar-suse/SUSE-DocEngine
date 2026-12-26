import os, sys, json, hashlib, collections, boto3
from botocore.config import Config

rows = json.load(sys.stdin)
assert rows
s = boto3.client(
    "s3",
    endpoint_url=os.environ["S3_ENDPOINT"],
    region_name="us-east-1",
    aws_access_key_id=os.environ["S3_ACCESS_KEY"],
    aws_secret_access_key=os.environ["S3_SECRET_KEY"],
    config=Config(s3={"addressing_style": "path"}),
)
counts = collections.Counter()
marker = b"DOCENGINE-CONTAINER-PORTABLE-MARKER"
html_marker = 0
for r in rows:
    assert (
        r["state"] == "available"
        and r["version_id"]
        and r["bucket"] == os.environ["S3_BUCKET"]
    )
    v = s.get_object(Bucket=r["bucket"], Key=r["object_key"], VersionId=r["version_id"])
    data = v["Body"].read()
    assert (
        v["VersionId"] == r["version_id"]
        and len(data) == r["size_bytes"]
        and hashlib.sha256(data).hexdigest() == r["digest"]
    ), r["object_key"]
    counts[r["mime"]] += 1
    if r["mime"] == "application/pdf":
        assert data.startswith(b"%PDF-")
    if r["mime"] == "text/html" and marker in data:
        html_marker += 1
    assert r["object_key"].startswith("pipelines/")
print(
    "Verified versioned MinIO reads with exact PostgreSQL bytes/SHA-256:",
    len(rows),
    "objects",
    dict(counts),
    "HTML marker",
    html_marker,
)
assert html_marker and counts["application/pdf"] >= 1
