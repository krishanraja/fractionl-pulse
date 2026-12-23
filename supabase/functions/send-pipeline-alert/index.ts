import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { refuseUnlessService } from '../_shared/service-auth.ts';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
// Delivery to krish@fractionl.ai alone was never verified (no alert has ever
// been seen in an inbox), so default to a second, known-read mailbox as well.
// krish@fractionl.ai was removed 2026-10-23: the fractionl.ai Google Workspace
// was shut down, so the address no longer receives. Sending from fractionl.ai
// still works (the Resend DKIM and SPF records below are separate from it).
const ALERT_EMAILS = (Deno.env.get('ALERT_EMAILS') || 'hello@krishraja.com,krishanraja@gmail.com')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// fractionl.ai now carries the full Resend DNS set, checked 2026-09-21:
//   resend._domainkey.fractionl.ai  TXT  p=MIGf... (DKIM)
//   send.fractionl.ai               TXT  v=spf1 include:amazonses.com ~all
//   send.fractionl.ai               MX   feedback-smtp.us-east-1.amazonses.com
//   _dmarc.fractionl.ai             TXT  v=DMARC1; p=none;
// The 2026-08-07 note that said this domain was unverified is stale; it is the
// sending domain the product should use, and the primary path is expected to
// deliver. The fallback below stays as a fallback, not as the normal route.
const ALERT_FROM = Deno.env.get('ALERT_FROM') || 'Pulse Alerts <alerts@fractionl.ai>';
// resend.dev is Resend's built-in test domain: it needs no verification but only
// delivers to the Resend account owner's address. It is the last resort when the
// primary send is refused, and every use of it is now recorded (see below) so
// "the alert path is degraded" is an observed fact rather than an assumption.
const FALLBACK_FROM = 'Pulse Alerts <onboarding@resend.dev>';
const FALLBACK_TO = (Deno.env.get('ALERT_FALLBACK_TO') || 'hello@krishraja.com')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const escapeMarkup = (text: unknown) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type' } });
  }
  const refused = refuseUnlessService(req, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { 'Access-Control-Allow-Origin': '*' });
  if (refused) return refused;

  try {
    const { severity, subject, details } = await req.json() as {
      severity: 'critical' | 'warning';
      subject: string;
      details: Record<string, string>;
    };

    if (!RESEND_API_KEY) {
      console.warn('[Alert] RESEND_API_KEY not set');
      return new Response(JSON.stringify({ ok: false, error: 'RESEND_API_KEY not configured' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const isCritical = severity === 'critical';
    const detailRows = Object.entries(details || {})
      .map(([k, v]) =>
        `<tr><td style="padding:6px 12px;color:#6b7280;font-size:13px;border-bottom:1px solid #f3f4f6;">${escapeMarkup(k)}</td><td style="padding:6px 12px;font-size:13px;border-bottom:1px solid #f3f4f6;">${escapeMarkup(v ?? 'N/A')}</td></tr>`
      )
      .join('');

    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;">
        <div style="background:${isCritical ? '#dc2626' : '#f59e0b'};color:white;padding:16px 20px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;font-size:16px;">${isCritical ? 'Pipeline Failed' : 'Pipeline Warning'}: Pulse by Fractionl</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
          <p style="margin:0 0 16px;color:#374151;font-size:14px;">${escapeMarkup(subject)}</p>
          <table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;border-radius:6px;">
            <tbody>${detailRows}</tbody>
          </table>
          <p style="margin:16px 0 0;font-size:12px;color:#9ca3af;">
            Check status: <a href="https://pulse.fractionl.ai/api/health" style="color:#6366f1;">pulse.fractionl.ai/api/health</a>
          </p>
        </div>
      </div>`;

    const send = (from: string, to: string[]) =>
      fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(6000),
        headers: {
          'Authorization': `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to,
          subject: `[${severity.toUpperCase()}] ${subject}`,
          html,
        }),
      });

    let usedFrom = ALERT_FROM;
    let res = await send(ALERT_FROM, ALERT_EMAILS);
    if (!res.ok) {
      const errText = await res.text();
      console.error('[Alert] Resend error from primary address:', res.status, errText);
      if (errText.includes('not verified')) {
        usedFrom = FALLBACK_FROM;
        res = await send(FALLBACK_FROM, FALLBACK_TO);
      } else {
        return new Response(JSON.stringify({ ok: false, error: errText }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    if (!res.ok) {
      const errText = await res.text();
      console.error('[Alert] Resend error from fallback address:', res.status, errText);
      return new Response(JSON.stringify({ ok: false, error: errText, attempted_fallback: true }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const result = await res.json();
    if (typeof result?.id !== 'string' || !result.id.trim()) throw new Error('Missing alert acceptance receipt');
    return new Response(JSON.stringify({ ok: true, id: result.id, from: usedFrom }), {
      headers: { 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('[Alert] Error:', error);
    return new Response(JSON.stringify({ ok: false, error: String(error) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
