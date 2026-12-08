create table public.payout_sales_entries (
  id uuid primary key default gen_random_uuid(),
  sale_date date not null,
  class_name text not null,
  seller text not null,
  quantities jsonb not null,
  payees jsonb not null,
  cash_pesewas integer not null check (cash_pesewas >= 0),
  momo_pesewas integer not null check (momo_pesewas >= 0),
  standard_margin_pesewas integer not null check (standard_margin_pesewas > 0),
  allocation_units jsonb not null,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create unique index payout_sales_one_daily_entry
  on public.payout_sales_entries (sale_date, lower(class_name), lower(seller));

alter table public.payout_sales_entries enable row level security;
revoke all on public.payout_sales_entries from public, anon, authenticated;
grant select, insert on public.payout_sales_entries to service_role;
