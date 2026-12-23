// Both directions are small documents. Limit the decompressed UTF-8 body
// even for a chunked response without a Content-Length.
export class Oversize extends Error {}

export async function readText(message: Request | Response, limit: number) {
  const reader = message.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let result = '';
  try {
    if (Number(message.headers.get('content-length')) > limit) throw new Oversize();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return result + decoder.decode();
      bytes += value.byteLength;
      if (bytes > limit) throw new Oversize();
      result += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
