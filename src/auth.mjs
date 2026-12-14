import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,writeFile,rename,unlink,mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {homedir} from 'node:os';

export const parseLocalJson=text=>JSON.parse(text.replace(/^\uFEFF/,''));
const bearer=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
export const isBearer=value=>typeof value==='string'&&bearer.test(value);
export function httpsUrl(raw){
 let u;
 try{u=new URL(raw);}catch{throw Error('Set a valid ADABAS HTTPS URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Set an ADABAS HTTPS URL without embedded credentials, query or fragment');
 return u;
}
export function oauthClient(config){
 const resource=httpsUrl(config.url);
 const settings=config.oauth??{};
 if(typeof settings.clientId!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(settings.clientId))throw Error('Set the ADABAS pre-registered public OAuth client ID');
 let cb;
 try{cb=new URL(settings.redirectUri);}catch{throw Error('Set the registered OAuth redirect URI');}
 if(cb.protocol!=='http:'||cb.hostname!=='127.0.0.1'||Number(cb.port)<1024||cb.username||cb.password||cb.search||cb.hash||cb.pathname!=='/callback')throw Error('Registered redirect URI must be http://127.0.0.1:<port>/callback');
 if(typeof settings.scope!=='undefined'&&(typeof settings.scope!=='string'||!/^[A-Za-z0-9_.: -]{1,128}$/.test(settings.scope)))throw Error('Invalid ADABAS OAuth scope');
 const issuer=settings.issuer?httpsUrl(settings.issuer):null;
 return {resource:resource.href,origin:resource.origin,issuer:issuer?.href,clientId:settings.clientId,redirectUri:cb.href,scope:settings.scope??'mcp'};
}
export function resolveCredential(config, envToken, saved, now=Date.now()){
 const resource=httpsUrl(config.url).href;
 if(config.authMode!==undefined&&!['token','oauth'].includes(config.authMode))throw Error('authMode must be token or oauth');
 const candidate=envToken||config.token;
 if(config.authMode==='token'||(config.authMode===undefined&&candidate)){
  if(!isBearer(candidate)) throw Error('Set a valid ADABAS MCP Token');
  return candidate;
 }
 if(saved?.resource===resource&&saved.clientId===config.oauth?.clientId&&saved.expiresAt>now&&isBearer(saved.accessToken))return saved.accessToken;
 throw Error('ADABAS login required: run the local login command or configure Token mode');
}
const options={redirect:'error',cache:'no-store'};
async function getJson(url,fetcher,init={}){
 const response=await fetcher(url,{...options,...init,signal:AbortSignal.timeout(10000),headers:{Accept:'application/json',...init.headers}});
 if(!response.ok||!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')||!response.body){
  void response.body?.cancel().catch(()=>{});throw Error('ADABAS OAuth endpoint returned an error (HTTP '+response.status+')');
 }
 const reader=response.body.getReader();const decoder=new TextDecoder();let size=0,text='';
 try{
  for(;;){const step=await reader.read();if(step.done)break;size+=step.value.byteLength;if(size>65536)throw Error('ADABAS OAuth response too large');text+=decoder.decode(step.value,{stream:true});}
  try{return JSON.parse(text+decoder.decode());}catch{throw Error('Invalid ADABAS OAuth JSON');}
 }finally{void reader.cancel().catch(()=>{});}
}
function matchingOrigin(raw,origin){
 const u=httpsUrl(raw);
 if(u.origin!==origin)throw Error('Untrusted ADABAS OAuth origin; verify issuer with the administrator');
 return u;
}
export async function readDiscovery(client,fetcher=fetch){
 const ping=await fetcher(client.resource,{...options,method:'POST',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'adabas-mcp-connector',version:'0.2.0'}}})});
 const auth=ping.headers.get('www-authenticate')??'';
 void ping.body?.cancel().catch(()=>{});
 if(ping.status!==401)throw Error('ADABAS MCP did not advertise an authentication challenge (HTTP '+ping.status+')');
 const location=auth.match(/\bresource_metadata\s*=\s*"([^"]+)"/i)?.[1]??(client.origin+'/.well-known/oauth-protected-resource'+new URL(client.resource).pathname.replace(/\/$/,''));
 const resource=await getJson(matchingOrigin(location,client.origin).href,fetcher);
 if(resource.resource!==client.resource||!Array.isArray(resource.authorization_servers))throw Error('ADABAS resource metadata does not match the configured MCP endpoint');
 const expected=client.issuer??client.origin+'/';
 const chosen=resource.authorization_servers.find(v=>typeof v==='string'&&(()=>{try{return httpsUrl(v).href===expected;}catch{return false;}})());
 if(!chosen)throw Error('ADABAS authorization server is not the pinned issuer; verify oauth.issuer');
 const issuer=httpsUrl(chosen);
 const meta=await getJson(issuer.origin+'/.well-known/oauth-authorization-server'+issuer.pathname.replace(/\/$/,''),fetcher);
 if(httpsUrl(meta.issuer).href!==expected||(!Array.isArray(meta.code_challenge_methods_supported)||!meta.code_challenge_methods_supported.includes('S256')))throw Error('ADABAS issuer or S256 support not verified');
 const authorize=matchingOrigin(meta.authorization_endpoint,issuer.origin), token=matchingOrigin(meta.token_endpoint,issuer.origin);
 return {issuer:meta.issuer,tokenUrl:token.href,authorize(){
  const verifier=randomBytes(32).toString('base64url'),state=randomBytes(32).toString('base64url'),u=new URL(authorize);
  for(const [k,v] of Object.entries({response_type:'code',client_id:client.clientId,redirect_uri:client.redirectUri,resource:client.resource,scope:client.scope,state,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}))u.searchParams.set(k,v);
  return {url:u.href,state,verifier,issuer:meta.issuer};
 }};
}
export async function redeem(client,discovery,flow,code,fetcher=fetch){
 if(typeof code!=='string'||!code||code.length>4096)throw Error('Invalid ADABAS authorization code');
 const body=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:client.redirectUri,client_id:client.clientId,code_verifier:flow.verifier,resource:client.resource});
 const r=await getJson(discovery.tokenUrl,fetcher,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
 if(r.token_type?.toLowerCase?.()!=='bearer'||!isBearer(r.access_token)||!Number.isSafeInteger(r.expires_in)||r.expires_in<1||r.expires_in>86400)throw Error('ADABAS response did not contain a valid expiring MCP token');
 return {resource:client.resource,clientId:client.clientId,accessToken:r.access_token,expiresAt:Date.now()+r.expires_in*1000};
}
export async function captureCode(client,state,ms=180000,issuer){
 const cb=new URL(client.redirectUri), expected=Buffer.from(state);
 let settle,fail,done=false,timer;
 const answer=new Promise((res,rej)=>{settle=res;fail=rej;});void answer.catch(()=>{});
 const server=createServer((req,res)=>{
  let u;try{u=new URL(req.url??'/',cb.origin);}catch{}
  const send=(status,txt)=>{res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Connection':'close'});res.end(txt);};
  if(!u||done||req.method!=='GET'||req.headers.host!==cb.host||u.origin!==cb.origin||u.pathname!==cb.pathname){send(404,'Not found');return;}
  const arrived=Buffer.from(u.searchParams.get('state')??'');
  if(u.searchParams.getAll('state').length!==1||arrived.length!==expected.length||!timingSafeEqual(arrived,expected)||(u.searchParams.has('iss')&&u.searchParams.get('iss')!==issuer)){send(400,'Authorization callback was not accepted.');return;}
  const code=u.searchParams.get('code');
  if(u.searchParams.has('error')){send(400,'Authorization was not granted.');finish();fail(Error('ADABAS authorization was not granted'));return;}
  if(!code||code.length>4096||u.searchParams.getAll('code').length!==1){send(400,'No valid authorization code received.');return;}
  send(200,'ADABAS returned the authorization code. Check the terminal for the result.');finish();settle(code);
 });
 const finish=()=>{done=true;clearTimeout(timer);server.close();};
 await new Promise((ok,no)=>{server.once('error',no);server.listen(Number(cb.port),'127.0.0.1',()=>{server.removeListener('error',no);ok();});});
 timer=setTimeout(()=>{finish();fail(Error('ADABAS browser login timed out'));},ms);
 return {answer,close:()=>{if(!done){finish();fail(Error('ADABAS browser login cancelled'));}}};
}
export const localConfigPath=()=>process.env.ADABAS_MCP_CONFIG??join(homedir(),'.adabas-mcp','minimax.json');
export const localSessionPath=()=>join(homedir(),'.adabas-mcp','minimax-oauth-session.json');
export async function readLocalConfig(path=localConfigPath()){
 try{return parseLocalJson(await readFile(path,'utf8'));}catch(e){if(e.code==='ENOENT')throw Error('ADABAS config missing: create your local minimax.json (see README)');throw Error('Cannot read valid local ADABAS configuration JSON');}
}
export async function readLocalSession(path=localSessionPath()){
 try{return parseLocalJson(await readFile(path,'utf8'));}catch{return undefined;}
}
export async function saveLocalSession(data,path=localSessionPath()){
 await mkdir(dirname(path),{recursive:true,mode:0o700});
 const temp=path+'.'+randomBytes(8).toString('hex');
 try{await writeFile(temp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});await rename(temp,path);}
 finally{await unlink(temp).catch(()=>{});}
}
export async function forgetLocalSession(path=localSessionPath()){
 try{await unlink(path);}catch(e){if(e.code!=='ENOENT')throw e;}
}
