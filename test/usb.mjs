import os from "node:os"; import path from "node:path"; import {fileURLToPath,pathToFileURL} from "node:url";
import fs from "node:fs"; import net from "node:net"; import {spawn} from "node:child_process"; import {Readable, Writable} from "node:stream"; import {crc32} from "node:zlib"; import {randomBytes} from "node:crypto";
// The USB tunnel against the real helper and Companion, with a TCP stand-in for the cable.
// npm run test:usb, after "make -C plugin host" and "npm run build". FONT: any .ttf file.
const D=fileURLToPath(new URL("../",import.meta.url)); process.chdir(fs.mkdtempSync(path.join(os.tmpdir(),"nx2usb-")));
// cable.ts imports electron, so the stand-in cable is loaded without it
const src=fs.readFileSync(D+"dist/desktop/cable.js","utf8").replace(/import .* from "electron";/,"const BrowserWindow=null,ipcMain=null,session=null;"); fs.writeFileSync("cable-x.mjs",src);
const {tcpCable}=await import(pathToFileURL(process.cwd()+"/cable-x.mjs").href); const {UsbTunnel,frame}=await import(D+"dist/transport/usb.js"); const {Session}=await import(D+"dist/core/session.js");
let bad=0; const ok=(n,c,x="")=>{console.log(c?"ok  ":"FAIL",n,x);if(!c)bad++}, sleep=ms=>new Promise(r=>setTimeout(r,ms)), until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(50)}return false};
const R=process.cwd()+"/card", UP=28711, HP=28712; fs.rmSync(R,{recursive:true,force:true}); fs.mkdirSync(R+"/switch/nx2upload/data",{recursive:true}); fs.mkdirSync(R+"/kaihen/plugins/nx2upload",{recursive:true}); fs.writeFileSync(R+"/kaihen/plugins/nx2upload/nx2upload.nso","x");
const TOKEN=randomBytes(32).toString("hex"); fs.writeFileSync(R+"/switch/nx2upload/data/token",TOKEN+"\n"); fs.mkdirSync("out",{recursive:true});
const FONT=process.env.FONT; const start=(script)=>{const p=spawn(D+"plugin/build/nx2app-host",[R,FONT,"out",script],{env:{...process.env,PORT:String(HP),USB_PORT:String(UP)},stdio:["ignore","pipe","pipe"]});p.err="";p.stderr.on("data",d=>p.err+=d);p.stdout.on("data",()=>{});p.on("exit",(c,s)=>{p.code=c??s});process.on("exit",()=>p.kill("SIGKILL"));return p};
let app=start(".".repeat(900)+"");
const {androidCable}=await import(D+"dist/android/cable.js"); const phone=process.argv.includes("--phone"), SOCK=process.cwd()+"/u.sock";
const cable=phone?androidCable(SOCK):tcpCable(UP);
if(phone) setTimeout(()=>{ // Usb.java, with TCP in the place of the device
  const j=net.createConnection({path:SOCK}); let usb=null, released=false; const tell=(k,b)=>{const h=Buffer.alloc(5);h.write(k,0,"latin1");h.writeUInt32BE(b.length,1);j.write(h);j.write(b)}, none=Buffer.alloc(0);
  const cut=(sock,head,size,got)=>{let r=Buffer.alloc(0);sock.on("data",c=>{r=r.length?Buffer.concat([r,c]):c;while(r.length>=head&&r.length>=head+size(r)){const n=size(r),m=r.subarray(0,head+n);r=r.subarray(head+n);got(m)}})};
  cut(j,5,b=>b.readUInt32BE(1),m=>{const k=String.fromCharCode(m[0]),b=Buffer.from(m.subarray(5)); if(k==="R"){released=true;usb?.destroy();return} const u=usb; if(!u){tell("S",Buffer.from([0]));return} const h=Buffer.alloc(4);h.writeUInt32BE(b.length);u.write(h);u.write(b,e=>tell("S",Buffer.from([e?0:1])))}); j.on("error",()=>{});
  const dial=()=>{if(released)return;const s=net.createConnection({host:"127.0.0.1",port:UP,noDelay:true});let up=false;s.on("connect",()=>{usb=s;up=true;tell("U",none)});cut(s,4,b=>b.readUInt32BE(0),m=>tell("F",m.subarray(4)));s.on("error",()=>{});s.on("close",()=>{if(usb===s)usb=null;if(up)tell("D",none);setTimeout(dial,300).unref()})}; dial();
},400); const tun=new UsbTunnel(cable,()=>{});
ok("Companion answers",await until(()=>tun.link)); ok("hands over the token",tun.link?.token===TOKEN); ok("says its version",/^\d+\.\d+\.\d+$/.test(tun.link?.app??""),tun.link?.app);
const prof={host:"usb-x",name:"x",token:TOKEN,sshKey:null,lastSeen:0}; const s=new Session(prof,"auto",undefined,null,null,tun);
await until(()=>tun.answers(500)); await s.open(); const st=await s.status(); ok("helper through the cable",st.kind==="nx2d"&&st.cable===true,st.server);
ok("the helper answers",await tun.answers(1500)===true);
const t=await s.main(); ok("lists the card",(await t.list("/")).some(e=>e.name==="switch"));
const N=48*1024*1024+12345, big=randomBytes(N); const x=await s.forTransfer(); let t0=Date.now();
const src2=()=>Readable.from((function*(){for(let i=0;i<N;i+=65536)yield big.subarray(i,i+65536)})());
await x.mkdir("/t"); const c=await x.put("/t/big.bin",src2(),N,{size:N}); ok("48 MB up, checked",c===crc32(big)&&fs.readFileSync(R+"/t/big.bin").equals(big),(N/1e6/(Date.now()-t0)*1000).toFixed(0)+" MB/s here");
t0=Date.now(); const got=[]; await x.get("/t/big.bin",new Writable({write(b,_e,cb){got.push(Buffer.from(b));cb()}}),{size:N}); ok("48 MB down, the same",Buffer.concat(got).equals(big),(N/1e6/(Date.now()-t0)*1000).toFixed(0)+" MB/s here");
// sizes around the edges of frames and packets
let edge=true; for(const n of [0,1,495,496,497,511,512,1008,4096,261616,261631,261632,261633,262144,1048576]){const b=randomBytes(n);await x.put("/t/e.bin",Readable.from(n?[b]:[]),n);const o=[];await x.get("/t/e.bin",new Writable({write(z,_e,cb){o.push(Buffer.from(z));cb()}}));if(!Buffer.concat(o).equals(b)){edge=false;console.log("size",n)}} ok("sizes at packet and frame edges",edge);
// a slow reader does not hold up another connection
{ let seen=0; const ac=new AbortController(); const slow=x.get("/t/big.bin",new Writable({highWaterMark:1,write(b,_e,cb){seen+=b.length;setTimeout(cb,40)}}),{signal:ac.signal}).catch(()=>{}); await sleep(300); const t1=Date.now(); for(let i=0;i<20;i++) await t.stat("/t/big.bin"); const ms=Date.now()-t1; ok("a slow transfer does not block commands",ms<1500&&seen<N,ms+" ms"); ac.abort(); await slow; }
// the cable is pulled out in the middle of a transfer
{ const y=new Session(prof,"auto",undefined,null,null,tun); await y.open(); const m=await y.forTransfer(); let sent=0; const p=m.put("/t/cut.bin",src2(),N,{size:N,onProgress:n=>{sent=n}}).then(()=>"done",e=>"failed: "+e.message); await until(()=>sent>2e7); const was=tun.link; for(const h of process._getActiveHandles()) if(h.remotePort===UP) h.destroy(); const r=await p; ok("pulled out: the transfer ends",r.startsWith("failed"),r.slice(0,90)); ok("plugged in again: linked again",await until(()=>tun.link&&tun.link!==was));
  await until(()=>tun.answers(500)); const z=await y.forTransfer(); await sleep(500); const part=await z.partialSize("/t/cut.bin"); ok("part of it is there",part>0&&part<N,part); const left=Readable.from((function*(){for(let i=part;i<N;i+=65536)yield big.subarray(i,Math.min(N,i+65536))})()); await z.put("/t/cut.bin",left,N,{offset:part,size:N}); ok("it continues and is right",fs.readFileSync(R+"/t/cut.bin").equals(big)); await y.close(); }
ok("the old session is back by itself",(await (await s.main()).list("/")).length>0);
// many connections: never more than the helper serves, and numbers are used again
{ let good=0; for(let r=0;r<6;r++){const l=await Promise.all([1,2,3].map(async()=>{const q=new Session(prof,"auto",undefined,null,null,tun);try{await q.open();await (await q.main()).stat("/t");good++}catch{}return q}));await Promise.all(l.map(q=>q.close()));await sleep(120)} ok("connections come and go",good===18,good); }
// the console's network goes away and takes the helper's listening socket with it
{ const was=tun.link; app.kill("SIGUSR1"); await sleep(100); const t1=Date.now(), q=new Session(prof,"auto",undefined,null,null,tun); let r="in"; try{await q.open();await (await q.main()).stat("/t")}catch(e){r=e.message} ok("the helper listens again by itself",r==="in"&&Date.now()-t1<8000,r+" "+(Date.now()-t1)+" ms"); await q.close();
  await sleep(4000); const l=fs.readFileSync(R+"/switch/nx2upload/data/helper.log","utf8"); ok("the port was lost once, the cable was not",l.split("listening again").length===2&&tun.link===was); }
// the same, and the discovery socket is broken in a way that always looks busy
{ const was=tun.link; app.kill("SIGUSR2"); await sleep(100); const t1=Date.now(), q=new Session(prof,"auto",undefined,null,null,tun); let r="in"; try{await q.open();await (await q.main()).stat("/t")}catch(e){r=e.message} ok("also when the discovery socket keeps it busy",r==="in"&&Date.now()-t1<8000&&tun.link===was,r+" "+(Date.now()-t1)+" ms"); await q.close(); }
// it cannot open its port at all: Companion restarts it
{ const log=()=>fs.readFileSync(R+"/switch/nx2upload/data/app.log","utf8"), hit=setInterval(()=>app.kill("SIGUSR1"),25); let gone=false; const stop=until(()=>/it is restarted/.test(log()),20000).then(x=>{clearInterval(hit);gone=x}); let r="";
  for(let i=0;i<3&&r!=="in";i++){const q=new Session(prof,"auto",undefined,null,null,tun);try{await q.open();await (await q.main()).stat("/t");r=gone?"in":"too early"}catch(e){r=e.message}await q.close();if(r==="too early")await sleep(200)} await stop; ok("a helper that stays shut is restarted",gone&&r==="in"&&log().split("it is restarted").length===2,`${r}, seen ${gone}, ended ${app.code}`+(gone?"":"\n"+log().split("\n").slice(-12).join("\n"))); }
// the network dies without a word: that is noticed in seconds, and a helper that is only slow is left alone
{ const pairs=[]; let mute=false; const srv=net.createServer(a=>{ if(mute==="gone"){a.destroy();return} const b=net.connect(HP,"127.0.0.1"); pairs.push(a,b); a.on("data",d=>{if(!mute)b.write(d)}); b.on("data",d=>{if(!mute)a.write(d)}); for(const x of [a,b]) x.on("error",()=>{}); }); await new Promise(r=>srv.listen(28713,"127.0.0.1",r));
  const q=new Session({...prof,host:"127.0.0.1"},"nx2d",{nx2d:28713,s2xfer:1,sw2:1,ftp:1}); await q.open(); ok("a check over the network",(await q.check()).kind==="nx2d");
  mute=true; let over=false; const slow=q.check(400).then(()=>"answered",e=>e.message).then(r=>{over=true;return r}); await sleep(1500); ok("a slow helper keeps its connection",!over);
  const t1=Date.now(); srv.close(); const r=await slow; ok("a dead network is noticed soon",/does not answer any more/.test(r)&&Date.now()-t1<6000,r+" "+(Date.now()-t1)+" ms"); for(const x of pairs)x.destroy(); await q.close(); }
// broken frames: the console drops the link and a new greeting works
{ const was=tun.link; await cable.send(Buffer.from("rubbish")); await cable.send(frame(4,99)); await sleep(300); ok("rubbish: a new link, the app goes on",await until(()=>tun.link&&tun.link!==was,4000)&&app.code===undefined&&await tun.answers(1500)); }
await s.close(); tun.close(); app.kill("SIGTERM"); await until(()=>app.code!==undefined); 
// the program ends by itself while linked
{ app=start(".".repeat(25)); const c2=tcpCable(UP), t2=new UsbTunnel(c2,()=>{}); await until(()=>t2.link); const e=await until(()=>app.code!==undefined,9000); ok("Companion closes cleanly while linked",e&&app.code===0,String(app.code)+app.err.slice(0,300)); ok("the computer notices",await until(()=>!t2.link,3000)&&t2.state.phase==="none"); t2.close(); }
// an unpacked console pack has no token: Companion makes one, and the helper takes it
fs.rmSync(R+"/switch/nx2upload/data/token"); { app=start(".".repeat(60)); const c3=tcpCable(UP), t3=new UsbTunnel(c3,()=>{}); ok("no token on the card: Companion makes one",await until(()=>t3.link)&&/^[0-9a-f]{64}$/.test(t3.link.token)&&t3.link.token!==TOKEN&&fs.readFileSync(R+"/switch/nx2upload/data/token","utf8")===t3.link.token);
  const q=new Session({...prof,token:t3.link.token},"auto",undefined,null,null,t3); let r="in"; try{await q.open();await (await q.main()).stat("/t")}catch(e){r=e.message} ok("and the computer gets in with it",r==="in",r); await q.close(); t3.close(); await until(()=>app.code!==undefined,30000); ok("no memory errors",app.code===0,app.err.slice(0,400)); }
console.log(fs.readFileSync(R+"/switch/nx2upload/data/app.log","utf8").split("\n").filter(l=>/USB/.test(l)).slice(0,9).join("\n")); console.log(bad?"BAD "+bad:"usb ALL OK"); process.exit(bad?1:0);
