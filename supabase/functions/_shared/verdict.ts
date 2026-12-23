import { label } from './calculation.ts';
import { ROLES } from './role-windows.ts';
import type { Basis, Evidence } from './interpretation.ts';

export type Answer = { fact: string; interpretation: string; action: string };
const labels = new Set<string>(Object.values(ROLES));
export function knownRole(value: unknown): value is string {
  return typeof value === 'string' && labels.has(value);
}

const titles: Record<keyof typeof ROLES, RegExp> = {
  cfo: /\bchief (?:financial|finance) officers?\b/gi,
  cmo: /\bchief marketing officers?\b/gi,
  cto: /\bchief (?:technology|technical) officers?\b/gi,
  coo: /\bchief operating officers?\b/gi,
  cro: /\bchief revenue officers?\b/gi,
  ceo: /\bchief executive(?: officer)?s?\b/gi,
};

export function questionRole(text: string, preferred?: string | null) {
  // Match whole titles, not substrings. An explicit comparison or a chief
  // role outside the register should never inherit a saved role's figures.
  // Collapse dotted and spaced initials before checking both supported
  // and unsupported titles. Treat "C. I. O." exactly like "CIO".
  let question = text.replace(/\s+/g, ' ').replace(
    /\bc(?:(?:\. ?| )[a-z]){1,2}(?:\. ?| )o(?:\.?s)?\b/gi,
    initials => initials.replace(/[. ]/g, ''),
  );
  for (const [id, title] of Object.entries(titles)) question = question.replace(title, id);
  if (/\b(?:chief|chro|ciso)s?\b/i.test(question)) return null;
  for (const [, id] of question.matchAll(/\b(c[a-z]o)s?\b/gi)) {
    if (!Object.prototype.hasOwnProperty.call(ROLES, id.toLowerCase())) return null;
  }
  const mentioned = Object.entries(ROLES)
    .filter(([id]) => new RegExp(`\\b${id}s?\\b`, 'i').test(question));
  if (mentioned.length) return mentioned.length === 1 ? mentioned[0][1] : null;
  return knownRole(preferred) ? preferred : null;
}

// The factual sentence is computed, never supplied or edited by the model.
export function readingFact(basis: Basis) {
  const level = `On ${basis.date} the US-focused FWI was ${basis.fwi_score} (${basis.band.low} to ${basis.band.high}), ${label(basis.fwi_score)}, with ${Math.round(basis.coverage * 100)}% data coverage.`;
  const [date, previous] = basis.comparison;
  return date ? `${level} It was ${previous} on ${date}.` : level;
}

export function measuredFact(basis: Evidence, role: string | null) {
  const main = readingFact(basis);
  if (!role) return main;
  const match = basis.roles.find(([label]) => label === role);
  if (!match) return `${main} No daily Adzuna comparison was published for ${role}.`;
  const n = match[1];
  const distance = n === 0 ? 'at' : `${Math.abs(n)}% ${n > 0 ? 'above' : 'below'}`;
  return `${main} The ${role} score on Adzuna was ${distance} the daily average across measured roles.`;
}

export function checkedAdvice(text: string) {
  const lines = text.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length !== 2 || !lines[0].startsWith('INTERPRETATION:') || !lines[1].startsWith('ACTION:')) return null;
  const [interpretation, action] = lines.map(line => line.slice(line.indexOf(':') + 1).trim());
  // Numbers and personalised rate instructions do not belong in model copy.
  // This is a structural check, not a proof that prose is factually sound.
  const unsupported = /(?:\b(?:FACT|INTERPRETATION|ACTION):|\d|[%£$€]|\breal[- ]time\b|\bbacktested\b|predictive accuracy|\b(?:raise|hold|defend|increase|cut|lower|reduce|double)\s+(?:your\s+)?(?:rates?|prices?|fees?|pricing)\b)/i;
  if (![interpretation, action].every(s => s.length >= 4 && s.length <= 650 && !unsupported.test(s))) return null;
  return { interpretation, action };
}

export function checkedAnswer(value: string, basis: Basis, role: string | null): Answer | null {
  const [line, ...rest] = value.trim().split(/\r?\n/);
  const prefix = `FACT: ${readingFact(basis)}`;
  if (!line.startsWith(prefix) || line.length > 600) return null;
  const fact = line.slice(6);
  const noDistance = measuredFact({ ...basis, roles: [] }, role);
  if (fact !== noDistance) {
    if (!role || !knownRole(role)) return null;
    const found = line.slice(prefix.length).match(/(\d+(?:\.\d+)?)% (above|below)/);
    const n = found ? Number(found[1]) * (found[2] === 'above' ? 1 : -1) : 0;
    if (n > 500 || n < -100 || fact !== measuredFact({ ...basis, roles: [[role, n]] }, role)) return null;
  }
  const advice = checkedAdvice(rest.join('\n'));
  return advice ? { fact, ...advice } : null;
}

// Both transports use SSE with a JSON payload per event. A clean TCP close
// does not complete an answer. Require one explicit terminator, and for the
// upstream provider a normal stop as well. Bound packet and answer sizes.
export async function readAnswerStream(body: ReadableStream<Uint8Array>, provider = false): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', output = '', ended = false, stopped = false, bytes = 0;
  const invalid = () => new Error('Incomplete response');
  function event(block: string) {
    const lines = block.split(/\r?\n/).filter(l => l && !l.startsWith(':'));
    if (!lines.length) return;
    if (ended || !lines.every(l => l.startsWith('data:'))) throw invalid();
    const payload = lines.map(l => l.slice(5).trim()).join('\n');
    if (payload === '[DONE]') { ended = true; return; }
    if (stopped) throw invalid();
    const data = JSON.parse(payload);
    let chunk: unknown = data;
    if (provider) {
      const choice = data?.choices?.[0];
      if (!choice || data.choices.length !== 1 || !choice.delta || choice.delta.refusal ||
          (choice.finish_reason != null && choice.finish_reason !== 'stop')) throw invalid();
      chunk = choice.delta.content ?? '';
      stopped = choice.finish_reason === 'stop';
    }
    if (typeof chunk !== 'string' || output.length + chunk.length > 4096) throw invalid();
    output += chunk;
  }
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 196608) throw invalid();
      buffer += decoder.decode(part.value, {stream: true});
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) event(block);
    }
    buffer += decoder.decode();
    if (buffer.trim() || !ended || (provider && !stopped) || !output.trim()) throw invalid();
    return output;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
