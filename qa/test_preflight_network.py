"""Portable preflight opt-in tests. No listening services or real credentials."""
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def available_ports():
    sockets = [socket.socket() for _ in range(4)]
    try:
        for sock in sockets:
            sock.bind(("127.0.0.1", 0))
        return [sock.getsockname()[1] for sock in sockets]
    finally:
        for sock in sockets:
            sock.close()

def fixture():
    data = {}
    for line in (ROOT / ".env.example").read_text().splitlines():
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            data[k] = v
    data.update(dict(zip(["APP_PORT", "POSTGRES_PORT", "MINIO_API_PORT", "MINIO_CONSOLE_PORT"], map(str, available_ports()))))
    data.update(LAB_ADMIN_USERNAME="testadmin", LAB_ADMIN_PASSWORD="syntheticHumanTest0000012345",
                DOCENGINE_DB_PASSWORD="syntheticDbTest000001234567", S3_SECRET_KEY="syntheticS3Test000001234567",
                DAPS_RENDER_TOKEN="syntheticDapsTest000001234567890123", COMPOSE_PROFILES="")
    return data

def run(changes):
    config = fixture()
    config.update(changes)
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp) / ".env.local"
        target.write_text("\n".join(f"{k}={v}" for k, v in config.items()) + "\n")
        return subprocess.run([sys.executable, str(ROOT / "preflight.py"), str(target)], capture_output=True,text=True)

class NetworkPreflight(unittest.TestCase):
    def test_loopback_and_lan(self):
        self.assertEqual(run({}).returncode,0)
        result = run(dict(APP_BIND_HOST="0.0.0.0", LAB_ALLOW_LAN="true", APP_HOST="192.168.1.50", LAB_DEMO_MODE="false"))
        self.assertEqual(result.returncode,0,result.stderr)
    def test_block_unsafe(self):
        for changes in [
            dict(APP_BIND_HOST="0.0.0.0", APP_HOST="192.168.1.50"),
            dict(APP_BIND_HOST="0.0.0.0", LAB_ALLOW_LAN="true", APP_HOST="8.8.8.8"),
            dict(APP_BIND_HOST="0.0.0.0", LAB_ALLOW_LAN="true", APP_HOST="192.168.1.50", LAB_DEMO_MODE="true"),
            dict(APP_BIND_HOST="0.0.0.0", LAB_ALLOW_LAN="true", APP_HOST="192.168.1.50", LAB_ADMIN_PASSWORD="short123"),
            dict(APP_HOST="192.168.1.50"),
        ]:
            self.assertNotEqual(run(changes).returncode,0)
if __name__ == "__main__":
    unittest.main()
