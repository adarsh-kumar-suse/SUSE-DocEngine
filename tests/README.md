# Fresh-install smoke tests

Use **only a fresh, isolated disposable Compose project** with a unique COMPOSE_PROJECT_NAME, ports and credentials. Never point the synthetic tests at a valuable live instance. No existing pipelines or local fixture documents are required. The first script checks that there are zero jobs before creating a synthetic project.

Install testing dependencies into a Python virtual environment and install Chromium (outside the runtime images):

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r tests/requirements.txt
python -m playwright install chromium
export DOCENGINE_TEST_URL=http://127.0.0.1:3110 # set to test APP_PORT
python tests/fresh-e2e.py
python tests/fresh-picker-e2e.py
```

The synthetic tests use the prototype's fresh admin login and write only synthetic artifacts. Output screenshots/metadata are under ignored logs/fresh-e2e (override DOCENGINE_TEST_OUTPUT if desired). To verify the saved imported variable after a project restart, run:

```bash
docker compose down
docker compose up -d --wait
V6_READBACK=1 python tests/fresh-picker-e2e.py
```

To compare PostgreSQL references with exact versioned object bytes and checksums, load your local environment variables, then query only your isolated test instance:

```bash
docker compose exec -T postgres psql -U docengine_admin -d docengine -Atc 'SELECT json_agg(o) FROM docengine.object_refs o' | docker compose exec -T suse-doc-engine python3 -c "$(cat tests/check-portable-objects.py)"
```

Use the POSTGRES_USER/POSTGRES_DB values you chose if they differ from the example. No credentials are printed by the object-check helper. The scripts verify actual HTML/PDF output, catalog selection/import, saved data and storage mappings. These tests do not require Google auth or mutate external GitHub repositories.
