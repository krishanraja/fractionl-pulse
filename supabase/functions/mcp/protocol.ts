// The modern protocol carries client capabilities and version on each
// request. Older clients initialise once. Do not infer one from the other.
// https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
export const PROTOCOL_VERSION = '2026-07-28';
export const SUPPORTED_PROTOCOL_VERSIONS = [
  PROTOCOL_VERSION, '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05',
];
export const META = 'io.modelcontextprotocol/';
export type Fields = Record<string, unknown>;
export const object = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);

type RequestId = number | string;
type RequestData = { id: RequestId; method: string; params: Fields; protocol: string };
type Invalid = {
  status: 400;
  id?: RequestId;
  error: { code: number; message: string; data?: Fields };
};
const invalid = (code: number, message: string, id?: RequestId, data?: Fields): Invalid => ({
  status: 400, id, error: { code, message, data },
});

function matchesName(value: string | null, expected: unknown) {
  if (!value || typeof expected !== 'string' || !expected) return false;
  if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value === expected;
  try {
    const bytes = Uint8Array.from(atob(value.slice(9, -2)), c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) === expected;
  } catch {
    return false;
  }
}

export function parseMessage(msg: unknown, headers: Headers): RequestData | Invalid | { status: 202; protocol: string } {
  if (!object(msg)) return invalid(-32600, 'Expected a single JSON-RPC message');
  const id = typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isSafeInteger(msg.id))
    ? msg.id : undefined;
  const method = msg.method;
  if (msg.jsonrpc !== '2.0' || typeof method !== 'string' || !method || 'result' in msg || 'error' in msg ||
      ('id' in msg && id === undefined) || (method.startsWith('notifications/') !== (id === undefined))) {
    return invalid(-32600, 'Invalid JSON-RPC request', id);
  }
  const params = msg.params === undefined ? {} : msg.params;
  if (!object(params)) return invalid(-32602, 'Expected a parameter object', id);
  const meta = params._meta;
  if (meta !== undefined && !object(meta)) return invalid(-32602, 'Expected request metadata', id);
  const version = meta?.[META + 'protocolVersion'];
  const header = headers.get('mcp-protocol-version');
  const mismatch = () => invalid(-32020, 'Header mismatch', id);
  if (version !== undefined && header !== version) return mismatch();
  if (header !== null && !SUPPORTED_PROTOCOL_VERSIONS.includes(header)) {
    return invalid(-32022, 'Unsupported protocol version', id, {
      requested: header, supported: SUPPORTED_PROTOCOL_VERSIONS,
    });
  }
  const protocol = header ?? '2025-03-26';
  if (protocol === PROTOCOL_VERSION) {
    if (!version || !object(meta?.[META + 'clientCapabilities'])) {
      return invalid(-32602, 'The request requires a protocol version and client capabilities in params._meta', id);
    }
    if (headers.get('mcp-method') !== method) return mismatch();
    const field = method === 'resources/read' ? 'uri' : ['tools/call', 'prompts/get'].includes(method) ? 'name' : null;
    if (field && !matchesName(headers.get('mcp-name'), params[field])) return mismatch();
  }
  return id === undefined ? { status: 202, protocol } : { id, method, params, protocol };
}
