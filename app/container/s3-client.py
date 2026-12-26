#!/usr/bin/env python3
"""Bridge DocEngine object operations to the configured versioned MinIO bucket."""

import json
import os
import sys
import urllib.parse

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

request = json.load(sys.stdin)
request_url = urllib.parse.urlsplit(request["path"])
bucket, key = request_url.path.lstrip("/").split("/", 1)
assert bucket == os.environ["S3_BUCKET"]
key = urllib.parse.unquote(key)
assert all(segment not in ("", ".", "..") for segment in key.split("/"))
query_params = urllib.parse.parse_qs(request_url.query)
s3_client = boto3.client(
    "s3",
    endpoint_url=os.environ["S3_ENDPOINT"],
    region_name="us-east-1",
    aws_access_key_id=os.environ["S3_ACCESS_KEY"],
    aws_secret_access_key=os.environ["S3_SECRET_KEY"],
    config=Config(
        signature_version="s3v4",
        s3={"addressing_style": "path"},
        connect_timeout=5,
        read_timeout=20,
        retries={"max_attempts": 1},
    ),
)
# The caller expects an HTTP-style status/header/body stream on standard output.
try:
    if request["method"] == "PUT":
        assert not request_url.query
        request_headers = request["headers"]
        assert request_headers["if-none-match"] == "*"
        with open(request["file"], "rb") as input_file:
            response = s3_client.put_object(
                Bucket=bucket,
                Key=key,
                Body=input_file,
                ContentType=request_headers["content-type"],
                IfNoneMatch="*",
            )
        body = b""
    elif request["method"] == "GET":
        assert not query_params or set(query_params) == {"versionId"}
        get_arguments = {"Bucket": bucket, "Key": key}
        if query_params:
            get_arguments["VersionId"] = query_params["versionId"][0]
        response = s3_client.get_object(**get_arguments)
        body = response["Body"].read(128 * 1024 * 1024 + 1)
        assert len(body) <= 128 * 1024 * 1024
    else:
        raise ValueError("Invalid method")
    response_metadata = response["ResponseMetadata"]
    response_headers = response_metadata["HTTPHeaders"]
    response_prefix = (
        "HTTP/1.1 {} OK\r\n".format(response_metadata["HTTPStatusCode"])
        + "".join(
            "{}: {}\r\n".format(header_name, header_value)
            for header_name, header_value in response_headers.items()
        )
        + "\r\n"
    )
    sys.stdout.buffer.write(response_prefix.encode() + body)
except ClientError as client_error:
    error_code = client_error.response["Error"]["Code"]
    http_status = client_error.response["ResponseMetadata"]["HTTPStatusCode"]
    sys.stdout.buffer.write(
        ("HTTP/1.1 {} Error\r\n\r\n{}".format(http_status, error_code)).encode()
    )
