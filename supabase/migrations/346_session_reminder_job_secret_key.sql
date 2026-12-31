-- The 10-minute reminder job still signed its calls with the legacy anon key,
-- which is switched off, so every run was rejected. Migration 187 moved the
-- other callers to the secret key in Vault; this moves the job itself.
-- Needs session-reminder-10-min deployed with verify_jwt = false.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'Notification system'),
  command := $job$
  select net.http_post(
    url := 'https://' || public._edge_secret('edge_fn_project_ref') || '.supabase.co/functions/v1/session-reminder-10-min',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', public._edge_secret('edge_fn_bearer')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $job$
);
