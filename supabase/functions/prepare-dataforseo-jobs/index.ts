import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { providerError } from '../_shared/provider-error.ts';
import { DataForSeoError, dataForSeoPost, JOBS_REQUEST, TRIAL_DEPTH } from '../_shared/dataforseo.ts';
import { JOB_ROLES as FRACTIONAL_ROLES, preparedJobs, separateJobs, matchJobs, type JobReceipt } from '../_shared/job-receipt.ts';
import { liveCollectionDay } from '../_shared/collection-window.ts';
import { recoverJobs } from '../_shared/job-recovery.ts';
import { refuseUnlessService } from '../_shared/service-auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const DATAFORSEO_LOGIN = Deno.env.get('DATAFORSEO_LOGIN') || '';
const DATAFORSEO_PASSWORD = Deno.env.get('DATAFORSEO_PASSWORD') || '';

const CREDENTIALS = { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD };

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  const refused = refuseUnlessService(req, SUPABASE_SERVICE_KEY, corsHeaders);
  if (refused) return refused;
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const url = new URL(req.url);
  const targetDate = liveCollectionDay(url.searchParams);
  if (!targetDate) return Response.json({ error: 'Job preparation requires today in UTC' }, { status: 400, headers: corsHeaders });
  const retryRejectedAuth = url.searchParams.get('retry_rejected_auth') === 'true';

  if (!DATAFORSEO_LOGIN || !DATAFORSEO_PASSWORD) {
    return new Response(JSON.stringify({ error: 'DataForSEO credentials are not configured' }), {
      status: 503,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const { data: existing, error: existingError } = await supabase
    .from('pipeline_runs')
    .select('id,status,error,metadata,started_at')
    .eq('source', 'prepare-dataforseo-jobs')
    .contains('metadata', { target_date: targetDate })
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    return new Response(JSON.stringify({ error: 'Could not read the submission ledger' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // A receipt nobody could confirm is settled with the supplier, not by a person.
  const recovered = async (resubmit: boolean) => {
    const outcome = await recoverJobs(supabase, CREDENTIALS, targetDate, { resubmit });
    return outcome === 'adopted' || outcome === 'resubmitted'
      ? Response.json({ success: true, idempotent: false, date: targetDate, recovered: outcome }, { headers: corsHeaders }) : null;
  };

  let run: { id: string } | null = null;
  if (existing) {
    const metadata = existing.metadata as Record<string, unknown> | null;
    const tasks = Array.isArray(metadata?.tasks) ? metadata?.tasks : [];
    if (existing.status === 'success' && preparedJobs(metadata, false)) {
      if (metadata?.trial_state === 'pending') {
        const settled = await recovered(false);
        if (settled) return settled;
        return Response.json({ error: 'Production accepted. Trial receipt unconfirmed.', retry_suppressed: true, run_id: existing.id }, { status: 409, headers: corsHeaders });
      }
      return new Response(JSON.stringify({ success: true, idempotent: true, date: targetDate, tasks, trial_state: metadata?.trial_state }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const isDefinitiveAuthRejection = existing.status === 'error'
      && Array.isArray(metadata?.tasks) && tasks.length === 0
      && (metadata?.reported_task_ids === undefined || (Array.isArray(metadata.reported_task_ids) && !metadata.reported_task_ids.length))
      && typeof existing.error === 'string'
      && (metadata.rejected_without_tasks === true && existing.error === 'HTTP 401' ||
        // Prior receipts used this locally generated prefix.
        !Object.hasOwn(metadata, 'rejected_without_tasks') && existing.error.startsWith('DataForSEO HTTP 401:'));
    if (!retryRejectedAuth || !isDefinitiveAuthRejection) {
      const settled = await recovered(true);
      if (settled) return settled;
      return new Response(JSON.stringify({
        error: 'A submission ledger already exists for this date and the supplier could not confirm it. Nothing was bought again.',
        run_id: existing.id,
        status: existing.status,
        date: targetDate,
      }), {
        status: 409,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const retriedAt = new Date().toISOString();
    const { data: claimed, error: reconcileError } = await supabase.from('pipeline_runs').update({
      started_at: retriedAt,
      completed_at: null,
      status: 'running',
      error: null,
      metadata: {
        target_date: targetDate,
        provider: 'dataforseo',
        submission_state: 'starting',
        manual_retry: true,
        prior_rejection: 'http_401_zero_task_ids',
      },
    }).eq('id', existing.id).eq('status', 'error').eq('error', existing.error)
      .eq('started_at', existing.started_at).select('id').maybeSingle();
    if (!claimed?.id && !reconcileError) {
      return Response.json({ error: 'Retry already claimed or ledger changed' }, { status: 409, headers: corsHeaders });
    }
    if (reconcileError) {
      return new Response(JSON.stringify({ error: 'Could not reconcile rejected-auth ledger' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    run = { id: existing.id };
  }

  if (!run) {
    const startedAt = new Date().toISOString();
    const { data: insertedRun, error: insertError } = await supabase
      .from('pipeline_runs')
      .insert({
        source: 'prepare-dataforseo-jobs',
        started_at: startedAt,
        status: 'running',
        metadata: { target_date: targetDate, provider: 'dataforseo', submission_state: 'starting' },
      })
      .select('id')
      .single();

    if (insertError || !insertedRun?.id) {
      return new Response(JSON.stringify({ error: 'Could not create submission ledger' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    run = insertedRun;
  }

  let acceptedTasks: JobReceipt[] = [];
  let reportedIds: string[] = [];
  let productionSaved = false;
  try {
    const requestTasks = FRACTIONAL_ROLES.map((role) => ({
      keyword: role.phrase,
      location_code: JOBS_REQUEST.location_code,
      language_code: JOBS_REQUEST.language_code,
      depth: JOBS_REQUEST.depth,
      tag: `pulse:${targetDate}:${role.category}`,
    }));
    const submitted = await dataForSeoPost<Record<string, unknown>>(
      '/serp/google/jobs/task_post',
      requestTasks,
      { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD },
      { acceptedTaskCodes: [20000, 20100], onTaskIds: ids => { reportedIds = ids; } },
    );
    acceptedTasks = matchJobs(submitted, targetDate, false);

    const totalCost = submitted.reduce((sum, task) => sum + (Number(task.cost) || 0), 0);
    const completedAt = new Date().toISOString();
    const { data: saved, error: updateError } = await supabase.from('pipeline_runs').update({
      completed_at: completedAt,
      status: 'success',
      records_inserted: 0,
      metadata: {
        target_date: targetDate,
        provider: 'dataforseo',
        submission_state: 'accepted', trial_state: 'pending',
        tasks: acceptedTasks,
        request: JOBS_REQUEST,
        request_count: acceptedTasks.length,
        reported_cost: totalCost,
      },
    }).eq('id', run.id).eq('status', 'running').select('id').maybeSingle();
    if (updateError || !saved?.id) throw new Error('Tasks were accepted but the production ledger update failed');
    productionSaved = true;

    // Trial lane (Ruling, Krish, 2026-10-23): the same six searches at depth 100,
    // because production's depth 10 pins CFO, CMO, COO and CTO at exactly 10.
    // Posted only after the production ledger is final and recorded under its
    // own key, so a trial failure can neither block nor re-bill production.
    // About $0.036 a day (DataForSEO bills each additional 10 results).
    let trial: Record<string, unknown> = {};
    let trialIds: string[] = [];
    try {
      const trialSubmitted = await dataForSeoPost<Record<string, unknown>>(
        '/serp/google/jobs/task_post',
        FRACTIONAL_ROLES.map((role) => ({
          keyword: role.phrase, location_code: JOBS_REQUEST.location_code, language_code: JOBS_REQUEST.language_code, depth: TRIAL_DEPTH,
          tag: `pulse-trial:${targetDate}:${role.category}`,
        })),
        { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD },
        { acceptedTaskCodes: [20000, 20100], onTaskIds: ids => { trialIds = ids; } },
      );
      const trialTasks = matchJobs(trialSubmitted, targetDate, true);
      if (!separateJobs(acceptedTasks, trialTasks)) throw new Error('Trial and production IDs overlap');
      trial = {
        trial_request: { ...JOBS_REQUEST, depth: TRIAL_DEPTH },
        trial_state: 'accepted',
        trial_tasks: trialTasks,
        trial_reported_cost: trialSubmitted.reduce((sum, task) => sum + (Number(task.cost) || 0), 0),
      };
    } catch (trialError) {
      trial = { trial_state: 'unconfirmed', trial_reported_ids: trialIds, trial_error: providerError(trialError) };
      console.error('[DataForSEO Jobs Prepare] trial submission failed (production unaffected):', providerError(trialError));
    }
    const { data: trialReceipt, error: trialWriteError } = await supabase.from('pipeline_runs').update({
      metadata: {
        target_date: targetDate, provider: 'dataforseo', submission_state: 'accepted',
        tasks: acceptedTasks, request: JOBS_REQUEST, request_count: acceptedTasks.length, reported_cost: totalCost, ...trial,
      },
    }).eq('id', run.id).eq('status', 'success').select('id').maybeSingle();
    if (trialWriteError || !trialReceipt?.id) throw new Error('Trial receipt could not be confirmed');

    return new Response(JSON.stringify({ success: true, idempotent: false, date: targetDate, tasks: acceptedTasks, ...trial }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = providerError(error);
    if (productionSaved) {
      // Never demote an acknowledged primary batch because its trial failed.
      return Response.json({ error: 'Production accepted. Reconcile the trial receipt.', run_id: run.id, retry_suppressed: true },
        { status: 502, headers: corsHeaders });
    }
    const { error: receiptError } = await supabase.from('pipeline_runs').update({
      completed_at: new Date().toISOString(),
      status: 'error',
      error: message,
      metadata: {
        target_date: targetDate,
        provider: 'dataforseo',
        submission_state: acceptedTasks.length > 0 ? 'accepted_ledger_update_failed' : 'ambiguous_or_rejected',
        tasks: acceptedTasks,
        reported_task_ids: reportedIds,
        rejected_without_tasks: error instanceof DataForSeoError && error.rejectedWithoutTasks,
        retry_policy: 'supplier_check_before_resubmission',
      },
    }).eq('id', run.id).eq('status', 'running');
    console.error('[DataForSEO Jobs Prepare] submission failed; nothing is bought again before the supplier is asked:', message);
    // Ask at once whether it arrived. Buying again waits for the 05:40 run,
    // because a request this recent can still be on its way.
    const settled = receiptError ? null : await recovered(false);
    if (settled) return settled;
    return new Response(JSON.stringify({
      error: message,
      run_id: run.id, receipt_error: !!receiptError,
      retry_suppressed: true,
    }), {
      status: 502,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
