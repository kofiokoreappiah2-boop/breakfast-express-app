create table public.class_popups (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  access_code uuid not null default gen_random_uuid(),
  open boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index class_popups_one_open on public.class_popups (open) where open;

create table public.class_popup_stock (
  popup_id uuid references public.class_popups(id) not null,
  product_id uuid references public.products(id) not null,
  label text not null,
  price numeric(12,2) not null check (price >= 0),
  remaining integer not null check (remaining >= 0),
  primary key (popup_id, product_id)
);

create table public.class_popup_sales (
  id uuid primary key,
  popup_id uuid references public.class_popups(id) not null,
  buyer text not null,
  items jsonb not null,
  amount numeric(12,2) not null,
  status text not null check (status in ('Pickup', 'Completed', 'Cancelled')),
  income_id uuid unique references public.manual_sales(id),
  created_at timestamptz not null default now()
);
create index class_popup_sales_popup_idx on public.class_popup_sales(popup_id);
alter table public.class_popups enable row level security;
alter table public.class_popup_stock enable row level security;
alter table public.class_popup_sales enable row level security;
revoke all on public.class_popups, public.class_popup_stock, public.class_popup_sales from anon, authenticated, public;

create function public.class_popup_action(p_action text, p_data jsonb, p_staff uuid default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.class_popups;
  sale public.class_popup_sales;
  stock public.class_popup_stock;
  item record;
  quantity integer;
  lines jsonb := '[]'::jsonb;
  total numeric := 0;
  income uuid;
  idempotency_key uuid;
begin
  if p_action not in ('browse', 'reserve') and p_staff is null then
    raise exception 'Seller access required.';
  end if;

  if p_action = 'open' then
    insert into public.class_popups(label, access_code)
    values (p_data->>'label', coalesce((select access_code from public.class_popups order by created_at desc limit 1), gen_random_uuid()))
    returning * into run;
    for item in select key, value from jsonb_each_text(p_data->'items') loop
      insert into public.class_popup_stock(popup_id, product_id, label, price, remaining)
      select run.id, id, concat_ws(' · ', name, nullif(size, '')), price, item.value::integer
      from public.products where id = item.key::uuid and kind = 'item' and price > 0;
      if not found then raise exception 'A selected product is unavailable for pop-up sales.'; end if;
    end loop;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('browse', 'seller') then
    select * into run from public.class_popups order by open desc, created_at desc limit 1;
    if run.id is null or (p_action = 'browse' and (not run.open or run.access_code is distinct from (p_data->>'code')::uuid)) then
      return jsonb_build_object('stock', '[]'::jsonb, 'sales', '[]'::jsonb);
    end if;
    return jsonb_build_object(
      'run', to_jsonb(run),
      'stock', coalesce((select jsonb_agg(to_jsonb(s) order by s.label) from public.class_popup_stock s where s.popup_id = run.id), '[]'::jsonb),
      'sales', case when p_action = 'seller' then coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at) from public.class_popup_sales s where s.popup_id = run.id), '[]'::jsonb) else '[]'::jsonb end
    );
  end if;

  select * into run from public.class_popups where id = (p_data->>'popupId')::uuid for update;
  if not found then raise exception 'Pop-up not found.'; end if;
  if p_action = 'reserve' and run.access_code is distinct from (p_data->>'code')::uuid then
    raise exception 'Use the pickup link shared with your class.';
  end if;

  if p_action = 'close' then
    if exists (select 1 from public.class_popup_sales where popup_id = run.id and status = 'Pickup') then
      raise exception 'Complete or cancel all pickups before closing.';
    end if;
    update public.class_popups set open = false where id = run.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('reserve', 'quick') then
    idempotency_key := (p_data->>'requestId')::uuid;
    if exists (select 1 from public.class_popup_sales where id = idempotency_key and popup_id = run.id) then
      return jsonb_build_object('ok', true);
    end if;
    if not run.open then raise exception 'This pop-up has closed.'; end if;
    for item in select key, value from jsonb_each_text(p_data->'items') loop
      quantity := item.value::integer;
      update public.class_popup_stock set remaining = remaining - quantity
      where popup_id = run.id and product_id = item.key::uuid and quantity > 0 and remaining >= quantity
      returning * into stock;
      if not found then raise exception 'Stock has changed. Refresh and check what is available.'; end if;
      total := total + stock.price * quantity;
      lines := lines || jsonb_build_array(jsonb_build_object('productId', stock.product_id, 'label', stock.label, 'quantity', quantity));
    end loop;
    if total <= 0 then raise exception 'Select at least one item.'; end if;
    insert into public.class_popup_sales(id, popup_id, buyer, items, amount, status)
    values (idempotency_key, run.id, coalesce(p_data->>'buyer', 'Walk-up'), lines, total, 'Pickup') returning * into sale;
    if p_action = 'reserve' then return jsonb_build_object('ok', true); end if;
  elsif p_action in ('complete', 'cancel') then
    select * into sale from public.class_popup_sales where id = (p_data->>'saleId')::uuid and popup_id = run.id;
    if not found then raise exception 'Pickup not found.'; end if;
    if p_action = 'complete' and sale.status = 'Completed' then return jsonb_build_object('ok', true); end if;
    if sale.status <> 'Pickup' then raise exception 'This pickup has already been handled.'; end if;
    if p_action = 'cancel' then
      update public.class_popup_stock s set remaining = s.remaining + (line->>'quantity')::integer
      from jsonb_array_elements(sale.items) line
      where s.popup_id = run.id and s.product_id = (line->>'productId')::uuid;
      update public.class_popup_sales set status = 'Cancelled' where id = sale.id;
      return jsonb_build_object('ok', true);
    end if;
  else
    raise exception 'Unknown pop-up action.';
  end if;

  insert into public.manual_sales(sale_date, description, amount, payment_method, notes, created_by)
  values ((now() at time zone 'Africa/Accra')::date, 'Class Pop-up · ' || run.label,
    sale.amount, p_data->>'payment', (select left(string_agg((line->>'quantity') || ' × ' || (line->>'label'), ', '), 500) from jsonb_array_elements(sale.items) line), p_staff)
  returning id into income;
  insert into public.manual_sale_audit_log(manual_sale_id, staff_user_id, action_type, new_value)
  select id, p_staff, 'Created', to_jsonb(m) from public.manual_sales m where id = income;
  update public.class_popup_sales set status = 'Completed', income_id = income where id = sale.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.class_popup_action(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.class_popup_action(text, jsonb, uuid) to service_role;
