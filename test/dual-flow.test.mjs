import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBridge,readConfig} from '../src/bridge.mjs';
import {resolveCredential} from '../src/auth.mjs';
const cfg={url:'https://mcp.example.invalid/mcp',oauth:{clientId:'test-client'}};
const data={name:'view_example',inputSchema:{type:'object'}};
test('both credentials see and call the same authorized tool, then server-side revocation blocks it',async()=>{
 const revoked=new Set();
 const fetcher=async(_,o)=>{
  const token=o.headers.Authorization.slice(7),q=JSON.parse(o.body);
  if(revoked.has(token))return new Response(null,{status:401});
  const response=result=>Response.json({jsonrpc:'2.0',id:q.id,result});
  if(q.method==='initialize')return response({protocolVersion:'2025-11-25',serverInfo:{name:'test',version:'1'}});
  if(q.method==='tools/list')return response({tools:[data]});
  if(q.params.name!==data.name)return new Response(null,{status:403});
  return response({content:[{type:'text',text:'read-only fixture'}]});
 };
 for(const [mode,token] of [['oauth','issued-access-token'],['token','personal-agent-fixture']]){
  const creds=resolveCredential({...cfg,authMode:mode},mode==='token'?token:undefined,{resource:cfg.url,clientId:'test-client',accessToken:token,expiresAt:Date.now()+50000});
  const handle=createBridge(readConfig(cfg,creds),fetcher);
  const run=(method,params={})=>handle({jsonrpc:'2.0',id:1,method,params});
  assert.ok((await run('initialize')).result);
  assert.deepEqual((await run('tools/list')).result.tools,[data]);
  assert.match((await run('tools/call',{name:'not_authorized'})).error.message,/403/);
  assert.equal((await run('tools/call',{name:data.name})).result.content[0].text,'read-only fixture');
  revoked.add(token);
  assert.match((await run('tools/call',{name:data.name})).error.message,/401/);
 }
});
test('missing local file yields actionable initialize error instead of silently exiting',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const entry=fileURLToPath(new URL('../src/bridge.mjs',import.meta.url));
 const r=spawnSync(process.execPath,[entry],{env:{...process.env,ADABAS_MCP_CONFIG:entry+'.missing'},input:'{"jsonrpc":"2.0","id":1,"method":"initialize"}\n',encoding:'utf8',timeout:3000});
 assert.equal(r.status,0,r.stderr);
 assert.match(JSON.parse(r.stdout).error.message,/config missing/);
});
