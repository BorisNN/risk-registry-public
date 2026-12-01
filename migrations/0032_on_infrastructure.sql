create table if not exists on_asset_profiles (
  it_id text primary key references it_systems(id) on delete cascade,
  kind text not null check (kind in ('object', 'application')),
  telecom_operator text not null default '',
  telecom_inn_tin text not null default '',
  ipv4_cidrs text[] not null default '{}',
  ipv6_cidrs text[] not null default '{}',
  asn text not null default '',
  location_note text not null default '',
  criticality text not null default '',
  is_critical_or_event boolean not null default false,
  vendor text not null default '',
  version text not null default '',
  hosting text not null default '' check (hosting in ('', 'onprem', 'cloud', 'hybrid')),
  updated_at timestamptz not null default now(),
  unique (it_id, kind)
);
create table if not exists on_asset_tech_codes (
  it_id text not null references on_asset_profiles(it_id) on delete cascade,
  code text not null references tech_process_codes(code),
  primary key (it_id, code)
);
create table if not exists on_application_objects (
  application_id text not null,
  object_id text not null,
  application_kind text not null default 'application' check (application_kind = 'application'),
  object_kind text not null default 'object' check (object_kind = 'object'),
  primary key (application_id, object_id),
  foreign key (application_id, application_kind) references on_asset_profiles(it_id, kind) on delete cascade,
  foreign key (object_id, object_kind) references on_asset_profiles(it_id, kind) on delete cascade
);
create index if not exists on_application_objects_object on on_application_objects(object_id);

create table if not exists public_endpoints (
  id serial primary key,
  kind text not null check (kind in ('domain', 'uri', 'ip', 'phone')),
  value text not null,
  tech_process_code text references tech_process_codes(code),
  comment text not null default '',
  is_client_facing boolean not null default true,
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table if not exists cloud_solutions (
  id serial primary key,
  title text not null,
  functionality_codes text[] not null default '{}',
  categories text[] not null default '{}',
  datacenter_address text not null,
  provider_name text not null,
  provider_inn_tin text not null,
  certification_info text not null default '',
  sla_present boolean not null default false,
  resilience_params text not null default '',
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create table if not exists on_cloud_tech_codes (
  cloud_id int not null references cloud_solutions(id) on delete cascade,
  code text not null references tech_process_codes(code),
  primary key (cloud_id, code)
);
create table if not exists on_cloud_applications (
  cloud_id int not null references cloud_solutions(id) on delete cascade,
  application_id text not null,
  application_kind text not null default 'application' check (application_kind = 'application'),
  primary key (cloud_id, application_id),
  foreign key (application_id, application_kind) references on_asset_profiles(it_id, kind) on delete cascade
);
create index if not exists on_cloud_applications_asset on on_cloud_applications(application_id);
