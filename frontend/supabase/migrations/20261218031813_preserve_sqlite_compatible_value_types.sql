alter table public.users alter column email_verified drop default;
alter table public.users alter column skills_json drop default;
alter table public.sessions alter column is_admin_session drop default;
alter table public.hindsight_events alter column metadata_json drop default;
alter table public.users
  alter column email_verified type smallint using case when email_verified then 1 else 0 end,
  alter column skills_json type text using skills_json::text;
alter table public.sessions
  alter column is_admin_session type smallint using case when is_admin_session then 1 else 0 end;
alter table public.hindsight_events
  alter column metadata_json type text using metadata_json::text;
alter table public.users alter column email_verified set default 0;
alter table public.users alter column skills_json set default '[]';
alter table public.sessions alter column is_admin_session set default 0;
alter table public.hindsight_events alter column metadata_json set default '{}';
create unique index if not exists admin_totp_secrets_email_lower_uidx on public.admin_totp_secrets (lower(email));
