import fs from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';
function load(path, resolve) {
 const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const compiled = {exports:{}};
 new Function('require','module','exports',code)(resolve,compiled,compiled.exports);
 return compiled.exports;
}
const wedding = load('app/wedding.ts', () => { throw new Error('Unexpected import'); }).wedding;
const {POST} = load('app/api/rsvp/route.ts',()=>({wedding}));
const data = {name:'Integration test',guests:2,side:'bride',stay:'friends-bungalow',arrive:'2027-01-16',leave:'2027-01-19',dance:'no',events:[wedding.events[0].name],food:{day1:'Veg',day2:'Non-veg'},note:'Test only',submissionId:'12345678-1234-1234-1234-123456789012'};
function request(body, origin='http://localhost:3000') { return new Request('http://localhost:3000/api/rsvp',{method:'POST',headers:{origin},body:JSON.stringify(body)}); }
(async()=>{
 assert.equal((await POST(request(data,'https://example.com'))).status,403);
 assert.equal((await POST(request({...data,events:[]}))).status,400);
 assert.equal((await POST(request({...data,guests:21}))).status,400);
 assert.equal((await POST(request({...data,food:{day1:'Invalid'}}))).status,400);
 assert.equal((await POST(request({...data,name:'  '}))).status,400);
 assert.equal((await POST(request({...data,stay:undefined}))).status,400);
 assert.equal((await POST(request({...data,stay:'invalid'}))).status,400);
 assert.equal((await POST(request({...data,dance:undefined}))).status,400);
 assert.equal((await POST(request({...data,arrive:'2027-01-20',leave:'2027-01-18'}))).status,400);
 assert.equal((await POST(request({...data,arrive:'17/01/2027'}))).status,400);
 assert.equal((await POST(request({...data,leave:undefined}))).status,400);
 assert.equal((await POST(request({...data,side:'science'}))).status !== 400, true);
 delete process.env.RSVP_SCRIPT_URL; delete process.env.RSVP_SCRIPT_SECRET;
 assert.equal((await POST(request(data))).status,503);
 process.env.RSVP_SCRIPT_URL='https://script.google.com/example'; process.env.RSVP_SCRIPT_SECRET='test-secret';
 global.fetch = async (url,options)=>{const payload=JSON.parse(options.body); assert.equal(payload.secret,'test-secret'); assert.deepEqual(payload.events,data.events); assert.ok(['own','friends-bungalow'].includes(payload.stay)); assert.ok('arrive' in payload && 'leave' in payload); return Response.json({ok:true,receipt:'receipt-1'});};
 assert.deepEqual(await (await POST(request(data))).json(),{ok:true,receipt:'receipt-1'});
 assert.equal((await POST(request({...data,stay:'own'}))).status,200);
 // Older app versions send no travel dates: still accepted.
 assert.equal((await POST(request({...data,arrive:undefined,leave:undefined}))).status,200);
 global.fetch = async ()=>Response.json({ok:false});
 assert.equal((await POST(request(data))).status,502);
 global.fetch = async ()=>{throw new Error('network failure')};
 assert.equal((await POST(request(data))).status,502);
 // Drift guard: every key the website form sends must be mapped to a Sheet column in Code.gs.
 const form = fs.readFileSync('app/components/Rsvp.tsx','utf8');
 let body = form.match(/body: JSON\.stringify\(\{([\s\S]*?)\}\),/)[1];
 while (/\([^()]*\)/.test(body)) body = body.replace(/\([^()]*\)/g,'');
 const sent = body.split(',').map(s=>s.trim().match(/^(\w+)/)?.[1]).filter(Boolean)
   .flatMap(k=>k==='food'?wedding.meals.map(m=>`food.${m.key}`):[k]);
 const gs = fs.readFileSync('scripts/rsvp/Code.gs','utf8');
 const mapped = [...gs.matchAll(/^\s+'?([\w.]+)'?: \['/gm)].map(m=>m[1]);
 const unmapped = sent.filter(k=>!mapped.includes(k));
 let forwarded;
 global.fetch = async (url,options)=>{forwarded=JSON.parse(options.body); return Response.json({ok:true,receipt:'r'});};
 await POST(request({...data,injected:'x',action:'selftest'}));
 const flat = Object.entries(forwarded).flatMap(([k,v])=>v&&typeof v==='object'&&!Array.isArray(v)?Object.keys(v).map(s=>`${k}.${s}`):[k]).filter(k=>k!=='secret');
 assert.deepEqual(sent.filter(k=>!flat.includes(k)),[],'app/api/rsvp/route.ts does not forward every key Rsvp.tsx sends.');
 assert.ok(!('injected' in forwarded) && !('action' in forwarded),'route.ts must not forward unknown keys from the browser.');
 assert.deepEqual(unmapped,[],`Rsvp.tsx sends ${unmapped.join(', ')} but scripts/rsvp/Code.gs FIELDS has no column for it. Add it, bump SCRIPT_VERSION, redeploy, run check-live.mjs.`);
 assert.ok(sent.length >= 10, `Parsed only ${sent.length} payload keys from Rsvp.tsx; update this parser.`);
 console.log(`Passed 14 RSVP checks: validation, origin, configuration, saving, rejection, network failure, unknown keys dropped, and all ${sent.length} form fields forwarded and mapped to Sheet columns.`);
})().catch(e=>{console.error(e); process.exitCode=1});
