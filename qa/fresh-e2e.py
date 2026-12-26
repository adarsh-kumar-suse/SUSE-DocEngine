from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from docx import Document
import io, re, struct, zlib, os, json, time, subprocess

BASE = os.environ["DOCENGINE_TEST_URL"]
EVID = Path(os.environ.get("DOCENGINE_TEST_OUTPUT", "logs/fresh-e2e"))
EVID.mkdir(parents=True, exist_ok=True)
MARK = "DOCENGINE-CONTAINER-PORTABLE-MARKER"
doc = EVID / "Fresh_Synthetic_QA.docx"


def chunk(k, d):
    return struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))


header = struct.pack(">IIBBBBB", 2400, 600, 8, 2, 0, 0, 0)
pixels = (b"\0" + bytes([20, 100, 80]) * 2400) * 600
png = (
    bytes.fromhex("89504e470d0a1a0a")
    + chunk(b"IHDR", header)
    + chunk(b"IDAT", zlib.compress(pixels))
    + chunk(b"IEND", b"")
)
d = Document()
d.add_paragraph("DocEngine Container Integration — Test", style="Title")
d.add_paragraph("WSO2 reference configuration synthetic test", style="Subtitle")
d.add_heading("Introduction", 1)
d.add_paragraph(
    "This document validates the private DAPS renderer and durable PostgreSQL and MinIO storage."
)
d.add_heading("Verification", 1)
d.add_paragraph(MARK)
d.add_picture(io.BytesIO(png))
d.save(doc)
assert not (
    EVID / "v1-job.txt"
).exists(), "Existing fixture; resume rather than create duplicate."
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    p = b.new_page(viewport={"width": 1440, "height": 960})
    p.set_default_timeout(180000)
    expect.set_options(timeout=180000)
    p.route(
        "**/*",
        lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort(),
    )
    button = lambda name: p.get_by_role("button", name=name, exact=True)
    p.on("pageerror", lambda e: print("Page error:", e.name, flush=True))
    try:
        p.goto(BASE + "/login")
        button("Email & Password").click()
        p.get_by_placeholder("Email or username").fill(os.environ["DOCENGINE_TEST_ADMIN_USERNAME"])
        p.get_by_placeholder("Password", exact=True).fill(os.environ["DOCENGINE_TEST_ADMIN_PASSWORD"])
        p.locator("form button[type=submit]").click()
        expect(p).to_have_url(BASE + "/")
        jobs = p.request.get(BASE + "/api/jobs")
        assert (
            jobs.ok and jobs.json() == []
        ), "Run only against a fresh isolated local lab"
        p.screenshot(path=str(EVID / "candidate-dashboard-before.png"))
        print("Fresh admin login and empty jobs PASS", flush=True)
        catalog = p.request.get(BASE + "/api/trd-catalog").json()
        assert catalog["commit"]
        p.goto(BASE + "/variable-catalog")
        expect(button("Auto-Sync")).to_be_visible()
        expect(p.get_by_role("navigation", name="Catalog sources")).to_be_visible()
        print("EXISTING_CATALOG_READ_PASS", catalog["commit"], flush=True)
        p.goto(BASE + "/")
        p.get_by_role("link", name="Start a Project", exact=True).first.click()
        p.get_by_label("Project name").fill("Fresh Portable QA WSO2")
        p.locator("#partner").select_option("wso2")
        p.locator("#distinctive").fill("fresh-portable-v6")
        button("Validate").click()
        with p.expect_response(
            lambda r: r.url.endswith("/structure/save"), timeout=30000
        ) as response:
            button("Save Structure").click()
        assert response.value.status == 201, (
            response.value.status,
            response.value.text()[:500],
        )
        expect(p).to_have_url(re.compile("/pipeline-studio/job-"))
        job = p.url.split("/")[-1]
        (EVID / "v1-job.txt").write_text(job)
        j = p.request.get(BASE + "/api/jobs/" + job).json()
        project = j["projectId"]
        logical = j["logicalPipelineId"]
        assert j["editionNo"] == 1 and j["pipelineWorkspace"]["partnerName"] == "wso2"
        (EVID / "v1-project.txt").write_text(project)
        (EVID / "logical-pipeline.txt").write_text(logical)
        print("NEW PROJECT/V1", project, logical, job, flush=True)
        p.wait_for_timeout(2000)
        expect(p.get_by_label("Select DOCX file")).to_be_enabled()
        with p.expect_response(
            lambda r: r.url.endswith("/upload-for-review"), timeout=180000
        ) as upload:
            p.get_by_label("Select DOCX file").set_input_files(str(doc))
        assert upload.value.status == 200, (
            upload.value.status,
            upload.value.text()[:300],
        )
        expect(p.get_by_label("Block text", exact=True).last).to_be_visible(
            timeout=180000
        )
        p.screenshot(path=str(EVID / "candidate-extraction.png"))
        print("DOCX extraction PASS", flush=True)
        p.locator(".inspector-tabs button").last.click()
        p.locator('[data-group="title"] .candidate-confirm').click()
        p.locator('[data-group="subtitle"] .candidate-confirm').click()
        expect(button("Freeze & Next")).to_be_enabled()
        button("Freeze & Next").click()
        button("Generate Draft").click()
        expect(p.get_by_label("Generated draft source")).to_be_visible(timeout=180000)
        assert MARK in p.get_by_label("Generated draft source").text_content()
        print("Review/freeze/generate PASS", flush=True)
        for fmt in ["HTML", "PDF"]:
            p.get_by_role("group", name="Draft preview format").get_by_role(
                "button", name=fmt, exact=True
            ).click()
            with p.expect_response(
                lambda r: r.url.endswith("/render"), timeout=340000
            ) as response:
                button("Render Draft " + fmt).click()
            assert response.value.status == 200, (
                fmt,
                response.value.status,
                response.value.text()[:500],
            )
            print("DAPS remote draft", fmt, "PASS", flush=True)
        button("Save Reviewed Draft").click()
        p.locator("dialog[open] input").check()
        button("Confirm & Save").click()
        expect(p.get_by_text("Saved to workspace", exact=True)).to_be_visible()
        print("Reviewed Draft saved PASS", flush=True)
        p.screenshot(path=str(EVID / "candidate-draft-saved.png"))
        print("SYNTHETIC_RENDER_AND_SAVE_PASS", flush=True)
    except Exception:
        p.screenshot(path=str(EVID / "candidate-browser-failure.png"))
        raise
    finally:
        b.close()
