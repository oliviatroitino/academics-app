-- Academics sync: database setup. Paste into Supabase → SQL Editor → Run.
-- Safe to run again (it replaces the functions, keeps the data).
--
-- Each person's synced data is one row ("vault"), encrypted on their devices
-- with a key derived from their Blackboard password: the server can't read it.
--   id        sha256 of the person's Blackboard site + user id (hex): finds the row
--             without storing who it belongs to.
--   verifier  sha256 of a token derived alongside the key (hex): only devices
--             that know the password can read, change or delete the row.
--   data      the encrypted data (base64), at most ~1 MB.
--   version   goes up by one on every change; a write based on an older version
--             is refused (CONFLICT), so the device merges first and tries again.
--
-- The table itself is closed to the app's public key: everything goes through
-- the three functions below, which check the token.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.sync_vaults (
  id         text primary key check (id ~ '^[0-9a-f]{64}$'),
  verifier   text not null check (verifier ~ '^[0-9a-f]{64}$'),
  data       text not null check (length(data) <= 1500000),
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.sync_vaults enable row level security;
revoke all on table public.sync_vaults from anon, authenticated;

-- sha256 of a hex token, as hex.
create or replace function public.sync_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(decode(p_token, 'hex'), 'sha256'), 'hex');
$$;

-- Read your vault: (data, version), or no row if there's none yet.
-- Errors: WRONG_KEY (the row exists but the token doesn't match).
create or replace function public.sync_get(p_id text, p_token text)
returns table (data text, version bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_id;
  if not found then
    return;
  end if;
  if v.verifier <> public.sync_hash(p_token) then
    raise exception 'WRONG_KEY';
  end if;
  return query select v.data, v.version;
end;
$$;

-- Save your vault. p_base_version: the version the data was merged from
-- (0 when there was none). Returns the new version.
-- Errors: WRONG_KEY, CONFLICT (someone saved in between: read, merge, retry).
create or replace function public.sync_put(
  p_id text, p_token text, p_data text, p_base_version bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  insert into public.sync_vaults (id, verifier, data)
  values (p_id, public.sync_hash(p_token), p_data)
  on conflict (id) do nothing;
  if found then
    return 1;
  end if;

  select * into v from public.sync_vaults where id = p_id for update;
  if v.verifier <> public.sync_hash(p_token) then
    raise exception 'WRONG_KEY';
  end if;
  if v.version <> p_base_version then
    raise exception 'CONFLICT';
  end if;
  update public.sync_vaults
     set data = p_data, version = v.version + 1, updated_at = now()
   where id = p_id;
  return v.version + 1;
end;
$$;

-- After a password change: a device that still has the old token saves the
-- data re-encrypted with the new key and switches the row to the new token.
create or replace function public.sync_rekey(
  p_id text, p_old_token text, p_new_token text, p_data text, p_base_version bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_id for update;
  if not found or v.verifier <> public.sync_hash(p_old_token) then
    raise exception 'WRONG_KEY';
  end if;
  if v.version <> p_base_version then
    raise exception 'CONFLICT';
  end if;
  update public.sync_vaults
     set verifier = public.sync_hash(p_new_token), data = p_data,
         version = v.version + 1, updated_at = now()
   where id = p_id;
  return v.version + 1;
end;
$$;

-- Delete your vault (Settings → Sync → Delete synced data). Returns true if
-- there was one. Errors: WRONG_KEY.
create or replace function public.sync_delete(p_id text, p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_id for update;
  if not found then
    return false;
  end if;
  if v.verifier <> public.sync_hash(p_token) then
    raise exception 'WRONG_KEY';
  end if;
  delete from public.sync_vaults where id = p_id;
  return true;
end;
$$;

revoke all on function public.sync_hash(text) from public, anon, authenticated;
revoke all on function public.sync_get(text, text) from public;
revoke all on function public.sync_put(text, text, text, bigint) from public;
revoke all on function public.sync_rekey(text, text, text, text, bigint) from public;
grant execute on function public.sync_get(text, text) to anon;
grant execute on function public.sync_put(text, text, text, bigint) to anon;
grant execute on function public.sync_rekey(text, text, text, text, bigint) to anon;
revoke all on function public.sync_delete(text, text) from public;
grant execute on function public.sync_delete(text, text) to anon;
