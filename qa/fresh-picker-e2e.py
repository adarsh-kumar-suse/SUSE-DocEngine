from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from urllib.parse import quote
import os, re, json

BASE = os.environ["DOCENGINE_TEST_URL"]
E = Path(os.environ.get("DOCENGINE_TEST_OUTPUT", "logs/fresh-e2e"))
job = (E / "v1-job.txt").read_text().strip()
project = (E / "v1-project.txt").read_text().strip()
readback = os.environ.get("V6_READBACK") == "1"
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    p = b.new_page(viewport={"width": 1440, "height": 960})
    p.set_default_timeout(120000)
    expect.set_options(timeout=120000)
    button = lambda name: p.get_by_role("button", name=name, exact=True)
    p.route(
        "**/*",
        lambda r: (
            r.abort()
            if "/api/rendered-html/" in r.request.url
            or "/api/rendered-file?" in r.request.url
            else (r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        ),
    )

    def workspace():
        p.goto(BASE + "/pipeline-studio/" + job)
        if not button("Saved Workspace").is_visible():
            button("2 Workspace & Render").click()
        expect(button("Saved Workspace")).to_be_enabled()
        button("Saved Workspace").click()
        vars_button = (
            p.locator(".file-tree button")
            .filter(has_text=re.compile(r"-vars\.adoc$"))
            .first
        )
        expect(vars_button).to_be_visible()
        path = vars_button.inner_text().strip()
        vars_button.click()
        expect(p.get_by_label("Workspace file editor")).to_be_visible()
        expect(button("Select variables")).to_be_enabled()
        return path

    def picker():
        button("Select variables").click()
        dialog = p.get_by_role("dialog", name="Select catalog variables")
        expect(dialog).to_be_visible()
        expect(dialog).to_contain_text(catalog["commit"][:12])
        return dialog

    def select(source):
        p.get_by_label("Catalog partner").select_option(source["provider"])
        radio = p.get_by_role("radio", name=source["type"], exact=True)
        expect(radio).to_be_enabled()
        radio.check()
        docs = p.get_by_label("Source document", exact=True)
        if docs.count():
            docs.select_option(source["path"])
        expect(p.locator(".picker-source-path")).to_contain_text(source["path"])

    def option(row):
        p.get_by_label("Filter variables").fill(row["key"])
        return (
            p.locator(".import-option")
            .filter(has=p.get_by_text(row["key"], exact=True))
            .first
        )

    def evidence(row, source, opt):
        expect(opt.locator(".picker-row-badge")).to_have_text(row["category"])
        opt.locator("summary").click()
        link = opt.get_by_role("link")
        range_ = (
            "L"
            + str(row["line"])
            + ("-L" + str(row["end"]) if row["end"] > row["line"] else "")
        )
        assert (
            link.get_attribute("href")
            == "https://github.com/SUSE/technical-reference-documentation/blob/"
            + catalog["commit"]
            + "/"
            + quote(source["path"], safe="/")
            + "#"
            + range_
        )
        expect(link).to_be_visible()
        if source.get("source"):
            assert (
                opt.locator("pre").inner_text().strip()
                == "\n".join(
                    source["source"].splitlines()[row["line"] - 1 : row["end"]]
                ).strip()
            )

    try:
        p.goto(BASE + "/login")
        button("Email & Password").click()
        p.get_by_placeholder("Email or username").fill(os.environ["DOCENGINE_TEST_ADMIN_USERNAME"])
        p.get_by_placeholder("Password", exact=True).fill(os.environ["DOCENGINE_TEST_ADMIN_PASSWORD"])
        p.locator("form button[type=submit]").click()
        expect(p).to_have_url(BASE + "/")
        catalog = p.request.get(BASE + "/api/trd-catalog").json()
        current = [f for f in catalog["files"] if not f["archived"]]
        for theme in ("dark", "light"):
            p.evaluate(
                "(t)=>localStorage.setItem('theme',t)",
                "light-green" if theme == "light" else "dark",
            )
            vars_path = workspace()
            if theme == "light":
                expect(p.locator("html")).to_have_class(re.compile("light-green"))
            else:
                assert "light-green" not in (
                    p.locator("html").get_attribute("class") or ""
                )
            old = p.get_by_label("Workspace file editor").input_value()
            existing = set(re.findall(r"^:([a-zA-Z0-9_.-]+):", old, re.M))
            dialog = picker()
            if readback:
                assert (
                    dialog.locator(".picker-catalog-caption").evaluate(
                        "(e)=>getComputedStyle(e).display"
                    )
                    == "flex"
                )
            assert (
                p.get_by_label("Catalog partner").locator("option").count()
                == len(set(f["provider"] for f in current)) + 1
            )
            # Browse either source type using a partner supporting both, but do not bypass the existing RC import rule.
            both = next(
                provider
                for provider in sorted(set(x["provider"] for x in current))
                if {x["type"] for x in current if x["provider"] == provider}
                >= {"GS", "RC"}
            )
            gs = next(f for f in current if f["provider"] == both and f["type"] == "GS")
            select(gs)
            expect(dialog.get_by_text("Browse only:", exact=False)).to_be_visible()
            expect(button("Preview variables")).to_be_disabled()
            assert all(
                not cb.is_enabled()
                for cb in dialog.locator(".import-option input[type=checkbox]").all()
            )
            expect(p.get_by_role("radio", name="GS", exact=True)).to_be_checked()
            p.screenshot(
                path=str(
                    E
                    / f'{("release" if readback else "candidate")}-browse-gs-{theme}.png'
                )
            )
            rc = next(f for f in current if f["provider"] == both and f["type"] == "RC")
            select(rc)
            expect(p.get_by_role("radio", name="RC", exact=True)).to_be_checked()
            assert not dialog.get_by_text("Browse only:", exact=False).count()
            source = next(
                f for f in current if f["provider"] == "amd" and f["type"] == "RC"
            )
            select(source)
            assert (
                dialog.locator(".picker-row-badge")
                .filter(has_text="Document only")
                .count()
                == 0
            )
            if readback:
                proof = json.loads((E / "import-proof.json").read_text())
                source = next(f for f in current if f["path"] == proof["source"])
                select(source)
                row = next(r for r in source["rows"] if r["key"] == proof["key"])
                assert ":" + row["key"] + ": " + row["value"] in old
            else:
                row = next(
                    r
                    for r in source["rows"]
                    if r["category"] == "Reusable"
                    and r["key"] not in existing
                    and not r["refs"]
                    and not r["duplicates"]
                    and not r["conflict"]
                    and r["value"].strip()
                )
            opt = option(row)
            expect(opt).to_be_visible()
            expect(opt.get_by_role("checkbox")).to_be_enabled()
            evidence(row, source, opt)
            p.screenshot(
                path=str(
                    E / f'{("release" if readback else "candidate")}-picker-{theme}.png'
                )
            )
            button("Select All").click()
            expect(opt.get_by_role("checkbox")).to_be_checked()
            button("Deselect All").click()
            expect(opt.get_by_role("checkbox")).not_to_be_checked()
            opt.get_by_role("checkbox").check()
            button("Preview variables").click()
            expect(
                p.get_by_role("heading", name="Review variable changes")
            ).to_be_visible()
            expect(
                p.get_by_text(
                    "Available" if readback else "Not available", exact=True
                ).last
            ).to_be_visible()
            expect(button("Save variables")).to_be_disabled()
            p.screenshot(
                path=str(
                    E
                    / f'{("release" if readback else "candidate")}-preview-{theme}.png'
                )
            )
            if readback or theme == "dark":
                button("Close variable picker").click()
                continue
            assert not (
                E / "import-proof.json"
            ).exists(), "Do not duplicate successful import"
            p.get_by_label(re.compile("I reviewed all")).check()
            with p.expect_response(
                lambda r: r.url.endswith("/api/pipeline/variables/save"), timeout=120000
            ) as saved:
                button("Save variables").click()
            assert saved.value.ok, (saved.value.status, saved.value.text()[:500])
            expect(p.get_by_text("Variables saved.", exact=True)).to_be_visible()
            declaration = ":" + row["key"] + ": " + row["value"]
            now = saved.value.json()["content"]
            assert declaration in now and row["key"] not in existing
            for line in old.splitlines():
                if line.startswith(":"):
                    assert line in now, line
            (E / "import-proof.json").write_text(
                json.dumps(
                    {
                        "job": job,
                        "project": project,
                        "varsPath": vars_path,
                        "source": source["path"],
                        "key": row["key"],
                        "value": row["value"],
                        "commit": catalog["commit"],
                    }
                )
            )
            button("Validate").click()
            expect(p.get_by_role("heading", name="Variable validation")).to_be_visible()
            p.screenshot(path=str(E / "candidate-validate.png"))
            button("Close validation").click()
            workspace()
            expect(p.get_by_label("Workspace file editor")).to_have_value(
                re.compile(re.escape(declaration))
            )
            p.screenshot(path=str(E / "candidate-reopen.png"))
            print(
                "V6_ACTUAL_IMPORT_SAVE_VALIDATE_REOPEN_PASS",
                source["path"],
                row["key"],
                flush=True,
            )
        button("Sign out").click()
        expect(p).to_have_url(BASE + "/login", timeout=30000)
        assert p.request.get(BASE + "/api/jobs").status == 401
        print(
            "V6_RELEASE_READBACK_PASS" if readback else "V6_CANDIDATE_PICKER_GATE_PASS",
            flush=True,
        )
    except Exception:
        p.screenshot(
            path=str(
                E / f'{("release" if readback else "candidate")}-picker-failure.png'
            )
        )
        raise
    finally:
        b.close()
