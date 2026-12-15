import test from "node:test";
import assert from "node:assert/strict";
import { register } from "../src/index.mjs";
import { CALL_TOOLS, callingClient } from "../src/calls.mjs";
import { handleMcpRequest } from "../bin/deephash-mcp.mjs";

const apiKey = "dhk_1247001_"+"a".repeat(48);
const callingKey = "dhk_1247001_"+"b".repeat(48);
const apiBase = "https://test.invalid/api/v1";
const request_id = "test_request_1234";
const id = "1".repeat(32);
const destination = "+14155550142";
const tools = (cfg, fetch) => {
  const result = new Map();
  register({pluginConfig:{apiBase,...cfg}, registerTool: t=>result.set(t.name,t), fetch});
  return result;
};

test("calling is opt-in, separate from standard tools and only uses the dedicated key", async ()=>{
  const names = CALL_TOOLS.map(t=>t.name);
  assert.deepEqual([...tools({callingKey}).keys()],names);
  assert.ok(!names.some(name=>tools({apiKey}).has(name)));
  const requests=[];
  const all=tools({callingKey,apiKey}, async (url, init)=>{
    requests.push([url,init]);
    return new Response(JSON.stringify({id,status:requests.length===1?"pending":"queued"}));
  });
  assert.equal(all.size,11);
  const result = await all.get(names[1]).execute("1",{request_id,destination});
  assert.ok(result.content[0].text.includes(apiBase+"/openclaw/calls"));
  await all.get(names[2]).execute("2",{id});
  await all.get(names[0]).execute("3",{request_id,message:"The build finished"});
  assert.deepEqual(requests.map(r=>r[0]),["","/"+id,""].map(s=>apiBase+"/ai/agent/calls"+s));
  assert.deepEqual(JSON.parse(requests[0][1].body),{mode:"connect_me",request_id,destination});
  assert.equal(requests[1][1].method,"GET");
  assert.equal(JSON.parse(requests[2][1].body).mode,"call_me");
  for (const [,init] of requests) {
    assert.equal(init.headers.Authorization,"Bearer "+callingKey);
    assert.equal(init.redirect,"error");
  }
});

test("dial passes the number as given and returns the full number from DeepHash for review", async ()=>{
  for (const input of ["415 555 0142","4155550142","(415) 555-0142","1-415-555-0142","+1 415 555 0142","613.555.0142"]) {
    const full = input.startsWith("613") ? "+16135550142" : destination;
    const t = tools({callingKey},async (url,init)=>{
      assert.deepEqual(JSON.parse(init.body),{mode:"connect_me",request_id,destination:input});
      return new Response(JSON.stringify({id,status:"pending",destination:full}));
    });
    const result = await t.get("deephash_connect_me").execute("1",{request_id,destination:input});
    assert.ok(result.content[0].text.includes(full));
    assert.ok(result.content[0].text.includes(apiBase+"/openclaw/calls"));
  }
});

test("invalid call fields never reach the network", async ()=>{
  assert.throws(()=>callingClient("",apiBase));
  assert.throws(()=>callingClient(callingKey,"http://test.invalid"));
  let requests=0;
  const t=tools({callingKey},()=>{requests++;});
  for (const args of [{message:"hello"},{request_id,message:"..."},{request_id,message:"a".repeat(161)},{request_id,message:"a\nb"},
    {request_id,message:"hi",destination},{request_id,message:"ok",approve:true}]) {
    await assert.rejects(t.get("deephash_call_me").execute("1",args));
  }
  for (const input of ["911","555 0142","+4155550142","+44 20 7946 0142","++14155550142","(415 555-0142",
    "415-555-0142 x7","4155550142\n","415 555 0142;1",4155550142,null]) {
    await assert.rejects(t.get("deephash_connect_me").execute("2",{request_id,destination:input}),/Invalid destination/);
  }
  await assert.rejects(t.get("deephash_connect_me").execute("2",{request_id,destination,region:"US"}),/Unexpected call parameter/);
  await assert.rejects(t.get("deephash_call_status").execute("3",{id:"../tokens"}));
  assert.equal(requests,0);
});

test("MCP with only the calling key exposes just request and status tools", async t=>{
  const old = process.env.DEEPHASH_CALL_KEY;
  const regular = process.env.DEEPHASH_API_KEY;
  t.after(()=>{
    if(old===undefined) delete process.env.DEEPHASH_CALL_KEY; else process.env.DEEPHASH_CALL_KEY=old;
    if(regular!==undefined) process.env.DEEPHASH_API_KEY=regular;
  });
  delete process.env.DEEPHASH_API_KEY;
  process.env.DEEPHASH_CALL_KEY=callingKey;
  const list=await handleMcpRequest({id:1,method:"tools/list"});
  assert.deepEqual(list.result.tools.map(t=>t.name),CALL_TOOLS.map(t=>t.name));
  const req={id:2,method:"tools/call",params:{name:"deephash_call_status",arguments:{id}}};
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.equal(init.headers.Authorization,"Bearer "+callingKey);
    return new Response(JSON.stringify({id,status:"delivered"}));
  });
  assert.match((await handleMcpRequest(req)).result.content[0].text,/delivered/);
  delete process.env.DEEPHASH_CALL_KEY;
  assert.equal((await handleMcpRequest(req)).result.isError,true);
});

test("named, relative and weekly calls request owner review without granting contact management", async ()=>{
  const sent = [];
  const dial = tools({callingKey},async (url,init)=>{
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({id,status:"pending",contact:"Maya",destination:null}));
  }).get("deephash_connect_me");
  const weekly = {contact:"Maya",scheduled_at:"2027-03-07T15:00:00-08:00",time_zone:"America/Los_Angeles",repeat:"weekly"};
  for(const args of [weekly,{contact:"2",delay_minutes:20},{contact:"妈妈"},{destination,delay_minutes:30}]) {
    const reply=await dial.execute("1",{request_id,...args});
    assert.deepEqual(sent.at(-1),{mode:"connect_me",request_id,...args});
    assert.match(reply.content[0].text,/review link/);
  }
  for(const args of [{}, {...weekly,destination},{contact:"911"},{contact:"a\nb"},{contact:"1"},
    {destination,delay_minutes:0},{destination,delay_minutes:1.5},{...weekly,delay_minutes:10},
    {destination,scheduled_at:"2027-03-07T15:00:00"},{destination,repeat:"weekly",delay_minutes:5},
    {...weekly,repeat:"monthly"},{destination,time_zone:"UTC"},{destination,approve:true}]) {
    await assert.rejects(dial.execute("1",{request_id,...args}));
  }
  assert.equal(sent.length,4);
});

test("a missing shortcut or invalid time never falls back to another call", async ()=>{
  for (const [error,hint] of [["contact_not_found",/Speed dial/],["invalid_schedule",/Do not dial immediately/],
    ["key_expires_before_call",/expires before/]]) {
    let attempts=0;
    const tool=tools({callingKey},async ()=>{
      attempts++;
      return new Response(JSON.stringify({error}),{status:422});
    }).get("deephash_connect_me");
    await assert.rejects(tool.execute("1",{request_id,contact:"Maya",delay_minutes:15}),hint);
    assert.equal(attempts,1);
  }
});
