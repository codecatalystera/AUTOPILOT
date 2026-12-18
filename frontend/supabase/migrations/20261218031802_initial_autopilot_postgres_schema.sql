create table if not exists public.users (
  id text primary key, email text not null, password_hash text,
  email_verified boolean not null default false,
  full_name text not null default '', avatar_url text not null default '',
  github_username text not null default '', skills_json jsonb not null default '[]'::jsonb,
  team_name text not null default '', developer_role text not null default '',
  project_details text not null default '', role text not null default 'user',
  admin_tier text, status text not null default 'active',
  primary_provider text not null default 'email', created_at timestamptz not null,
  last_login_at timestamptz, updated_at timestamptz not null
);
create unique index if not exists users_email_lower_uidx on public.users (lower(email));
create table if not exists public.oauth_accounts (
  id text primary key, user_id text not null references public.users(id) on delete cascade,
  provider text not null, provider_user_id text not null, provider_email text not null default '',
  access_token_enc text, refresh_token_enc text, scope text not null default '',
  created_at timestamptz not null, unique(provider, provider_user_id), unique(user_id, provider)
);
create table if not exists public.sessions (
  id text primary key, token_hash text not null unique,
  user_id text not null references public.users(id) on delete cascade,
  is_admin_session boolean not null default false, admin_tier text,
  verified_via text not null default 'email', ip_address text not null default '',
  user_agent text not null default '', created_at timestamptz not null,
  expires_at timestamptz not null, last_active_at timestamptz not null, revoked_at timestamptz
);
create table if not exists public.email_verifications (
  id text primary key, user_id text not null references public.users(id) on delete cascade,
  token_hash text not null unique, expires_at timestamptz not null, used_at timestamptz,
  created_at timestamptz not null
);
create table if not exists public.password_resets (
  id text primary key, user_id text not null references public.users(id) on delete cascade,
  token_hash text not null unique, expires_at timestamptz not null, used_at timestamptz,
  created_at timestamptz not null
);
create table if not exists public.github_repo_connections (
  id text primary key, user_id text not null references public.users(id) on delete cascade,
  github_login text not null, repo_full_name text not null, repo_id text not null,
  permissions_scope text not null default 'public_repo', token_enc text,
  connected_at timestamptz not null, revoked_at timestamptz, unique(user_id, repo_full_name)
);
create table if not exists public.hindsight_events (
  id text primary key, user_id text, project_id text not null default 'proj-core',
  operation text not null, status text not null, latency_ms integer not null default 0,
  memory_id text, error_message text, metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null
);
create table if not exists public.ai_request_logs (
  id text primary key, user_id text, endpoint text not null,
  provider text not null default 'groq', model text not null default '',
  status text not null, http_status integer not null default 200,
  latency_ms integer not null default 0, prompt_tokens integer, completion_tokens integer,
  error_code text, error_message text, created_at timestamptz not null
);
create table if not exists public.feedback_submissions (
  id text primary key, user_id text, user_email text not null default 'anonymous',
  rating integer not null, category text not null default 'Suggestion',
  message text not null, status text not null default 'open', admin_notes text not null default '',
  reviewed_by text, created_at timestamptz not null, updated_at timestamptz not null
);
create table if not exists public.admin_audit_logs (
  id text primary key, admin_email text not null, admin_role text not null,
  action text not null, target_type text not null default 'system',
  target_id text not null default '', result text not null default 'success',
  details text not null default '', ip_address text not null default '',
  created_at timestamptz not null
);
create table if not exists public.admin_totp_secrets (
  email text primary key, totp_secret text not null, updated_at timestamptz not null
);
create table if not exists public.system_auth_state (
  singleton_key text primary key default 'primary' check (singleton_key = 'primary'),
  team_code_salt text not null, team_code_hash text not null,
  team_code_updated_at timestamptz not null, totp_secret text not null,
  updated_at timestamptz not null default now()
);
create index if not exists oauth_accounts_user_id_idx on public.oauth_accounts(user_id);
create index if not exists sessions_user_id_idx on public.sessions(user_id);
create index if not exists sessions_expires_at_idx on public.sessions(expires_at);
create index if not exists email_verifications_user_id_idx on public.email_verifications(user_id);
create index if not exists password_resets_user_id_idx on public.password_resets(user_id);
create index if not exists github_repo_connections_user_id_idx on public.github_repo_connections(user_id);
create index if not exists hindsight_events_created_at_idx on public.hindsight_events(created_at desc);
create index if not exists hindsight_events_user_project_idx on public.hindsight_events(user_id, project_id, created_at desc);
create index if not exists ai_request_logs_created_at_idx on public.ai_request_logs(created_at desc);
create index if not exists feedback_submissions_created_at_idx on public.feedback_submissions(created_at desc);
create index if not exists admin_audit_logs_created_at_idx on public.admin_audit_logs(created_at desc);
alter table public.users enable row level security;
alter table public.oauth_accounts enable row level security;
alter table public.sessions enable row level security;
alter table public.email_verifications enable row level security;
alter table public.password_resets enable row level security;
alter table public.github_repo_connections enable row level security;
alter table public.hindsight_events enable row level security;
alter table public.ai_request_logs enable row level security;
alter table public.feedback_submissions enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.admin_totp_secrets enable row level security;
alter table public.system_auth_state enable row level security;
revoke all on public.users, public.oauth_accounts, public.sessions, public.email_verifications,
  public.password_resets, public.github_repo_connections, public.hindsight_events,
  public.ai_request_logs, public.feedback_submissions, public.admin_audit_logs,
  public.admin_totp_secrets, public.system_auth_state from public, anon, authenticated;
grant all on public.users, public.oauth_accounts, public.sessions, public.email_verifications,
  public.password_resets, public.github_repo_connections, public.hindsight_events,
  public.ai_request_logs, public.feedback_submissions, public.admin_audit_logs,
  public.admin_totp_secrets, public.system_auth_state to service_role;