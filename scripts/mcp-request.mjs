// Independent client for the modern public protocol. The check must be
// anonymous. Never attach Supabase headers to agent discovery or tool calls.
export function mcpRequest(id, method, params = {}) {
  const protocol = '2026-07-28';
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': protocol,
    'mcp-method': method,
  };
  if (method === 'tools/call') headers['mcp-name'] = params.name;
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': protocol,
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'pulse-public-check', version: '1.0' },
  };
  return {
    method: 'POST', headers, redirect: 'error',
    body: JSON.stringify({ jsonrpc:'2.0', id, method, params:{ ...params, _meta } }),
  };
}
