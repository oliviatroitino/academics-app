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

-- When each vault was made (for the limit on new vaults per hour below).
alter table public.sync_vaults add column if not exists created_at timestamptz not null default now();
create index if not exists sync_vaults_created_at on public.sync_vaults (created_at);

-- The app's key is public, so anyone could make vaults and files. Two limits
-- keep the database from filling up (which would stop sync for everyone):
--   - 400 MB in all (the free plan has 500 MB): no new vaults or files above it;
--   - at most 200 new vaults an hour.
-- Errors: SERVER_FULL (the app shows it and tries again later).
create or replace function public.sync_server_full(p_new_vault boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.pg_total_relation_size('public.sync_vaults')
           + coalesce(pg_catalog.pg_total_relation_size(pg_catalog.to_regclass('public.sync_files')), 0)
           > 400 * 1024 * 1024
      or (p_new_vault and (select count(*) from public.sync_vaults
                           where created_at > now() - interval '1 hour') >= 200);
$$;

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
  if not exists (select 1 from public.sync_vaults where id = p_id)
     and public.sync_server_full(true) then
    raise exception 'SERVER_FULL';
  end if;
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
revoke all on function public.sync_server_full(boolean) from public, anon, authenticated;
-- Supabase also grants every new function to "authenticated" directly: the
-- app doesn't use accounts, so only "anon" gets them.
revoke all on function public.sync_get(text, text) from public, authenticated;
revoke all on function public.sync_put(text, text, text, bigint) from public, authenticated;
revoke all on function public.sync_rekey(text, text, text, text, bigint) from public, authenticated;
grant execute on function public.sync_get(text, text) to anon;
grant execute on function public.sync_put(text, text, text, bigint) to anon;
grant execute on function public.sync_rekey(text, text, text, text, bigint) to anon;
revoke all on function public.sync_delete(text, text) from public, authenticated;
grant execute on function public.sync_delete(text, text) to anon;


-- Files you attach to a topic (the paperclip), at most 10 MB each and
-- 100 MB per person. Each file
-- is encrypted on your device with its own random key, which travels only
-- inside your (encrypted) vault: the server can't read the files either.
-- Deleting the vault deletes its files.
create table if not exists public.sync_files (
  vault_id   text not null references public.sync_vaults (id) on delete cascade,
  file_id    text not null check (file_id ~ '^[0-9a-f]{32}$'),
  data       text not null check (length(data) <= 14000000),
  created_at timestamptz not null default now(),
  primary key (vault_id, file_id)
);

alter table public.sync_files enable row level security;
revoke all on table public.sync_files from anon, authenticated;

-- Checks the token against the vault. Errors: NO_VAULT, WRONG_KEY.
create or replace function public.sync_check(p_id text, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_id;
  if not found then
    raise exception 'NO_VAULT';
  end if;
  if v.verifier <> public.sync_hash(p_token) then
    raise exception 'WRONG_KEY';
  end if;
end;
$$;

-- Save a file. Errors: NO_VAULT, WRONG_KEY, FULL (over 100 MB in all).
create or replace function public.sync_file_put(p_id text, p_token text, p_file_id text, p_data text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_check(p_id, p_token);
  if public.sync_server_full(false) then
    raise exception 'SERVER_FULL';
  end if;
  if (select coalesce(sum(length(data)), 0) from public.sync_files where vault_id = p_id and file_id <> p_file_id)
     + length(p_data) > 140000000 then
    raise exception 'FULL';
  end if;
  insert into public.sync_files (vault_id, file_id, data)
  values (p_id, p_file_id, p_data)
  on conflict (vault_id, file_id) do update set data = excluded.data, created_at = now();
end;
$$;

-- Read a file: its data, or null if it isn't there. Errors: NO_VAULT, WRONG_KEY.
create or replace function public.sync_file_get(p_id text, p_token text, p_file_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_check(p_id, p_token);
  return (select data from public.sync_files where vault_id = p_id and file_id = p_file_id);
end;
$$;

-- Delete a file; true if it was there. Errors: NO_VAULT, WRONG_KEY.
create or replace function public.sync_file_delete(p_id text, p_token text, p_file_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_check(p_id, p_token);
  delete from public.sync_files where vault_id = p_id and file_id = p_file_id;
  return found;
end;
$$;

revoke all on function public.sync_check(text, text) from public, anon, authenticated;
revoke all on function public.sync_file_put(text, text, text, text) from public, authenticated;
revoke all on function public.sync_file_get(text, text, text) from public, authenticated;
revoke all on function public.sync_file_delete(text, text, text) from public, authenticated;
grant execute on function public.sync_file_put(text, text, text, text) to anon;
grant execute on function public.sync_file_get(text, text, text) to anon;
grant execute on function public.sync_file_delete(text, text, text) to anon;


-- Moving a vault to a new id (v0.23.0 on). A vault's id now comes from the
-- key made from your password, so nobody without it can find or take your
-- vault. Used when a vault moves from its old id (from the Blackboard site
-- and user id), and after a password change (new key, new id). Its files go
-- with it, and the old row is deleted, all in one step.
-- Errors: WRONG_KEY (old token), CONFLICT (version changed, or a vault is
-- already there: read again; the app then merges the two with sync_absorb).
create or replace function public.sync_move(
  p_old_id text, p_old_token text, p_new_id text, p_new_token text, p_data text, p_base_version bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_old_id for update;
  if not found or v.verifier <> public.sync_hash(p_old_token) then
    raise exception 'WRONG_KEY';
  end if;
  if v.version <> p_base_version or exists (select 1 from public.sync_vaults where id = p_new_id) then
    raise exception 'CONFLICT';
  end if;
  insert into public.sync_vaults (id, verifier, data, version)
  values (p_new_id, public.sync_hash(p_new_token), p_data, v.version + 1);
  update public.sync_files set vault_id = p_new_id where vault_id = p_old_id;
  delete from public.sync_vaults where id = p_old_id;
  return v.version + 1;
end;
$$;

-- When both an old vault and the new one exist (a device on an older version
-- kept writing to the old id): after the app merged the old data into the
-- new vault, this moves the old vault's files over and deletes it.
-- Errors: WRONG_KEY (either token).
create or replace function public.sync_absorb(p_old_id text, p_old_token text, p_new_id text, p_new_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.sync_vaults;
begin
  select * into v from public.sync_vaults where id = p_old_id for update;
  if not found or v.verifier <> public.sync_hash(p_old_token) then
    raise exception 'WRONG_KEY';
  end if;
  perform public.sync_check(p_new_id, p_new_token);
  update public.sync_files set vault_id = p_new_id
   where vault_id = p_old_id
     and file_id not in (select file_id from public.sync_files where vault_id = p_new_id);
  delete from public.sync_vaults where id = p_old_id;
end;
$$;

revoke all on function public.sync_move(text, text, text, text, text, bigint) from public, authenticated;
revoke all on function public.sync_absorb(text, text, text, text) from public, authenticated;
grant execute on function public.sync_move(text, text, text, text, text, bigint) to anon;
grant execute on function public.sync_absorb(text, text, text, text) to anon;
