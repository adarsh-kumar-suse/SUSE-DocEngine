"""Mocked private renderer and versioned object wire contracts."""

import contextlib
import io
import json
import os
import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from botocore.exceptions import ClientError

APP = Path(__file__).resolve().parents[1]
DAPS = APP / "container/daps-client.py"
S3 = APP / "container/s3-client.py"
FAKE_ENV = {
    "DAPS_RENDER_URL": "http://daps-renderer:8080",
    "DAPS_RENDER_TOKEN": "test-token",
    "S3_BUCKET": "test-bucket",
    "S3_ENDPOINT": "http://minio:9000",
    "S3_ACCESS_KEY": "test-only",
    "S3_SECRET_KEY": "test-only",
}


class ClientContracts(unittest.TestCase):
    def test_daps_version_transport(self):
        output = io.StringIO()
        with (
            patch.dict(os.environ, FAKE_ENV),
            patch.object(sys, "argv", ["daps-client.py", "--version"]),
            patch(
                "urllib.request.urlopen",
                return_value=io.BytesIO(b'{"version":"test-daps"}'),
            ) as urlopen,
            contextlib.redirect_stdout(output),
            self.assertRaises(SystemExit) as exit_result,
        ):
            runpy.run_path(str(DAPS), run_name="__main__")
        self.assertEqual(exit_result.exception.code, 0)
        self.assertEqual(output.getvalue(), "test-daps\n")
        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "http://daps-renderer:8080/health")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-token")
        self.assertEqual(request.get_header("Content-type"), "application/json")
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 305)
        self.assertIsNone(request.data)

    def run_s3(self, payload, client):
        raw = io.BytesIO()
        output = io.TextIOWrapper(raw, encoding="utf-8")
        with (
            patch.dict(os.environ, FAKE_ENV),
            patch.object(sys, "stdin", io.StringIO(json.dumps(payload))),
            patch.object(sys, "stdout", output),
            patch("boto3.client", return_value=client) as factory,
        ):
            runpy.run_path(str(S3), run_name="__main__")
        output.flush()
        result = raw.getvalue()
        output.detach()
        self.assertEqual(factory.call_args.args, ("s3",))
        kwargs = factory.call_args.kwargs
        self.assertEqual(kwargs["endpoint_url"], "http://minio:9000")
        self.assertEqual(kwargs["region_name"], "us-east-1")
        self.assertEqual(kwargs["config"].signature_version, "s3v4")
        self.assertEqual(kwargs["config"].s3, {"addressing_style": "path"})
        self.assertEqual(kwargs["config"].connect_timeout, 5)
        self.assertEqual(kwargs["config"].read_timeout, 20)
        self.assertEqual(kwargs["config"].retries, {"max_attempts": 1})
        return result

    def test_versioned_get(self):
        client = MagicMock()
        client.get_object.return_value = {
            "ResponseMetadata": {
                "HTTPStatusCode": 200,
                "HTTPHeaders": {"x-amz-version-id": "v1"},
            },
            "Body": io.BytesIO(b"sample"),
        }
        result = self.run_s3(
            {"method": "GET", "path": "/test-bucket/item?versionId=v1"}, client
        )
        client.get_object.assert_called_once_with(
            Bucket="test-bucket", Key="item", VersionId="v1"
        )
        self.assertEqual(
            result, b"HTTP/1.1 200 OK\r\nx-amz-version-id: v1\r\n\r\nsample"
        )

    def test_immutable_put(self):
        client = MagicMock()

        def put(**kwargs):
            self.assertEqual(kwargs["Body"].read(), b"sample")
            self.assertEqual(
                {k: v for k, v in kwargs.items() if k != "Body"},
                {
                    "Bucket": "test-bucket",
                    "Key": "item",
                    "ContentType": "text/plain",
                    "IfNoneMatch": "*",
                },
            )
            return {
                "ResponseMetadata": {
                    "HTTPStatusCode": 200,
                    "HTTPHeaders": {"x-amz-version-id": "v2"},
                }
            }

        client.put_object.side_effect = put
        with tempfile.TemporaryDirectory() as folder:
            file_path = Path(folder) / "sample"
            file_path.write_bytes(b"sample")
            result = self.run_s3(
                {
                    "method": "PUT",
                    "path": "/test-bucket/item",
                    "file": str(file_path),
                    "headers": {"content-type": "text/plain", "if-none-match": "*"},
                },
                client,
            )
        self.assertEqual(result, b"HTTP/1.1 200 OK\r\nx-amz-version-id: v2\r\n\r\n")

    def test_error_wire_contract(self):
        client = MagicMock()
        client.get_object.side_effect = ClientError(
            {
                "Error": {"Code": "NoSuchKey"},
                "ResponseMetadata": {"HTTPStatusCode": 404},
            },
            "GetObject",
        )
        self.assertEqual(
            self.run_s3({"method": "GET", "path": "/test-bucket/missing"}, client),
            b"HTTP/1.1 404 Error\r\n\r\nNoSuchKey",
        )

    def test_invalid_key_rejected(self):
        with self.assertRaises(AssertionError):
            self.run_s3(
                {"method": "GET", "path": "/test-bucket/%2e%2e/secret"}, MagicMock()
            )


if __name__ == "__main__":
    unittest.main()
