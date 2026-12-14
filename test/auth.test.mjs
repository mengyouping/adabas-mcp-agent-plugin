import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {oauthClient,parseLocalJson,resolveCredential,redeem,readDiscovery,forgetLocalSession,captureCode} from '../src/auth.mjs';
const cfg={url:'https://mcp.example.invalid/mcp',oauth:{clientId:'minimax-test',redirectUri:'http://127.0.0.1:42162/callback'}};
const access='fake-access-token';
const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json'}});
test('local config accepts Windows BOM; manual token and valid saved OAuth resolve independently',()=>{
 assert.deepEqual(parseLocalJson('\ufeff{"key":1}'),{key:1});
 assert.equal(resolveCredential({...cfg,authMode:'token',token:'fixture'}), 'fixture');
 assert.equal(resolveCredential({...cfg,authMode:'token',token:'fixture'},'override'), 'override');
 assert.equal(resolveCredential({...cfg,authMode:'oauth'},'ignored',{accessToken:access,resource:cfg.url,clientId:cfg.oauth.clientId,expiresAt:5000},1000),access);
 assert.throws(()=>resolveCredential(cfg,undefined,{accessToken:access,resource:'https://other.example.invalid/mcp',clientId:cfg.oauth.clientId,expiresAt:5000},1000),/login/i);
 assert.throws(()=>resolveCredential(cfg,undefined,{accessToken:access,resource:cfg.url,clientId:cfg.oauth.clientId,expiresAt:1000},1000),/login/i);
});
test('OAuth uses verified discovery, PKCE S256, exact callback and resource; never sends a client secret',async()=>{
 const c=oauthClient(cfg);
 const calls=[];
 const fetcher=async(url,o)=>{
   calls.push([url,o]);
   if(url===cfg.url)return new Response(null,{status:401,headers:{'WWW-Authenticate':'Bearer resource_metadata="https://mcp.example.invalid/.well-known/oauth-protected-resource/mcp"'}});
   if(url.includes('oauth-protected-resource'))return json({resource:cfg.url,authorization_servers:['https://mcp.example.invalid']});
   if(url.includes('oauth-authorization-server'))return json({issuer:'https://mcp.example.invalid',authorization_endpoint:'https://mcp.example.invalid/oauth/authorize',token_endpoint:'https://mcp.example.invalid/oauth/token',code_challenge_methods_supported:['S256']});
   return json({access_token:access,token_type:'Bearer',expires_in:3600});
 };
 const d=await readDiscovery(c,fetcher);
 const flow=d.authorize();
 const u=new URL(flow.url);
 assert.equal(u.searchParams.get('redirect_uri'),cfg.oauth.redirectUri);
 assert.equal(u.searchParams.get('resource'),cfg.url);
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.get('code_challenge'),createHash('sha256').update(flow.verifier).digest('base64url'));
 assert.notEqual(u.searchParams.get('state'),flow.verifier);
 const result=await redeem(c,d,flow,'test-code',fetcher);
 assert.equal(result.accessToken,access);
 const o=calls.at(-1)[1];assert.equal(o.redirect,'error');assert.equal(o.body.get('resource'),cfg.url);assert.equal(o.body.get('code_verifier'),flow.verifier);assert.equal(o.body.get('client_secret'),null);
});
test('rejects wrong OAuth metadata origin, invalid network URLs and unregistered callback shapes',async()=>{
 assert.throws(()=>oauthClient({...cfg,oauth:{...cfg.oauth,redirectUri:'http://0.0.0.0:1234/callback'}}));
 assert.throws(()=>oauthClient({...cfg,url:'http://mcp.example.invalid/mcp'}));
 const headers={'WWW-Authenticate':'Bearer resource_metadata="https://other.example.invalid/meta"'};
 await assert.rejects(readDiscovery(oauthClient(cfg),async()=>new Response(null,{status:401,headers})),/origin/i);
});
test('loopback ignores wrong state, completes correct state once',async()=>{
 const net=await import('node:net');
 const probe=net.createServer();
 await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const url='http://127.0.0.1:'+port+'/callback';
 const pending=await captureCode({redirectUri:url},'correct-state',3000);
 assert.equal((await fetch(url+'?code=test&state=wrong')).status,400);
 assert.equal((await fetch(url+'?code=test&state=correct-state')).status,200);
 assert.equal(await pending.answer,'test');
});
test('logout removes only connector-owned session file',async()=>{
 const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');
 const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const p=await mkdtemp(join(tmpdir(),'adabas-auth-'));
 const file=join(p,'session.json'),manual=join(p,'minimax.json');
 try {await writeFile(file,'{}');await writeFile(manual,'keep');await forgetLocalSession(file);await assert.rejects(readFile(file),{code:'ENOENT'});assert.equal(await readFile(manual,'utf8'),'keep');}
 finally{await rm(p,{recursive:true,force:true});}
});
