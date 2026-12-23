import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, origin } from './fixtures/edge.mjs';

const edge = edgeFixture(() => assert.fail('The MCP endpoint has no database authority'));
await edge.load('mcp');
const endpoint = origin + '/functions/v1/mcp';
const release = '2026-07-28';
const key = 'io.modelcontextprotocol/';
const version = key + 'protocolVersion';
const capabilities = key + 'clientCapabilities';
const supported = [release, '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const tool = 'get_fractional_working_index';
let requests;
test.beforeEach(() => {
  requests = 0;
  edge.fetch = () => { requests++; return new Response(null,{status:503}); };
});

function message(method, params = {}) {
  return {
    headers:{
      'mcp-protocol-version':release, 'mcp-method':method,
      'content-type':'application/json', accept:'application/json, text/event-stream',
      ...(method === 'tools/call' ? {'mcp-name':params.name} : {}),
    },
    payload:{jsonrpc:'2.0', id:'request-4', method, params:{...params,_meta:{[version]:release,[capabilities]:{}}}},
  };
}
async function send({headers, payload}, method = 'POST') {
  const response = await globalThis.fixtureHandler(new Request(endpoint, {
    method, headers, body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  }));
  const text = await response.text();
  return {status:response.status, headers:response.headers, body:text ? JSON.parse(text) : null};
}

test('every modern result identifies the server, includes a result type and mirrors a valid request ID', async () => {
  for (const method of ['tools/list','server/discover','ping']) {
    const req = message(method);
    req.payload.id = 0;
    const {body,headers,status} = await send(req);
    assert.equal(status,200);
    assert.equal(body.id,0);
    assert.equal(body.result.resultType,'complete');
    assert.equal(body.result._meta[key+'serverInfo'].name,'fwi-pulse');
    assert.equal(headers.get('mcp-protocol-version'),release);
    assert.equal(headers.get('cache-control'),'no-store');
    if (method==='server/discover') assert.deepEqual(body.result.supportedVersions,supported);
    if (method==='tools/list') {
      assert.equal(body.result.tools.length,4);
      for (const t of body.result.tools) {
        assert.equal(t.inputSchema.additionalProperties,false);
        assert.equal(t.annotations.readOnlyHint,true);
      }
    }
  }
  assert.equal(requests,0);
});

for (const [name, edit, code = -32020] of [
  ['missing capabilities', m => delete m.payload.params._meta[capabilities], -32602],
  ['null capabilities', m => { m.payload.params._meta[capabilities] = null; }, -32602],
  ['unnamed version', m => delete m.payload.params._meta[version], -32602],
  ['malformed metadata', m => { m.payload.params._meta = []; }, -32602],
  ['missing version header', m => delete m.headers['mcp-protocol-version']],
  ['conflicting body version', m => { m.payload.params._meta[version] = '2025-11-25'; }],
  ['conflicting legacy header', m => { m.headers['mcp-protocol-version'] = '2025-11-25'; }],
  ['mismatched method', m => { m.headers['mcp-method'] = 'tools/list'; }],
  ['missing method', m => delete m.headers['mcp-method']],
  ['mismatched name', m => { m.headers['mcp-name'] = 'get_content_radar'; }],
  ['missing name', m => delete m.headers['mcp-name']],
  ['malformed name encoding', m => { m.headers['mcp-name'] = '=?base64?%!x?='; }],
]) test('rejects ' + name + ' before calling a tool', async () => {
  const req = message('tools/call',{name:tool,arguments:{}});
  edit(req);
  const {body,status} = await send(req);
  assert.equal(status,400);
  assert.equal(body.id,'request-4');
  assert.equal(body.error.code,code);
  assert.equal(requests,0);
});

test('encoded header names compare by value', async () => {
  const req=message('tools/call',{name:tool,arguments:{months:0}});
  req.headers['mcp-name']='=?base64?'+btoa(tool)+'?=';
  const {status, body}=await send(req);
  assert.equal(status,200);
  assert.equal(body.result.isError,true);
  assert.equal(requests,0);
});

test('unsupported versions list the usable alternatives and retain the request ID', async () => {
  const req = message('tools/list');
  req.payload.params._meta[version] = req.headers['mcp-protocol-version'] = '1900-01-01';
  const {status, body} = await send(req);
  assert.equal(status,400);
  assert.equal(body.error.code,-32022);
  assert.deepEqual(body.error.data,{supported,requested:'1900-01-01'});
  assert.equal(body.id,'request-4');
});

test('unknown methods, tools and correctable input errors stay distinct', async () => {
  const method=await send(message('unsupported'));
  assert.equal(method.status,404);
  assert.equal(method.body.error.code,-32601);
  const missing=await send(message('tools/call',{name:'absent',arguments:{}}));
  assert.equal(missing.body.error.code,-32602);
  assert.equal(missing.status,200);
  for (const [name,args] of [
    [tool,{months:null}],[tool,{months:0}],[tool,{months:1.1}],[tool,{months:'2'}],
    [tool,{month:3}],[tool,[]],[tool,null],['get_content_radar',{months:1}],
    ['get_fwi_weekly_brief',{format:null}],['get_content_brief',{format:'csv'}],
  ]) {
    const r=await send(message('tools/call',{name,arguments:args}));
    assert.equal(r.status,200);
    assert.equal(r.body.result.isError,true);
    assert.equal(r.body.result.resultType,'complete');
    assert.equal(requests,0);
  }
});

test('invalid envelopes and invalid IDs do not invoke a tool or crash',async()=>{
  for (const payload of [
    null, [], {}, {jsonrpc:'2.0',method:23,id:1},
    {jsonrpc:'2.0',method:'tools/list',id:{}},
    {jsonrpc:'2.0',method:'tools/call',params:{name:tool}},
    {jsonrpc:'2.0',method:'tools/call',params:[],id:1},
    {jsonrpc:'2.0',method:'ping',id:null},
    {jsonrpc:'2.0',method:'notifications/initialized',id:1},
  ]) {
    const {body,status}=await send({payload});
    assert.equal(status,400);
    assert.ok([-32600,-32602].includes(body.error.code));
  }
  const broken=await send({payload:'{'});
  assert.equal(broken.body.error.code,-32700);
  assert.equal(requests,0);
});

test('old clients still initialise and notify, without claiming a modern handshake or opening an SSE feed',async()=>{
  for (const protocolVersion of supported.slice(1)) {
    const req={payload:{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion,capabilities:{},clientInfo:{name:'test',version:'1'}}}};
    const result=await send(req);
    assert.equal(result.body.result.protocolVersion,protocolVersion);
    assert.equal(result.headers.get('mcp-protocol-version'),protocolVersion);
    const headers={'mcp-protocol-version':protocolVersion};
    const notify=await send({payload:{jsonrpc:'2.0',method:'notifications/initialized'},headers});
    assert.equal(notify.status,202);
    assert.equal(notify.body,null);
    const listed=await send({payload:{jsonrpc:'2.0',method:'tools/list',id:2},headers});
    assert.equal(listed.body.result.tools.length,4);
  }
  const plain=await send({},'GET');
  assert.deepEqual(plain.body.supportedVersions,supported);
  const stream=await send({headers:{accept:'text/event-stream'}},'GET');
  assert.equal(stream.status,405);
  assert.equal(requests,0);
});
