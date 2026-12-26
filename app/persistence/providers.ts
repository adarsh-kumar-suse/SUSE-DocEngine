import {Octokit} from '@octokit/rest';
import axios, {type AxiosAdapter} from 'axios';

// Isolated processes have no external integration transport by default.
// Only the in-process synthetic integration test supplies adapters.
export const privateProviders:{
  drive?:AxiosAdapter;
  repository?:typeof fetch;
}={};
export async function exportDocument(id:string,token:string,adapter:AxiosAdapter){
  if(!/^[a-zA-Z0-9_-]+$/.test(id)||!token||!adapter)throw Error('Document connection unavailable');
  const response=await axios.get('https://www.googleapis.com/drive/v3/files/'+id+'/export?mimeType=text/html',{
    adapter,headers:{Authorization:'Bearer '+token},maxRedirects:0,timeout:15000
  });
  if(response.status!==200||typeof response.data!=='string'||!response.data)throw Error('Document unavailable');
  return response.data;
}
export async function syncDocument(token:string,input:{repo:string,branch:string,path:string,content:string,message?:string},transport?:typeof fetch){
  const octokit=new Octokit({auth:token,...(transport?{request:{fetch:transport}}:{})});
  const [owner,repo]=input.repo.split('/');
  const target={owner,repo,path:input.path};
  let sha:string|undefined;
  try{
    const {data}=await octokit.repos.getContent({...target,ref:input.branch});
    if(Array.isArray(data))throw Error('Expected file');
    sha=data.sha;
  }catch(e){
    if((e as {status?:number}).status!==404)throw e;
  }
  const result=await octokit.repos.createOrUpdateFileContents({...target,sha,branch:input.branch,
    message:input.message||'docs: update from SUSE DocEngine',content:Buffer.from(input.content).toString('base64')});
  return result.data.commit.html_url;
}
