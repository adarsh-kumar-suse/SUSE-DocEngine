#!/usr/bin/env python3
import hashlib, hmac, http.server, json, os, re, socketserver, subprocess, threading, time

ROOT = "/render-spool"
TOKEN = os.environ["DAPS_RENDER_TOKEN"]
LOCK = threading.Semaphore(1)


class Handler(http.server.BaseHTTPRequestHandler):
    def reply(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def auth(self):
        return hmac.compare_digest(
            self.headers.get("Authorization", ""), "Bearer " + TOKEN
        )

    def do_GET(self):
        if self.path != "/health" or not self.auth():
            return self.reply(403, {"error": "Forbidden"})
        v = subprocess.run(
            ["daps", "--version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=10,
            universal_newlines=True,
        )
        self.reply(
            200 if v.returncode == 0 else 503,
            {"version": v.stdout.strip(), "service": "daps-renderer"},
        )

    def do_POST(self):
        if self.path != "/v1/render" or not self.auth():
            return self.reply(403, {"error": "Forbidden"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            assert 0 < n <= 4096
            j = json.loads(self.rfile.read(n))
            assert set(j) == {"id", "dc", "format", "stage"}
            ident = j["id"]
            dc = j["dc"]
            fmt = j["format"]
            stage = j["stage"]
            assert (
                re.match(r"^[0-9a-f]{32}$", ident)
                and re.match(r"^DC-[A-Za-z0-9_.-]{1,180}$", dc)
                and fmt in ("html", "pdf")
            )
            assert not stage or re.match(r"^\.daps-source-[A-Za-z0-9_-]{1,80}$", stage)
            root = os.path.realpath(os.path.join(ROOT, ident))
            assert (
                root == os.path.join(ROOT, ident)
                and os.path.isdir(root)
                and os.path.isfile(os.path.join(root, dc))
            )
            build = os.path.join(root, "build", "docengine", dc)
            os.makedirs(build, exist_ok=True)
            assert os.path.realpath(build) == build
            args = ["daps", "-d", dc, "--builddir=" + build]
            if os.path.isdir(os.path.join(root, "media/src")):
                args.append("--imgsrcdir=media/src")
            if stage:
                assert os.path.isdir(os.path.join(root, stage))
                args.append("--srcdir=" + stage)
            args.append(fmt)
        except Exception:
            return self.reply(400, {"error": "Invalid render request"})
        if not LOCK.acquire(False):
            return self.reply(409, {"error": "Renderer busy"})
        start = time.time()
        print("render request id={} dc={} format={}".format(ident, dc, fmt), flush=True)
        try:
            run = subprocess.run(
                args,
                cwd=root,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=290,
                universal_newlines=True,
            )
            print(
                "render result id={} format={} exit={} seconds={:.1f}".format(
                    ident, fmt, run.returncode, time.time() - start
                ),
                flush=True,
            )
            return self.reply(
                200,
                {
                    "status": run.returncode,
                    "stdout": run.stdout[-60000:],
                    "stderr": run.stderr[-60000:],
                },
            )
        except subprocess.TimeoutExpired:
            return self.reply(504, {"error": "Rendering timed out"})
        except Exception:
            return self.reply(500, {"error": "Rendering failed"})
        finally:
            LOCK.release()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


print("DAPS renderer listening 8080, authenticated requests only", flush=True)
Server(("0.0.0.0", 8080), Handler).serve_forever()
