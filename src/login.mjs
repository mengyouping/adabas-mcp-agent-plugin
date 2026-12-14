import {spawn} from 'node:child_process';
import {captureCode,forgetLocalSession,oauthClient,readDiscovery,readLocalConfig,redeem,saveLocalSession} from './auth.mjs';

function openBrowser(url){
 const env={...process.env,ADABAS_OAUTH_URL:url};delete env.ADABAS_MCP_TOKEN;
 const [cmd,args]=process.platform==='win32'?
 ['powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command','Start-Process -FilePath ([Environment]::GetEnvironmentVariable("ADABAS_OAUTH_URL"))']]:
 process.platform==='darwin'?['open',[url]]:['xdg-open',[url]];
 const child=spawn(cmd,args,{env,stdio:'ignore',windowsHide:true});
 child.on('error',()=>{});child.unref();
}
async function main(){
 const verb=process.argv[2];
 if(verb==='logout'){
  await forgetLocalSession();
  console.log('Local ADABAS OAuth session removed. For server-side revocation use the ADABAS authorization page.');
  return;
 }
 if(verb!=='login') throw Error('Usage: node src/login.mjs login [--no-browser] | logout');
 const config=await readLocalConfig();
 if(config.authMode==='token'||(config.authMode===undefined&&(config.token||process.env.ADABAS_MCP_TOKEN)))throw Error('Set authMode to oauth before using browser login; existing manual credentials are not modified');
 const client=oauthClient(config),discovery=await readDiscovery(client),flow=discovery.authorize();
 const callback=await captureCode(client,flow.state,180000,discovery.issuer);
 try{
  console.log('Open the following link on this computer if the browser did not open. Do not share the link:\n'+flow.url);
  if(!process.argv.includes('--no-browser'))openBrowser(flow.url);
  const session=await redeem(client,discovery,flow,await callback.answer);
  await saveLocalSession(session);
  console.log('ADABAS login complete. Restart the connector or this MiniMax session. Access expires at '+new Date(session.expiresAt).toISOString());
 }finally{callback.close();}
}
try{await main();}catch(e){console.error(/^(ADABAS|Set |Invalid |Untrusted |Cannot read|Usage)/.test(e.message)?e.message:'ADABAS login could not finish; check TLS, network, or the registered loopback port');process.exitCode=1;}
