#!/bin/sh
set -eu
python3 - <<'PYJSON'
import os,json
with open('/tmp/docengine-servers.json','w') as f:
 json.dump({'Servers':{'1':{'Name':'DocEngine PostgreSQL','Group':'Servers','Host':'postgres','Port':5432,'MaintenanceDB':os.environ['DOCENGINE_PGADMIN_DB'],'Username':os.environ['DOCENGINE_PGADMIN_USER'],'SSLMode':'prefer'}}},f)
PYJSON
exec /entrypoint.sh
