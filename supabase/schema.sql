-- =====================================================================
-- منصة تحكيم جادة ثون — قاعدة البيانات (Supabase / PostgreSQL)
-- شغّل هذا الملف كاملاً مرة واحدة من: Supabase → SQL Editor → New query
-- يمكن تشغيله مرة أخرى بأمان بعد أي تحديث (لا يحذف البيانات).
-- =====================================================================

-- ---------- الجداول ----------

create table if not exists public.events (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  city          text not null default '',
  event_date    date,
  scale         int  not null default 5 check (scale between 3 and 10),
  status        text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  live_visible  boolean not null default true,
  reveal        int  not null default 0 check (reveal between 0 and 7),
  criteria      jsonb not null default '[]'::jsonb,   -- [{key, label, desc, weight}]
  teams         jsonb not null default '[]'::jsonb,   -- [{id, name}]
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- عدد الفائزين (3 أو 5 أو 7) والكشف التدريجي حتى 7 مراكز
alter table public.events add column if not exists winners_count int not null default 3;
alter table public.events add column if not exists branding jsonb not null default '{}'::jsonb;
alter table public.events add column if not exists program text not null default '';
alter table public.events add column if not exists active boolean;
-- Hackathons that existed before multi-event support stay reachable; new ones are published by default.
update public.events e set active = (e.id = (select current_event from public.settings where id = 1)) where e.active is null;
alter table public.events alter column active set default true;
alter table public.events alter column active set not null;  -- {title, logo, partners[], guide, guide_name, primary, secondary, palette[]}
alter table public.events drop constraint if exists events_winners_count_check;
alter table public.events add constraint events_winners_count_check check (winners_count in (3, 5, 7));
alter table public.events drop constraint if exists events_reveal_check;
alter table public.events add constraint events_reveal_check check (reveal between 0 and 7);

create table if not exists public.judges (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events(id) on delete cascade,
  name       text not null,
  position   int  not null default 0,
  code       text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
create index if not exists judges_event_idx on public.judges(event_id);
alter table public.judges add column if not exists photo text;

create table if not exists public.scores (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  judge_id    uuid references public.judges(id) on delete set null,
  judge_name  text not null,
  team_id     text not null,
  vals        jsonb not null,           -- {criterion_key: 1..scale}
  worthy      boolean not null,
  note        text not null default '',
  updated_at  timestamptz not null default now(),
  constraint scores_one_per_judge_team unique (event_id, judge_id, team_id)
);
create index if not exists scores_event_idx on public.scores(event_id);
-- قفل التقييم بعد حفظه: لا يُعدَّل إلا بعد موافقة المنظّم على طلب المحكّم
alter table public.scores add column if not exists unlocked       boolean not null default false;
alter table public.scores add column if not exists edit_requested boolean not null default false;
alter table public.scores add column if not exists request_note   text not null default '';
alter table public.scores add column if not exists requested_at   timestamptz;

create table if not exists public.settings (
  id             int primary key default 1 check (id = 1),
  current_event  uuid references public.events(id) on delete set null
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.admins (
  email text primary key
);

-- ---------- الصلاحيات ----------

-- Personal access links: one reusable secret link per team member's email. Opening it on any device
-- signs that device in (anonymous session) as that email, with exactly the grants that email holds.
-- Renewing the link signs every device out. Main organizers sign in with their email only.
create table if not exists public.access_links (
  email      text primary key check (email = lower(email) and position('@' in email) > 1),
  token      text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
create table if not exists public.access_sessions (
  user_id    uuid primary key,
  email      text not null references public.access_links(email) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.access_links    enable row level security;
alter table public.access_sessions enable row level security;

-- The email verified by Supabase Auth. Only a confirmed email counts, so an account opened with someone else's address grants nothing.
create or replace function public.real_email()
returns text language sql stable security definer set search_path = public, auth as $$
  select coalesce((select lower(u.email) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null), '')
$$;
-- The email whose grants apply: the verified one, or the one bound to this device by an access link.
create or replace function public.my_email()
returns text language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(public.real_email(), ''), (select s.email from public.access_sessions s where s.user_id = auth.uid()), '')
$$;

alter table public.admins add column if not exists created_at timestamptz not null default now();

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.real_email() <> '' and exists (select 1 from public.admins where lower(email) = public.real_email());
$$;

-- Main organizers manage each other. Nobody can remove themselves, so there is always at least one.
create or replace function public.add_super_admin(p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  if exists (select 1 from public.admins where lower(email) = e) then raise exception 'duplicate'; end if;
  insert into public.admins(email) values (e);
end $$;

create or replace function public.remove_super_admin(p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if e = public.real_email() then raise exception 'cannot remove yourself'; end if;
  delete from public.admins where lower(email) = e;
end $$;
revoke all on function public.add_super_admin(text) from public, anon;
revoke all on function public.remove_super_admin(text) from public, anon;
grant execute on function public.add_super_admin(text) to authenticated;
grant execute on function public.remove_super_admin(text) to authenticated;

-- The main organizer gets (or renews) a team member's personal link.
create or replace function public.access_link(p_email text, p_renew boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); t text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  if p_renew then delete from public.access_links where email = e; end if;   -- cascades: every device signed out
  insert into public.access_links(email) values (e) on conflict (email) do nothing;
  select token into t from public.access_links where email = e;
  return t;
end $$;

-- Opening a link: binds this (anonymous) session to the link's email. Returns the email, or null for an unknown link.
create or replace function public.claim_access(p_token text)
returns text language plpgsql security definer set search_path = public, auth as $$
declare e text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if public.real_email() <> '' then raise exception 'already signed in with email'; end if;
  select email into e from public.access_links where token = lower(trim(coalesce(p_token, '')));
  if e is null then return null; end if;
  insert into public.access_sessions(user_id, email) values (auth.uid(), e)
    on conflict (user_id) do update set email = excluded.email, created_at = now();
  return e;
end $$;
-- The main organizer creates a team member's account with a starting password (or resets it).
-- The account counts as confirmed; the member can change the password later from the admin bar.
create or replace function public.set_staff_password(p_email text, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare e text := lower(trim(coalesce(p_email, ''))); uid uuid;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'password too short'; end if;
  select id into uid from auth.users where lower(email) = e and coalesce(is_anonymous, false) = false limit 1;
  if uid is null then
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
            extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
  else
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
                          email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
    where id = uid;
  end if;
  insert into auth.identities (id, user_id, identity_data, provider, provider_id, created_at, updated_at)
  select gen_random_uuid(), uid, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', uid::text, now(), now()
  where not exists (select 1 from auth.identities where user_id = uid and provider = 'email');
end $$;
revoke all on function public.set_staff_password(text, text) from public, anon;
grant execute on function public.set_staff_password(text, text) to authenticated;
revoke all on function public.access_link(text, boolean) from public, anon;
revoke all on function public.claim_access(text) from public, anon;
grant execute on function public.access_link(text, boolean) to authenticated;
grant execute on function public.claim_access(text) to authenticated;

-- Access for team members, granted by the main organizer:
--   role 'admin'  = secondary admin (manages), role 'viewer' = view only
--   scope: one hackathon (event_admins) or a whole program, i.e. every hackathon whose program matches (program_access)
create table if not exists public.event_admins (
  event_id   uuid not null references public.events(id) on delete cascade,
  email      text not null check (email = lower(email) and position('@' in email) > 1),
  created_at timestamptz not null default now(),
  primary key (event_id, email)
);
alter table public.event_admins add column if not exists role text not null default 'admin';
alter table public.event_admins drop constraint if exists event_admins_role_check;
alter table public.event_admins add constraint event_admins_role_check check (role in ('admin', 'viewer'));

create table if not exists public.program_access (
  program    text not null check (length(trim(program)) > 0),
  email      text not null check (email = lower(email) and position('@' in email) > 1),
  role       text not null default 'viewer' check (role in ('admin', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (program, email)
);

-- 'super' | 'admin' | 'viewer' | null — the strongest grant wins
create or replace function public.access_role(p_event_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when public.is_admin() then 'super'
    else (
      select case when bool_or(r = 'admin') then 'admin' when count(*) > 0 then 'viewer' end
      from (
        select role as r from public.event_admins where event_id = p_event_id and email = public.my_email()
        union all
        select pa.role from public.program_access pa join public.events e on e.id = p_event_id
        where e.program <> '' and lower(trim(pa.program)) = lower(trim(e.program)) and pa.email = public.my_email()
      ) g)
  end;
$$;

create or replace function public.can_manage(p_event_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public.access_role(p_event_id) in ('super', 'admin'), false) $$;

create or replace function public.can_view(p_event_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select public.access_role(p_event_id) is not null $$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public
as $$
  select public.is_admin()
    or exists (select 1 from public.event_admins where email = public.my_email())
    or exists (select 1 from public.program_access where email = public.my_email());
$$;

-- May upload logos/photos: the main organizer or anyone holding an admin grant
create or replace function public.can_upload()
returns boolean language sql stable security definer set search_path = public
as $$
  select public.is_admin()
    or exists (select 1 from public.event_admins where email = public.my_email() and role = 'admin')
    or exists (select 1 from public.program_access where email = public.my_email() and role = 'admin');
$$;

create or replace function public.my_access()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'super', public.is_admin(),
    'email', public.my_email(),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'role', r.role))
                        from public.events e cross join lateral (select public.access_role(e.id) as role) r
                        where r.role in ('admin', 'viewer')), '[]'::jsonb));
$$;

-- Only the main organizer may move a hackathon between programs (it changes who can access it).
create or replace function public.guard_program_change()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.program is distinct from old.program and not public.is_admin() then
    raise exception 'program_change_not_allowed';
  end if;
  return new;
end;
$$;
drop trigger if exists events_guard_program on public.events;
create trigger events_guard_program before update on public.events for each row execute function public.guard_program_change();

-- Judges list for view-only members: names and photos, never the private scoring links
create or replace function public.event_judges(p_event_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when public.can_view(p_event_id) then coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'position', position, 'photo', photo) order by position)
    from public.judges where event_id = p_event_id), '[]'::jsonb) else '[]'::jsonb end;
$$;

alter table public.events   enable row level security;
alter table public.event_admins enable row level security;
alter table public.program_access enable row level security;
alter table public.judges   enable row level security;
alter table public.scores   enable row level security;
alter table public.settings enable row level security;
alter table public.admins   enable row level security;

drop policy if exists admin_all on public.events;
create policy admin_all on public.events   for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.judges;
create policy admin_all on public.judges   for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.scores;
create policy admin_all on public.scores   for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.settings;
create policy admin_all on public.settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists event_admin_read on public.events;
create policy event_admin_read on public.events for select to authenticated using (public.can_view(id));
drop policy if exists event_admin_update on public.events;
create policy event_admin_update on public.events for update to authenticated using (public.can_manage(id)) with check (public.can_manage(id));
drop policy if exists event_admin_all on public.judges;
create policy event_admin_all on public.judges for all to authenticated using (public.can_manage(event_id)) with check (public.can_manage(event_id));
drop policy if exists event_admin_scores on public.scores;
create policy event_admin_scores on public.scores for select to authenticated using (public.can_view(event_id));
drop policy if exists event_admin_scores_upd on public.scores;
create policy event_admin_scores_upd on public.scores for update to authenticated using (public.can_manage(event_id)) with check (public.can_manage(event_id));
drop policy if exists event_admin_settings on public.settings;
create policy event_admin_settings on public.settings for select to authenticated using (public.is_staff());
drop policy if exists admin_all on public.event_admins;
create policy admin_all on public.event_admins for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists own_read on public.event_admins;
create policy own_read on public.event_admins for select to authenticated using (email = public.my_email() or public.can_manage(event_id));
drop policy if exists admin_all on public.program_access;
create policy admin_all on public.program_access for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists own_read on public.program_access;
create policy own_read on public.program_access for select to authenticated using (email = public.my_email());
drop policy if exists admin_read on public.admins;
create policy admin_read on public.admins  for select to authenticated using (public.is_admin());
-- لا توجد سياسات للزوار (anon): لا يقرؤون الجداول مباشرة، بل عبر الدوال أدناه فقط.

-- ---------- حساب النتائج ----------
-- يعيد الترتيب كاملاً للمنظّمين، أو عندما يكون الترتيب ظاهراً للجمهور.
-- أسماء الفائزين لا تظهر للجمهور إلا بعد كشف كل مركز.

create or replace function public.event_results(p_event_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  e events;
  admin_view boolean := public.can_view(p_event_id);
  full_access boolean;
  res jsonb;
begin
  select * into e from events where id = p_event_id;
  if not found then return null; end if;
  if not admin_view and not e.active and p_event_id is distinct from (select current_event from settings where id = 1) then
    return null;
  end if;
  full_access := admin_view or e.live_visible or e.reveal >= e.winners_count;

  res := (
    with crit as (
      select c ->> 'key' as key, coalesce((c ->> 'weight')::numeric, 0) as weight
      from jsonb_array_elements(e.criteria) c
    ),
    tms as (
      select t ->> 'id' as id, t ->> 'name' as name, x.ord
      from jsonb_array_elements(e.teams) with ordinality as x(t, ord)
    ),
    complete as (
      select s.*, coalesce(s.judge_id::text, 'n:' || s.judge_name) as judge_key
      from scores s
      where s.event_id = e.id
        and s.team_id in (select id from tms)
        and not exists (select 1 from crit where not (s.vals ? crit.key))
    ),
    vals as (
      select s.id as sid, s.judge_key, s.team_id, crit.key, (s.vals ->> crit.key)::numeric as v
      from complete s cross join crit
    ),
    jstat as (
      select judge_key, avg(v) as m, coalesce(nullif(stddev_pop(v), 0), 1) as sd
      from vals group by judge_key
    ),
    evalz as (
      select v.sid, v.team_id, (avg(v.v) - j.m) / j.sd as z, sum(v.v) as total
      from vals v join jstat j using (judge_key)
      group by v.sid, v.team_id, j.m, j.sd
    ),
    per as (
      select team_id, key, avg(v) as a from vals group by team_id, key
    ),
    agg as (
      select t.id, t.name, t.ord,
        (select count(*) from complete c where c.team_id = t.id) as n,
        (select count(*) from complete c where c.team_id = t.id and c.worthy) as yes,
        (select coalesce(max(total) - min(total), 0) from evalz z where z.team_id = t.id) as spread,
        (select avg(z) from evalz z where z.team_id = t.id) as z,
        (select jsonb_object_agg(key, round(a, 3)) from per p where p.team_id = t.id) as per,
        (select round(sum(p.a / e.scale * c.weight) / nullif((select sum(weight) from crit), 0) * 100, 1)
           from per p join crit c on c.key = p.key where p.team_id = t.id) as score
      from tms t
    ),
    ranked as (
      select a.*,
        rank() over (order by score desc nulls last, yes desc, spread asc) as rk,
        row_number() over (order by z desc nulls last, score desc nulls last) as zr
      from agg a where n > 0
    ),
    placed as (
      select r.*, row_number() over (order by rk, ord) as place from ranked r
    ),
    jprog as (
      select x.name, x.cnt, x.ord, x.photo from (
        select jd.name, (select count(*) from complete c where c.judge_id = jd.id) as cnt, jd.position as ord, jd.photo
        from judges jd where jd.event_id = e.id
        union all
        select c.judge_name, count(*), 100000, null::text
        from complete c
        where c.judge_id is null or c.judge_id not in (select id from judges where event_id = e.id)
        group by c.judge_name
      ) x
    )
    select jsonb_build_object(
      'received', (select count(*) from complete),
      'expected', jsonb_array_length(e.teams) * greatest(
                    (select count(*) from judges where event_id = e.id),
                    (select count(distinct judge_key) from complete)),
      'judges', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'count', cnt, 'photo', photo) order by ord, name) from jprog), '[]'::jsonb),
      'rows', case when full_access then coalesce((
                 select jsonb_agg(jsonb_build_object(
                   'id', id, 'name', name, 'rank', rk, 'score', score, 'per', coalesce(per, '{}'::jsonb),
                   'yes', yes, 'n', n, 'spread', spread, 'z_rank', zr) order by rk, ord)
                 from ranked), '[]'::jsonb) else null end,
      'unscored', case when full_access then coalesce((
                 select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by ord)
                 from agg where n = 0), '[]'::jsonb) else null end,
      'winners', coalesce((
                 select jsonb_agg(
                   case when admin_view or e.reveal >= e.winners_count + 1 - w.place
                     then jsonb_build_object('place', w.place, 'id', w.id, 'name', w.name, 'score', w.score, 'yes', w.yes, 'n', w.n)
                     else jsonb_build_object('place', w.place, 'hidden', true) end
                   order by w.place)
                 from placed w where w.place <= e.winners_count), '[]'::jsonb),
      'scored_count', (select count(*) from ranked)
    )
  );
  return res;
end;
$$;

-- ---------- ما يراه الجمهور ----------

drop function if exists public.public_state();
create or replace function public.public_state(p_event_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare e events; cur uuid := (select current_event from settings where id = 1);
begin
  if p_event_id is null then
    select * into e from events where id = cur;
  else
    select * into e from events where id = p_event_id and (active or id = cur or public.can_view(id));
  end if;
  if not found then return jsonb_build_object('event', null); end if;
  return jsonb_build_object(
    'event', jsonb_build_object(
      'id', e.id, 'name', e.name, 'city', e.city, 'event_date', e.event_date, 'scale', e.scale,
      'status', e.status, 'live_visible', e.live_visible, 'reveal', e.reveal, 'winners_count', e.winners_count, 'branding', e.branding,
      'criteria', e.criteria, 'teams', e.teams,
      'judges', coalesce((select jsonb_agg(name order by position, name) from judges where event_id = e.id), '[]'::jsonb)
    ),
    'results', public.event_results(e.id)
  );
end;
$$;

-- ---------- صفحة المحكّم (بالرمز الخاص في رابطه) ----------

create or replace function public.judge_session(p_code text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare j judges; e events;
begin
  select * into j from judges where code = p_code;
  if not found then return null; end if;
  select * into e from events where id = j.event_id;
  return jsonb_build_object(
    'judge', jsonb_build_object('id', j.id, 'name', j.name, 'photo', j.photo),
    'event', jsonb_build_object(
      'id', e.id, 'name', e.name, 'city', e.city, 'event_date', e.event_date, 'scale', e.scale,
      'status', e.status, 'criteria', e.criteria, 'teams', e.teams, 'branding', e.branding),
    'scores', coalesce((
      select jsonb_object_agg(team_id, jsonb_build_object('v', vals, 'worthy', worthy, 'note', note, 'at', updated_at,
               'unlocked', unlocked, 'requested', edit_requested))
      from scores where judge_id = j.id), '{}'::jsonb)
  );
end;
$$;

create or replace function public.submit_score(
  p_code text, p_team_id text, p_vals jsonb, p_worthy boolean, p_note text default ''
)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  j judges; e events; c jsonb; k text; v numeric; clean jsonb := '{}'::jsonb; prev scores;
begin
  select * into j from judges where code = p_code;
  if not found then raise exception 'invalid_code'; end if;
  select * into e from events where id = j.event_id;
  if e.status <> 'open' then raise exception 'not_open'; end if;
  select * into prev from scores where event_id = e.id and judge_id = j.id and team_id = p_team_id;
  if found and not prev.unlocked then raise exception 'locked'; end if;
  if not exists (select 1 from jsonb_array_elements(e.teams) t where t ->> 'id' = p_team_id) then
    raise exception 'bad_team';
  end if;
  if p_worthy is null then raise exception 'bad_worthy'; end if;
  for c in select * from jsonb_array_elements(e.criteria) loop
    k := c ->> 'key';
    begin
      v := (p_vals ->> k)::numeric;
    exception when others then
      raise exception 'bad_value';
    end;
    if v is null or v <> trunc(v) or v < 1 or v > e.scale then raise exception 'bad_value'; end if;
    clean := clean || jsonb_build_object(k, v::int);
  end loop;
  insert into scores (event_id, judge_id, judge_name, team_id, vals, worthy, note, updated_at)
  values (e.id, j.id, j.name, p_team_id, clean, p_worthy, left(coalesce(p_note, ''), 1000), now())
  on conflict (event_id, judge_id, team_id) do update
    set vals = excluded.vals, worthy = excluded.worthy, note = excluded.note,
        judge_name = excluded.judge_name, updated_at = now(),
        unlocked = false, edit_requested = false, request_note = '', requested_at = null;
  return jsonb_build_object('ok', true, 'at', now());
end;
$$;

create or replace function public.request_edit(p_code text, p_team_id text, p_note text default '')
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare j judges; e events; n int;
begin
  select * into j from judges where code = p_code;
  if not found then raise exception 'invalid_code'; end if;
  select * into e from events where id = j.event_id;
  if e.status <> 'open' then raise exception 'not_open'; end if;
  update scores set edit_requested = true, requested_at = now(), request_note = left(coalesce(p_note, ''), 300)
   where event_id = e.id and judge_id = j.id and team_id = p_team_id and not unlocked;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'nothing_to_unlock'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.event_results(uuid) from public;
revoke all on function public.public_state(uuid) from public;
revoke all on function public.judge_session(text) from public;
revoke all on function public.submit_score(text, text, jsonb, boolean, text) from public;
revoke all on function public.is_admin() from public;
revoke all on function public.request_edit(text, text, text) from public;
grant execute on function public.event_results(uuid) to anon, authenticated;
grant execute on function public.public_state(uuid) to anon, authenticated;

-- Admin dashboard: one row of counts per hackathon
create or replace function public.admin_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_staff() then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id,
      'teams', jsonb_array_length(e.teams),
      'judges', (select count(*) from judges j where j.event_id = e.id),
      'scores', (select count(*) from scores s where s.event_id = e.id
                   and s.team_id in (select t ->> 'id' from jsonb_array_elements(e.teams) t)
                   and (s.judge_id is null or s.judge_id in (select id from judges where event_id = e.id))),
      'requests', (select count(*) from scores s where s.event_id = e.id and s.edit_requested),
      'last_score', (select max(updated_at) from scores s where s.event_id = e.id)))
    from events e where public.can_view(e.id)), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_overview() from public;
grant execute on function public.admin_overview() to authenticated;
revoke all on function public.can_manage(uuid) from public;
revoke all on function public.can_view(uuid) from public;
revoke all on function public.access_role(uuid) from public;
revoke all on function public.can_upload() from public;
revoke all on function public.event_judges(uuid) from public;
grant execute on function public.can_view(uuid) to anon, authenticated;
grant execute on function public.access_role(uuid) to anon, authenticated;
grant execute on function public.can_upload() to anon, authenticated;
grant execute on function public.my_email() to anon, authenticated;
grant execute on function public.real_email() to anon, authenticated;
grant execute on function public.event_judges(uuid) to authenticated;
revoke all on function public.is_staff() from public;
revoke all on function public.my_access() from public;
grant execute on function public.can_manage(uuid) to anon, authenticated;
grant execute on function public.is_staff() to anon, authenticated;
grant execute on function public.my_access() to authenticated;
grant execute on function public.judge_session(text) to anon, authenticated;
grant execute on function public.submit_score(text, text, jsonb, boolean, text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.request_edit(text, text, text) to anon, authenticated;

-- ---------- شعارات المشاريع (Supabase Storage) ----------
-- مجلد عام للقراءة؛ الرفع والتعديل والحذف للمنظّمين فقط.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists logos_admin_select on storage.objects;
create policy logos_admin_select on storage.objects for select to authenticated using (bucket_id = 'logos' and public.can_upload());
drop policy if exists logos_admin_insert on storage.objects;
create policy logos_admin_insert on storage.objects for insert to authenticated with check (bucket_id = 'logos' and public.can_upload());
drop policy if exists logos_admin_update on storage.objects;
create policy logos_admin_update on storage.objects for update to authenticated using (bucket_id = 'logos' and public.can_upload()) with check (bucket_id = 'logos' and public.can_upload());
drop policy if exists logos_admin_delete on storage.objects;
create policy logos_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'logos' and public.can_upload());
