# SUSE DocEngine

#note - try it in sles15sp7 and do install full DAPS 

## What is included
- Frontend + backend source code
- Python extraction backend (`backend/`)
- Templates, references, tests, and scripts

## What is excluded for cleanliness
- `node_modules/`
- build outputs (`dist/`, `build/`, `coverage/`)
- local runtime/cache folders (`__pycache__/`, `.pytest_cache/`, `.mypy_cache/`, `.venv/`, `venv/`)
- local env/secrets files (`.env`)
- `*.log`, `*.tmp`

## Prerequisites
- Node.js 20+
- npm 10+
- Python 3.10+

## Setup
```bash
npm install
python -m pip install -r backend/requirements.txt
```

## Environment setup
1. Copy `.env.example` to `.env`
2. Fill in real values

## Run locally
```bash
npm run dev
```

App default URL: `http://localhost:3000`

## Useful commands
```bash
npm run lint
npm run build
npm run test:reference-profiles
python -m pytest
npm run check:final-parity
```

## Project structure
- `src/` React UI
- `server.ts` Express API/server
- `backend/` Python extraction utilities
- `common/` shared templates/adoc content
- `references/` partner reference assets
- `tests/` and `e2e/` test suites


Error Fix
```
DAPS render failed: missing Asciidoctor DocBook converter for docbook5 output. Phase: docbook_parse Check: docinfo xml, main adoc, vars adoc, npm install, @asciidoctor/docbook-converter > Error: missing converter for backend 'docbook5'. Processing aborted. > You might want to run the following command to support this backend: > npm install @asciidoctor/docbook-converter make: *** [/usr/share/daps/make/adoc2xml.mk:126: /home/ec2-user/SUSE-DocEngine/references/wso2/build/.adoc/rc_suse-rancher_wso2.xml] Error 1 ERROR: Converting the AsciiDoc sources to XML caused a fatal error. Check the asciidoctor message above for details.
```

## DAPS rendering note
For UI-based DAPS rendering, DAPS must use the repo wrapper at `scripts/asciidoctor`. That wrapper loads `@asciidoctor/docbook-converter`, which is required for DAPS `docbook5` output.

If the UI shows `missing converter for backend 'docbook5'`, verify the wrapper is executable:
```bash
chmod +x scripts/asciidoctor
```

If rendering then fails with `EACCES` while writing under `references/<project>/build`, fix ownership of that generated build folder:
```bash
sudo chown -R "$USER:$USER" references/<project>/build


