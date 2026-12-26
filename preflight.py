#!/usr/bin/env python3
import re,socket,sys
from pathlib import Path
f=Path(sys.argv[1] if len(sys.argv)>1 else '.env')
if not f.is_file():sys.exit('Copy .env.example to .env first.')
config={}
for line in f.read_text().splitlines():
 line=line.strip()
 if not line or line.startswith('#'):continue
 k,sep,v=line.partition('=')
 if not sep:sys.exit('Invalid config line')
 config[k]=v
keys=['APP_PORT','POSTGRES_PORT','MINIO_API_PORT','MINIO_CONSOLE_PORT']
if 'management' in config.get('COMPOSE_PROFILES','').split(','):keys.append('PGADMIN_PORT')
if config.get('APP_HOST')!='127.0.0.1':sys.exit('APP_HOST must be 127.0.0.1 for local prototype')
ports=[]
for k in keys:
 try:port=int(config[k]);assert 1024<=port<=65535
 except Exception:sys.exit(k+' must be an integer from 1024 to 65535')
 if port in ports:sys.exit('Duplicate host port: '+str(port))
 ports.append(port)
 try:
  with socket.socket() as sock:sock.bind(('127.0.0.1',port))
 except OSError:sys.exit(k+' port '+str(port)+' is already busy; change it in .env')
for k in ['POSTGRES_DB','POSTGRES_USER','DOCENGINE_DB_USER']:
 if not re.fullmatch('[a-zA-Z_][a-zA-Z0-9_]{0,62}',config.get(k,'')):sys.exit(k+' must be a simple SQL identifier')
if not re.fullmatch('[A-Za-z0-9._~-]{8,128}',config.get('DOCENGINE_DB_PASSWORD','')):sys.exit('DB app password needs URL-safe characters, at least 8')
if config.get('POSTGRES_USER')==config.get('DOCENGINE_DB_USER'):sys.exit('Use separate app database role')
if config.get('MINIO_ROOT_USER')==config.get('S3_ACCESS_KEY'):sys.exit('Use separate MinIO app identity')
if len(config.get('DAPS_RENDER_TOKEN',''))<32:sys.exit('DAPS token requires 32 characters')
print('Config and free host ports PASS: '+', '.join(k+'='+config[k] for k in keys))
