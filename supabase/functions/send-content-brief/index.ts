// send-content-brief: the weekly Content Radar email. Built but DORMANT by design.
// It NEVER sends unless explicitly armed: env CONTENT_EMAIL_ENABLED=true AND there are
// active content_brief_subscribers. Otherwise it returns the rendered preview HTML and
// sends nothing, so the cron can call it safely with no email going out until you decide.
//   GET ?preview=1  -> always returns rendered HTML, sends nothing
//   POST/GET (cron) -> sends only when armed; otherwise a no-op { dormant: true }

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { refuseUnlessService } from '../_shared/service-auth.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
const EMAIL_ENABLED = (Deno.env.get('CONTENT_EMAIL_ENABLED') || '').toLowerCase() === 'true';
const FROM = 'Fractional Content Radar <radar@fractionl.ai>';
const SITE = 'https://pulse.fractionl.ai';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };

// Escape any LLM/scraped text before interpolating into the email HTML (stored-XSS guard).
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface BriefTopic { label?: string; is_breakout?: boolean; summary?: string; radar_score?: number }
interface BriefAngle { angle?: string; format?: string; rationale?: string }
interface BriefJson { rising_topics?: BriefTopic[]; breakout_questions?: string[]; priority_angles?: BriefAngle[] }

function renderHtml(bj: BriefJson, weekStart: string): string {
  const head = (text: string) => `<h3 style="margin:26px 0 4px;padding:14px 0 0;border-top:2px solid #0a1b3d;font-size:20px;line-height:1.2;letter-spacing:-0.4px;">${text}</h3>`;
  const topics = (bj.rising_topics || []).slice(0, 5).map((t, i) =>
    `<tr><td style="padding:10px 16px 10px 0;border-bottom:1px solid #c5b3bb;"><strong>${i + 1}. ${esc(t.label)}</strong>${t.is_breakout ? ' (breakout)' : ''}<div style="color:#37416b;font-size:15px;margin-top:2px;">${esc(t.summary)}</div></td><td style="padding:10px 0;border-bottom:1px solid #c5b3bb;text-align:right;vertical-align:top;font-weight:700;">${esc(t.radar_score)}</td></tr>`).join('');
  const questions = (bj.breakout_questions || []).slice(0, 5).map((q: string) => `<li style="margin:6px 0;">${esc(q)}</li>`).join('');
  const angles = (bj.priority_angles || []).slice(0, 4).map((a) => `<li style="margin:8px 0;"><strong>${esc(a.angle)}</strong> <span style="color:#37416b;">(${esc(a.format)})</span><br/><span style="color:#37416b;font-size:15px;">${esc(a.rationale)}</span></li>`).join('');
  return `<div style="background:#f8dedb;color:#0a1b3d;font-family:B612,Verdana,Geneva,sans-serif;font-size:16px;line-height:1.5;max-width:600px;margin:0 auto;padding:28px;">
      <h2 style="margin:0;font-size:32px;line-height:1.05;letter-spacing:-1.2px;">Fractional Content Radar</h2><div style="margin-top:8px;color:#37416b;">Week of ${weekStart}</div>
      ${head('Rising topics')}
      <table style="width:100%;border-collapse:collapse;color:#0a1b3d;">${topics || '<tr><td>No topics this week.</td></tr>'}</table>
      ${head('Breakout questions')}
      <ul style="margin:0;padding-left:20px;list-style:square;">${questions || '<li>None newly emerging.</li>'}</ul>
      ${head('Priority angles')}
      <ul style="margin:0;padding-left:20px;list-style:square;">${angles || '<li>No angles this week.</li>'}</ul>
      <p style="margin:24px 0 0;"><a href="${SITE}" style="display:inline-block;background:#0a1b3d;color:#f8dedb;font-weight:700;text-decoration:none;padding:12px 20px;">Open the full radar</a></p>
      <p style="margin:20px 0 0;font-size:14px;color:#37416b;">You are receiving this because you subscribed to the Fractional Content Radar.</p>
    </div>`;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const refused = refuseUnlessService(req, SERVICE_KEY, cors);
  if (refused) return refused;
  const preview = new URL(req.url).searchParams.get('preview') === '1';

  const { data: brief,error:briefError } = await supabase.from('content_briefs').select('week_start, brief_json, valid_until').order('week_start', { ascending: false }).limit(1).maybeSingle();
  if(briefError)return Response.json({ok:false,error:'brief_read_failed'},{status:500,headers:cors});
  if (!brief) return new Response(JSON.stringify({ ok: false, error: 'no_brief' }), { status: 404, headers: { ...cors, 'Content-Type': 'application/json' } });

  if(!(Date.parse(brief.valid_until)>Date.now()))return Response.json({ok:false,error:'stale_or_unknown'},{status:409,headers:cors});
  const html = renderHtml((brief.brief_json || {}) as BriefJson, brief.week_start);
  if (preview) return new Response(html, { headers: { ...cors, 'Content-Type': 'text/html; charset=utf-8' } });

  // Dormant unless explicitly armed.
  if (!EMAIL_ENABLED) {
    return new Response(JSON.stringify({ ok: true, dormant: true, sent: 0, note: 'Set CONTENT_EMAIL_ENABLED=true to arm sends.', week_start: brief.week_start }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  if (!RESEND_API_KEY) return new Response(JSON.stringify({ ok: false, error: 'RESEND_API_KEY not set' }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } });

  const { data: subs,error:subError } = await supabase.from('content_brief_subscribers').select('email').eq('active', true);
  if(subError)return Response.json({ok:false,error:'subscriber_read_failed'},{status:500,headers:cors});
  const recipients = (subs || []).map(s => s.email).filter(Boolean);
  if (recipients.length === 0) return new Response(JSON.stringify({ ok: true, sent: 0, note: 'No active subscribers.' }), { headers: { ...cors, 'Content-Type': 'application/json' } });

  let sent = 0;
  for (const to of recipients) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to: [to], subject: `Fractional Content Radar: week of ${brief.week_start}`, html }),
      });
      if (res.ok) sent++;
      await new Promise(r => setTimeout(r, 300));
    } catch { /* skip one bad address */ }
  }
  return new Response(JSON.stringify({ ok: true, sent, recipients: recipients.length, week_start: brief.week_start }), { headers: { ...cors, 'Content-Type': 'application/json' } });
});
