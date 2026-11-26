-- Run once in the Supabase SQL editor (Runnering Project). The daily workflow
-- .github/workflows/keep-supabase-awake.yml calls this with the publishable key, so the database
-- sees a query every day and the free plan doesn't pause the project for inactivity.
-- It returns only the server's clock and reads no table; your tables stay closed to that key.
create or replace function public.keep_alive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$ select now() $$;

revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;

comment on function public.keep_alive() is
  'Called daily by .github/workflows/keep-supabase-awake.yml to keep the project awake. Reads no data.';
