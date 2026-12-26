#!/usr/bin/env python3
import sys,os,json,urllib.parse
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
r=json.load(sys.stdin); path=urllib.parse.urlsplit(r['path']); bucket,key=path.path.lstrip('/').split('/',1); assert bucket==os.environ['S3_BUCKET']; key=urllib.parse.unquote(key); assert all(p not in ('','.','..') for p in key.split('/')); query=urllib.parse.parse_qs(path.query)
s=boto3.client('s3',endpoint_url=os.environ['S3_ENDPOINT'],region_name='us-east-1',aws_access_key_id=os.environ['S3_ACCESS_KEY'],aws_secret_access_key=os.environ['S3_SECRET_KEY'],config=Config(signature_version='s3v4',s3={'addressing_style':'path'},connect_timeout=5,read_timeout=20,retries={'max_attempts':1}))
try:
 if r['method']=='PUT':
  assert not path.query; h=r['headers']; assert h['if-none-match']=='*'
  with open(r['file'],'rb') as f:res=s.put_object(Bucket=bucket,Key=key,Body=f,ContentType=h['content-type'],IfNoneMatch='*')
  body=b''
 elif r['method']=='GET':
  assert not query or set(query)=={'versionId'}; args={'Bucket':bucket,'Key':key};
  if query:args['VersionId']=query['versionId'][0]
  res=s.get_object(**args); body=res['Body'].read(128*1024*1024+1);assert len(body)<=128*1024*1024
 else:raise ValueError('Invalid method')
 meta=res['ResponseMetadata']; hdr=meta['HTTPHeaders']; out='HTTP/1.1 {} OK\r\n'.format(meta['HTTPStatusCode'])+''.join('{}: {}\r\n'.format(k,v) for k,v in hdr.items())+'\r\n';sys.stdout.buffer.write(out.encode()+body)
except ClientError as e:
 code=e.response['Error']['Code']; status=e.response['ResponseMetadata']['HTTPStatusCode']; sys.stdout.buffer.write(('HTTP/1.1 {} Error\r\n\r\n{}'.format(status,code)).encode())
