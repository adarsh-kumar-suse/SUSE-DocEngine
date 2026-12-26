# Fresh-install smoke tests

Use **only a fresh, isolated disposable Compose project** with a unique COMPOSE_PROJECT_NAME, ports and credentials. Never point the synthetic tests at a valuable live instance. No existing pipelines or local fixture documents are required. The first script checks that there are zero jobs before creating a synthetic project.

Install testing dependencies into a Python virtual environment and install Chromium (outside the runtime images):

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r qa/requirements.txt
python -m playwright install chromium
export DOCENGINE_TEST_URL=http://127.0.0.1:3110 # set to test APP_PORT
export DOCENGINE_TEST_ADMIN_USERNAME=your_configured_lab_username
# Set DOCENGINE_TEST_ADMIN_PASSWORD privately from .env.local; never paste a real password in a shared terminal.
python qa/fresh-e2e.py
python qa/fresh-picker-e2e.py
```

The synthetic tests use the explicitly configured fresh lab admin login and write only synthetic artifacts. Output screenshots/metadata are under ignored logs/fresh-e2e (override DOCENGINE_TEST_OUTPUT if desired). To verify the saved imported variable after a project restart, run:

```bash
docker compose --env-file .env.local down
docker compose --env-file .env.local up -d --wait
V6_READBACK=1 python qa/fresh-picker-e2e.py
```

To compare PostgreSQL references with exact versioned object bytes and checksums, load your local environment variables, then query only your isolated test instance:

```bash
docker compose --env-file .env.local exec -T postgres psql -U "$DOCENGINE_TEST_ADMIN_USERNAME" -d docengine -Atc 'SELECT json_agg(o) FROM docengine.object_refs o' | docker compose --env-file .env.local exec -T suse-doc-engine python3 -c "$(cat qa/check-portable-objects.py)"
```

Use the configured LAB_ADMIN_USERNAME/POSTGRES_DB values you chose (or legacy POSTGRES_USER on previously initialized installations) if they differ from the example. No credentials are printed by the object-check helper. The scripts verify actual HTML/PDF output, catalog selection/import, saved data and storage mappings. These tests do not require Google auth or mutate external GitHub repositories.
