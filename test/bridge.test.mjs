import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBridge, readConfig} from '../src/bridge.mjs';
const cfg={url:'https://mcp.example.invalid/mcp',token:'test-fixture',allowedTools:['read_example']};
const req=(method,params={},id=1)=>({jsonrpc:'2.0',method,params,id});
const reply=(id,result,headers={})=>new Response(JSON.stringify({jsonrpc:'2.0',id,result}),{headers:{'content-type':'application/json',...headers}});
test('auth header, negotiation, session, filtered listing, allowed call; blocks direct unlisted calls',async()=>{
 const seen=[];
 const bridge=createBridge(readConfig(cfg),async (url,opts)=>{
  const q=JSON.parse(opts.body);seen.push([q,opts]);assert.equal(url,cfg.url);
  if(q.method==='initialize')return reply(q.id,{protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:true},resources:{}}},{'Mcp-Session-Id':'fixture'});
  if(q.method==='notifications/initialized')return new Response(null,{status:202});
  if(q.method==='tools/list')return reply(q.id,{tools:[{name:'read_example'},{name:'write_example'}]});
  return reply(q.id,{content:[{type:'text',text:'ok'}]});
 });
 assert.deepEqual((await bridge(req('initialize',{protocolVersion:'2025-06-18',capabilities:{sampling:{}}}))).result.capabilities,{tools:{}});
 assert.deepEqual(seen[0][0].params.capabilities,{});
 assert.equal(seen[0][1].headers.Authorization,'Bearer test-fixture');
 assert.equal(seen[0][1].redirect,'error');
 assert.equal(await bridge({jsonrpc:'2.0',method:'notifications/initialized'}),undefined);
 assert.equal(seen[1][1].headers['Mcp-Session-Id'],'fixture');
 assert.equal(seen[1][1].headers['MCP-Protocol-Version'],'2025-06-18');
 assert.deepEqual((await bridge(req('tools/list'))).result.tools.map(x=>x.name),['read_example']);
 assert.equal((await bridge(req('tools/call',{name:'write_example'}))).error.code,-32602);
 assert.equal(seen.length,3);
 assert.equal((await bridge(req('tools/call',{name:'read_example',arguments:{}}))).result.content[0].text,'ok');
});
test('SSE returns the matching response, not a notification; credentials do not enter error output',async()=>{
 let i=0;const bridge=createBridge(readConfig(cfg),async()=>{
  if(i++)return new Response('test-fixture',{status:401});
  return new Response('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{}}}\n\n',{headers:{'content-type':'text/event-stream'}});
 });
 assert.ok((await bridge(req('initialize'))).result);
 const r=await bridge(req('tools/list'));assert.match(r.error.message,/401/);assert.doesNotMatch(JSON.stringify(r),/test-fixture/);
});
test('configuration fails closed for unsafe endpoint, blank allowlist or malformed token',()=>{
 for(const o of [{url:'http://mcp.example.invalid/mcp'},{url:'https://mcp.example.invalid/mcp?token=x'},{url:'https://user@mcp.example.invalid/mcp'},{allowedTools:[]},{token:'line\nsecret'}])assert.throws(()=>readConfig({...cfg,...o}));
});

test('standard plugin launches actual stdio entry; stdout is exclusively JSON-RPC',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path');
 const {tmpdir}=await import('node:os');
 const packageRoot=new URL('../',import.meta.url);
 const {fileURLToPath}=await import('node:url');
 const server=JSON.parse(readFileSync(new URL('mcp.json',packageRoot))).mcpServers.adabas;
 const tmp=mkdtempSync(join(tmpdir(),'adabas-stdio-'));
 try {
   const path=join(tmp,'minimax.json');writeFileSync(path,JSON.stringify(cfg));
   const r=spawnSync(server.command,server.args.map(x=>x.replace('${PLUGIN_ROOT}',fileURLToPath(packageRoot).replace(/[\\/]$/,''))),{
    env:{...process.env,ADABAS_MCP_CONFIG:path,ADABAS_MCP_TOKEN:''},input:'{"jsonrpc":"2.0","id":17,"method":"ping"}\n',encoding:'utf8',timeout:4000});
   assert.equal(r.status,0,r.stderr||String(r.error));assert.equal(r.stderr,'');assert.deepEqual(JSON.parse(r.stdout),{jsonrpc:'2.0',id:17,result:{}});
 }finally{rmSync(tmp,{force:true,recursive:true});}
});
