-- Landscape: accounts, sign-in codes, sessions, credits and search jobs — Postgres on Supabase or Neon.
-- The API applies this file itself (every statement is idempotent) whenever SCHEMA_VERSION in api/_lib.js
-- is newer than the database's, so you never have to run it by hand. Kept here so you can read what the database holds.

-- Billing identity: profiles.user_id is Landscape's account id; auth_user_id links to Supabase Auth
-- (auth.users.id) when the user signed in with OAuth; stripe_customer_id / stripe_subscription_id
-- mirror Stripe. Checkout and the billing portal authenticate with a Landscape session or a Supabase JWT.
create table if not exists profiles (
  user_id uuid primary key default gen_random_uuid(),
  email text not null unique,
  plan text not null default 'free',            -- free | agent | broker | investor
  credits integer not null default 0,           -- 1 credit = 1 parcel record with owner data
  stripe_customer_id text,
  stripe_subscription_id text,
  renews_at timestamptz,
  auth_user_id uuid,                            -- auth.users.id when signed in via Supabase OAuth
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table profiles add column if not exists auth_user_id uuid;
-- Migrate early OAuth column name if a previous deploy created supabase_user_id (text).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'supabase_user_id'
  ) then
    execute $m$
      update public.profiles
      set auth_user_id = supabase_user_id::uuid
      where auth_user_id is null
        and supabase_user_id is not null
        and supabase_user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    $m$;
  end if;
end $$;
-- v6: bought credits (one-time searches) are tracked apart from the monthly allowance so a renewal never wipes them;
-- subscription state mirrors Stripe.
--   purchased     the part of credits that never expires (one-time searches)
--   cancel_at     set when the customer has cancelled at period end
--   sub_status    Stripe subscription status (active, past_due, ...)
--   synced_at     last time the subscription was read from Stripe
alter table profiles add column if not exists purchased integer not null default 0;
alter table profiles add column if not exists cancel_at timestamptz;
alter table profiles add column if not exists sub_status text;
alter table profiles add column if not exists synced_at timestamptz;
-- Checkouts this account has opened that are not settled yet, so a payment can be credited without a webhook.
alter table profiles add column if not exists pending_checkouts text[] not null default '{}';
create index if not exists profiles_sub_idx on profiles (stripe_subscription_id);
create index if not exists profiles_customer_idx on profiles (stripe_customer_id);
create unique index if not exists profiles_auth_user_id_idx on profiles (auth_user_id) where auth_user_id is not null;

-- Sign-in: a 6-digit code emailed to the address, good for 10 minutes, 5 tries.
create table if not exists login_codes (
  id bigserial primary key,
  email text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists login_codes_email_idx on login_codes (email, created_at desc);

-- A verified sign-in becomes a session token the app keeps (hashed here), good for 90 days.
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user_idx on sessions (user_id);

create table if not exists credit_ledger (
  id bigserial primary key,
  user_id uuid not null references profiles(user_id) on delete cascade,
  delta integer not null,                       -- + bought / refunded, - spent
  reason text not null,
  ref text,                                     -- Stripe event id or search reference
  created_at timestamptz not null default now()
);
-- A Stripe event delivered twice must not credit twice.
create unique index if not exists credit_ledger_ref_unique on credit_ledger (ref) where ref like 'evt_%';
-- v6: the same guarantee for a Checkout session (cs_...), a subscription period (sub:...) and a subscription end (end:...).
create unique index if not exists credit_ledger_ref_billing_unique on credit_ledger (ref) where ref ~ '^(cs_|sub:|end:)';
-- from_purchased: how much of a spend came out of bought credits, so a refund can put it back.
alter table credit_ledger add column if not exists from_purchased integer not null default 0;
-- A refund of the same search (or the same lookup) must land once. If an earlier race wrote
-- two refunds, keep the first, take the extras back off the balance, then create the index.
-- Skipping the index would leave schema_version ahead of the constraint.
do $$
declare
  rec record; u record; rowl record;
  spend_took integer; extra_bought integer; spent_after integer; unspent integer;
  bal integer; pur integer; bought integer; took integer; opening integer;
  new_credits integer; new_purchased integer; ledger_sum integer;
begin
  -- One migration at a time. A second instance waits, then sees the work already done.
  perform pg_advisory_xact_lock(hashtext('landscape_refund_dedupe'));
  for rec in
    select user_id, ref,
           (array_agg(id order by id))[1] as keep_id,
           coalesce(sum(delta), 0) - (array_agg(delta order by id))[1] as extra_delta
    from credit_ledger
    where reason like 'refund%' and ref is not null and ref <> ''
    group by user_id, ref
    having count(*) > 1
  loop
    -- Refund rows did not record from_purchased. Each extra refund restored
    -- least(its amount, the spend's bought-credit share) onto profiles.purchased.
    select coalesce(sum(from_purchased), 0)::integer into spend_took
      from credit_ledger
      where user_id = rec.user_id and ref = rec.ref and delta < 0;
    select coalesce(sum(least(delta, spend_took)), 0)::integer into extra_bought
      from credit_ledger
      where user_id = rec.user_id and ref = rec.ref and reason like 'refund%' and id <> rec.keep_id;
    -- Bought credits the customer already spent are not still in purchased.
    -- Only the extra that is still there comes off.
    select coalesce(sum(from_purchased), 0)::integer into spent_after
      from credit_ledger
      where user_id = rec.user_id and delta < 0
        and id > (
          select max(id) from credit_ledger
          where user_id = rec.user_id and ref = rec.ref and reason like 'refund%' and id <> rec.keep_id
        );
    unspent := greatest(0, extra_bought - spent_after);
    select p.credits, p.purchased into bal, pur from profiles p where p.user_id = rec.user_id for update;
    new_credits := greatest(0, coalesce(bal, 0) - rec.extra_delta);
    new_purchased := least(greatest(0, coalesce(pur, 0) - unspent), new_credits);
    update profiles
      set credits = new_credits, purchased = new_purchased, updated_at = now()
      where user_id = rec.user_id;
    delete from credit_ledger
      where user_id = rec.user_id and ref = rec.ref and reason like 'refund%' and id <> rec.keep_id;
    select coalesce(sum(delta), 0)::integer into ledger_sum from credit_ledger where user_id = rec.user_id;
    -- The extra credits were already used, so the balance stops at zero.
    -- A repair row keeps the ledger equal to that zero balance.
    if ledger_sum < 0 then
      insert into credit_ledger (user_id, delta, reason, ref, from_purchased)
        values (rec.user_id, -ledger_sum, 'balance_repair', '', 0);
    end if;
  end loop;

  -- Schema 9 deleted the extra refund rows and subtracted from_purchased, which
  -- those rows stored as 0, so a paid plan can still show too many bought credits.
  -- Replay the ledger. Starting credits were on the profile first, before any spend,
  -- so they are applied before the rest of the ledger. A later grant would give back
  -- credits the customer already spent.
  for u in select user_id from profiles where plan <> 'free' loop
    select p.credits, p.purchased into new_credits, new_purchased
      from profiles p where p.user_id = u.user_id for update;
    if new_credits is null then continue; end if;
    select coalesce(sum(delta), 0)::integer into ledger_sum from credit_ledger where user_id = u.user_id;
    opening := greatest(0, new_credits - ledger_sum);
    if opening > 0 then
      insert into credit_ledger (user_id, delta, reason, ref, from_purchased)
        values (u.user_id, opening, 'starting_credits', '', opening);
    end if;
    select coalesce(sum(delta), 0)::integer into opening
      from credit_ledger where user_id = u.user_id and reason = 'starting_credits';
    bal := opening;
    pur := opening;
    for rowl in
      select id, delta, reason, ref, from_purchased
      from credit_ledger
      where user_id = u.user_id and reason <> 'starting_credits'
      order by id
    loop
      if rowl.reason like 'pack:%' then
        bal := bal + rowl.delta;
        pur := pur + greatest(rowl.delta, 0);
      elsif rowl.reason like 'refund%' then
        select coalesce(sum(l.from_purchased), 0)::integer into spend_took
          from credit_ledger l
          where l.user_id = u.user_id and l.ref = rowl.ref and l.delta < 0 and l.id < rowl.id;
        if rowl.from_purchased > 0 then
          bought := least(rowl.from_purchased, greatest(rowl.delta, 0));
        else
          bought := least(greatest(rowl.delta, 0), spend_took);
        end if;
        bal := bal + rowl.delta;
        pur := pur + bought;
      elsif rowl.delta < 0 then
        took := least(greatest(rowl.from_purchased, 0), greatest(pur, 0));
        bal := bal + rowl.delta;
        pur := pur - took;
      else
        bal := bal + rowl.delta;
      end if;
      if pur < 0 then pur := 0; end if;
    end loop;
    if pur > new_credits then pur := new_credits; end if;
    if pur < new_purchased or (opening > 0 and pur > new_purchased and pur - new_purchased <= opening) then
      update profiles set purchased = pur, updated_at = now() where user_id = u.user_id;
    end if;
  end loop;

  execute $idx$create unique index if not exists credit_ledger_refund_once on credit_ledger (user_id, ref) where reason like 'refund%' and ref <> ''$idx$;
end $$;

-- A nationwide search is a background job: credits are reserved at start and settled when it finishes.
create table if not exists searches (
  id bigserial primary key,
  user_id uuid not null references profiles(user_id) on delete cascade,
  kind text not null default 'export',
  run_id text,
  dataset_id text,
  status text not null default 'running',       -- running | done | failed
  reserved integer not null default 0,
  records integer not null default 0,
  ref text,
  params jsonb,
  result jsonb,
  notice text,
  created_at timestamptz not null default now()
);
create index if not exists searches_user_status_idx on searches (user_id, status);
-- Regrid rows we have already pulled. A later search of the same parcel or the same filters
-- reads this instead of calling Regrid again. Geometry is not stored.
create table if not exists parcel_cache (
  parcel_id text primary key,
  address_key text,
  source text not null,
  pulled_at date not null,
  source_as_of date,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists parcel_cache_address_idx on parcel_cache (address_key);
-- When a search finishes, one request claims it. updated_at lets a crashed claim be retried.
alter table searches add column if not exists updated_at timestamptz not null default now();

-- Public assessor and listings calls, counted per network address so a new server instance
-- does not reset the limit. Old rows are deleted as new ones are written.
create table if not exists rate_hits (
  id bigserial primary key,
  ip text not null,
  action text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_hits_ip_action_idx on rate_hits (ip, action, created_at desc);
-- Admit a hit only while holding a lock for this network and action, so concurrent servers share one cap.
create or replace function rate_hit(p_ip text, p_action text, p_max integer)
returns table (ok boolean, retry integer) language plpgsql as $$
declare n integer; oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(p_ip || '|' || p_action));
  delete from rate_hits where ip = p_ip and created_at < now() - interval '1 day';
  select count(*)::int, min(created_at) into n, oldest
    from rate_hits
    where ip = p_ip and action = p_action and created_at > now() - interval '10 minutes';
  if coalesce(n, 0) >= p_max then
    return query select false, greatest(1, ceil(extract(epoch from (oldest + interval '10 minutes' - now())))::int);
    return;
  end if;
  insert into rate_hits (ip, action) values (p_ip, p_action);
  return query select true, 0;
end $$;

-- Schema version + small key/value store (budget alerts sent, etc.).
create table if not exists meta (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

-- Every call to the paid records source, with its estimated cost, so budgets and limits can be enforced.
create table if not exists usage_events (
  id bigserial primary key,
  user_id uuid references profiles(user_id) on delete set null,
  kind text not null,                           -- search | preview | lookup | coverage
  job_id bigint,
  records integer not null default 0,
  cost_usd numeric(10,4) not null default 0,    -- estimate: $0.02 per export row, $0.05 per lookup, ~$0.005 per run otherwise
  env text,                                     -- production | preview | development
  created_at timestamptz not null default now()
);
create index if not exists usage_events_created_idx on usage_events (created_at desc);
create index if not exists usage_events_user_day_idx on usage_events (user_id, kind, created_at desc);

-- Reserve Regrid records before the HTTP call. The lock is held only for this
-- function, so two searches cannot both read the same remaining count.
create or replace function claim_regrid_records(p_user uuid, p_want integer, p_limit integer, p_env text)
returns table (id bigint, allowed integer) language plpgsql set search_path = public as $$
declare used integer; take integer; new_id bigint;
begin
  perform pg_advisory_xact_lock(482013);
  select coalesce(sum(records), 0)::int into used from usage_events where kind = 'regrid';
  take := greatest(0, least(p_want, p_limit - used));
  if take <= 0 then return; end if;
  insert into usage_events (user_id, kind, records, cost_usd, env)
    values (p_user, 'regrid', take, 0, p_env)
    returning usage_events.id into new_id;
  return query select new_id, take;
end $$;

-- Take the daily search slot and the in-flight lock before any provider call.
-- Two requests for the same account cannot both pass.
create or replace function begin_nationwide_search(p_user uuid, p_cap integer, p_reserved integer, p_ref text, p_env text, p_since timestamptz)
returns table (search_id bigint, usage_id bigint, blocked text) language plpgsql set search_path = public as $$
declare running integer; today_n integer; sid bigint; uid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('nation:' || p_user::text));
  select count(*)::int into running from searches
    where user_id = p_user and status in ('running', 'settling') and created_at > now() - interval '30 minutes';
  if running >= 1 then
    return query select null::bigint, null::bigint, 'running'::text;
    return;
  end if;
  select count(*)::int into today_n from usage_events
    where user_id = p_user and kind = 'search' and created_at >= p_since;
  if today_n >= p_cap then
    return query select null::bigint, null::bigint, 'daily'::text;
    return;
  end if;
  insert into usage_events (user_id, kind, records, cost_usd, env)
    values (p_user, 'search', 0, 0, p_env) returning id into uid;
  insert into searches (user_id, kind, status, reserved, ref, params)
    values (p_user, 'regrid', 'running', p_reserved, p_ref, jsonb_build_object('usage_id', uid)) returning id into sid;
  return query select sid, uid, null::text;
end $$;

create or replace function begin_lookup(p_user uuid, p_cap integer, p_env text, p_since timestamptz)
returns table (usage_id bigint, blocked text) language plpgsql set search_path = public as $$
declare today_n integer; uid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('nation:' || p_user::text));
  select count(*)::int into today_n from usage_events
    where user_id = p_user and kind = 'lookup' and created_at >= p_since;
  if today_n >= p_cap then
    return query select null::bigint, 'daily'::text;
    return;
  end if;
  insert into usage_events (user_id, kind, records, cost_usd, env)
    values (p_user, 'lookup', 0, 0, p_env) returning id into uid;
  return query select uid, null::text;
end $$;

-- Renamed plans (before v6: starter / pro / max), and credits held before v6 by accounts with no plan were all bought.
update profiles set plan = case plan when 'starter' then 'agent' when 'pro' then 'broker' when 'max' then 'investor' else plan end where plan in ('starter', 'pro', 'max');
update profiles set purchased = credits where plan = 'free' and purchased <> credits;

-- Spend atomically: fails (ok=false) instead of going negative. The monthly allowance is used first, bought credits last.
create or replace function spend_credits(p_user uuid, p_amount integer, p_reason text, p_ref text)
returns table (ok boolean, credits integer) language plpgsql set search_path = public as $$
declare cur integer; pur integer; took integer;
begin
  select p.credits, p.purchased into cur, pur from profiles p where p.user_id = p_user for update;
  if cur is null then return query select false, 0; return; end if;
  if p_amount < 0 or cur < p_amount then return query select false, cur; return; end if;
  took := greatest(0, p_amount - greatest(0, cur - pur));
  update profiles set credits = profiles.credits - p_amount, purchased = greatest(0, profiles.purchased - took), updated_at = now() where user_id = p_user;
  insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values (p_user, -p_amount, p_reason, p_ref, took);
  return query select true, cur - p_amount;
end $$;

-- Add credits. A one-time search ('pack:...') adds bought credits; a refund puts back what the spend took, bought part first.
create or replace function add_credits(p_user uuid, p_amount integer, p_reason text, p_ref text)
returns table (ok boolean, credits integer) language plpgsql set search_path = public as $$
declare bought integer := 0; ledger_id bigint;
begin
  perform 1 from profiles p where p.user_id = p_user for update;
  begin
    insert into credit_ledger (user_id, delta, reason, ref) values (p_user, p_amount, p_reason, p_ref) returning id into ledger_id;
  exception when unique_violation then
    return query select false, (select p.credits from profiles p where p.user_id = p_user); return;
  end;
  if p_reason like 'pack:%' then
    bought := p_amount;
  elsif p_reason like 'refund%' then
    select least(p_amount, coalesce(sum(l.from_purchased), 0))::integer into bought from credit_ledger l where l.user_id = p_user and l.ref = p_ref and l.delta < 0;
  end if;
  update credit_ledger set from_purchased = coalesce(bought, 0) where id = ledger_id;
  update profiles set credits = profiles.credits + p_amount, purchased = profiles.purchased + coalesce(bought, 0), updated_at = now() where user_id = p_user;
  return query select true, (select p.credits from profiles p where p.user_id = p_user);
end $$;

-- Monthly reset for subscribers: the allowance becomes p_amount (no rollover); bought credits are kept on top.
create or replace function set_credits(p_user uuid, p_amount integer, p_reason text, p_ref text)
returns table (ok boolean, credits integer) language plpgsql set search_path = public as $$
declare cur integer; pur integer;
begin
  select p.credits, p.purchased into cur, pur from profiles p where p.user_id = p_user for update;
  if cur is null then return query select false, 0; return; end if;
  begin
    insert into credit_ledger (user_id, delta, reason, ref) values (p_user, p_amount + pur - cur, p_reason, p_ref);
  exception when unique_violation then
    return query select false, cur; return;
  end;
  update profiles set credits = p_amount + pur, updated_at = now() where user_id = p_user;
  return query select true, p_amount + pur;
end $$;

-- Supabase only (the roles below exist there, not on Neon): the public schema is reachable over Supabase's REST API
-- with the public key, so take every table and credit function away from that path. The site's own connection
-- (the postgres role, which owns the tables) is unaffected. Landscape sessions stay in the API's sessions table;
-- the browser only talks to Supabase Auth (OAuth), never to these tables via the Data API.
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
    execute 'revoke execute on all functions in schema public from anon, authenticated, public';
    for r in select tablename from pg_tables where schemaname = 'public' loop
      execute format('alter table public.%I enable row level security', r.tablename);
    end loop;
    -- Defense in depth if grants are ever restored: own-row read on profiles via auth.uid() (never user_metadata).
    -- Sensitive tables (sessions, login_codes, ledgers, …) keep RLS on with no policies = deny for anon/authenticated.
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own') then
      execute $p$
        create policy profiles_select_own on public.profiles
          for select to authenticated
          using ( (select auth.uid()) = auth_user_id )
      $p$;
    end if;
  end if;
end $$;
