import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {httpsUrl,isBearer,readLocalConfig,readLocalSession,resolveCredential} from './auth.mjs';

const maxBytes=16*1024*1024;
const fail=(code,message)=>Object.assign(new Error(message),{publicCode:code});
export function readConfig(config,envToken) {
  const url=httpsUrl(config.url);
  const token=envToken||config.token;
  if(!isBearer(token)) throw new Error('Missing or invalid ADABAS credential');
  const list=config.allowedTools;
  if(list!==undefined&&(!Array.isArray(list)||!list.length||list.length>256||list.some(x=>typeof x!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(x)))) throw new Error('Set an exact ADABAS tool allowlist, or omit it');
  return {url:url.href,token,allowed:list===undefined?null:new Set(list)};
}
async function resultFrom(response,id) {
  if(!response.body)throw fail(-32003,'ADABAS returned no MCP response');
  const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
  if(!['application/json','text/event-stream'].includes(type)) {void response.body.cancel().catch(()=>{});throw fail(-32003,'ADABAS returned a non-MCP response');}
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let rest='',bytes=0;
  const parse=value=>{try{return JSON.parse(value);}catch{return null;}};
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(value){bytes+=value.byteLength;if(bytes>maxBytes)throw fail(-32003,'ADABAS response too large');rest+=decoder.decode(value,{stream:true});}
      if(done) rest+=decoder.decode();
      if(type==='text/event-stream'){
        let separator;
        while((separator=/\r?\n\r?\n/.exec(rest))){
          const part=rest.slice(0,separator.index);rest=rest.slice(separator.index+separator[0].length);
          const data=part.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).replace(/^ /,'')).join('\n');
          const message=parse(data);
          if(message?.jsonrpc==='2.0'&&message.id===id)return message;
        }
      }else if(done){
        const message=parse(rest);
        if(message?.jsonrpc==='2.0'&&message.id===id)return message;
      }
      if(done)break;
    }
  }finally{void reader.cancel().catch(()=>{});}
  throw fail(-32003,'No matching ADABAS MCP response');
}
export function createBridge(config, fetcher=fetch) {
  let session='',protocol='',ready=false;
  const permitted=new Set(['initialize','notifications/initialized','tools/list','tools/call']);
  return async function handle(input) {
    const q=input??{};
    const hasId=Object.hasOwn(q,'id')&&(typeof q.id==='string'||Number.isSafeInteger(q.id));
    const id=hasId?q.id:null;
    const error=(code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
    if(q.jsonrpc!=='2.0'||typeof q.method!=='string')return error(-32600,'Invalid MCP message');
    if(q.method==='ping'&&hasId)return {jsonrpc:'2.0',id,result:{}};
    if(!permitted.has(q.method))return hasId?error(-32601,'Method not supported by this tool bridge'):undefined;
    if(q.method==='notifications/initialized'?hasId:!hasId)return hasId?error(-32600,'Invalid MCP notification'):undefined;
    if(q.method==='initialize'&&ready)return error(-32600,'ADABAS session already initialized');
    if(q.method!=='initialize'&&!ready)return hasId?error(-32002,'ADABAS session is not initialized'):undefined;
    if(q.method==='tools/call'&&config.allowed&&!config.allowed.has(q.params?.name))return error(-32602,'Tool is not in the local ADABAS allowlist');
    try{
      const headers={Authorization:'Bearer '+config.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
      if(protocol)headers['MCP-Protocol-Version']=protocol;
      if(session)headers['Mcp-Session-Id']=session;
      const params=q.method==='initialize'?{...q.params,capabilities:{}}:q.params;
      const payload={jsonrpc:'2.0',method:q.method,...(hasId?{id}:{}),...(params===undefined?{}:{params})};
      const response=await fetcher(config.url,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(30_000)});
      if(!response.ok){void response.body?.cancel().catch(()=>{});throw fail(-32001,response.status===401?'ADABAS MCP HTTP 401: login or Token is invalid, expired or revoked':response.status===403?'ADABAS MCP HTTP 403: no current authorization for this operation':'ADABAS MCP HTTP '+response.status+'; no automatic retry');}
      if(!hasId){void response.body?.cancel().catch(()=>{});return undefined;}
      const reply=await resultFrom(response,id);
      if(reply.error)throw fail(-32004,'ADABAS rejected the MCP request; check server permissions and input');
      const result=reply.result;
      if(!result||typeof result!=='object')throw fail(-32003,'Invalid ADABAS MCP result');
      if(q.method==='initialize'){
        protocol=result.protocolVersion;
        if(typeof protocol!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(protocol))throw fail(-32003,'Invalid ADABAS MCP protocol version');
        session=response.headers.get('Mcp-Session-Id')??'';
        ready=true;
        return {jsonrpc:'2.0',id,result:{protocolVersion:protocol,serverInfo:result.serverInfo??{name:'adabas-mcp',version:'1.0.0'},capabilities:{tools:{}}}};
      }
      if(q.method==='tools/list'){
        if(!Array.isArray(result.tools))throw fail(-32003,'Invalid ADABAS tool catalog');
        const filtered=config.allowed?result.tools.filter(x=>config.allowed.has(x?.name)):result.tools;
        return {jsonrpc:'2.0',id,result:{tools:filtered,...(typeof result.nextCursor==='string'?{nextCursor:result.nextCursor}:{})}};
      }
      return {jsonrpc:'2.0',id,result};
    }catch(e){
      return hasId?error(e.publicCode??-32000,e.publicCode?e.message:'ADABAS MCP connection failed; check network and credentials'):undefined;
    }
  };
}
async function main() {
  try {
    let handle;
    try {
      const config=await readLocalConfig();
      const token=resolveCredential(config,process.env.ADABAS_MCP_TOKEN,await readLocalSession());
      handle=createBridge(readConfig(config,token));
    } catch(e) {
      const known=/^(ADABAS |Cannot read valid local ADABAS|Set a valid ADABAS|Set an ADABAS|Set an exact ADABAS|authMode must)/.test(e.message);
      const message=known?e.message:'ADABAS configuration is invalid; see README';
      handle=async q=>Object.hasOwn(q??{},'id')?{jsonrpc:'2.0',id:q.id,error:{code:-32001,message}}:undefined;
      process.stderr.write(message+'\n');
    }
    const lines=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
    for await(const line of lines){
      if(!line.trim())continue;
      let message;
      try{if(Buffer.byteLength(line)>maxBytes)throw 0;message=JSON.parse(line);}
      catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid or oversized MCP input'}})+'\n');continue;}
      const response=await handle(message);
      if(response)process.stdout.write(JSON.stringify(response)+'\n');
    }
  }catch{process.stderr.write('ADABAS MCP: configure your local HTTPS endpoint, credential and exact tool allowlist (see README).\n');process.exitCode=1;}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])await main();
