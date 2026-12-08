create table public.popup_classes (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  code uuid not null unique default gen_random_uuid(),
  active boolean not null default false,
  rep_id uuid references auth.users(id) on delete set null,
  rep_email text,
  rep_name text,
  momo text,
  portrait text,
  payees jsonb not null default '{}'::jsonb
);
alter table public.popup_classes enable row level security;
revoke all on public.popup_classes from public, anon, authenticated;
grant select, insert, update on public.popup_classes to service_role;
insert into public.popup_classes(label) values ('UCCSMS CO’28'), ('UCCSMS CO’29'), ('UCCSMS CO’30');

alter table public.class_popups add column class_id uuid references public.popup_classes(id);
alter table public.class_popups add column taking_orders boolean not null default true;
alter table public.class_popups add column settlement jsonb;
drop index public.class_popups_one_open;
create unique index class_popups_one_legacy_open on public.class_popups(open) where open and class_id is null;
create unique index class_popups_one_open_per_class on public.class_popups(class_id) where open and class_id is not null;
create index class_popups_class_history on public.class_popups(class_id, created_at desc);
alter table public.class_popup_sales drop constraint class_popup_sales_status_check;
alter table public.class_popup_sales add constraint class_popup_sales_status_check
  check (status in ('Pickup', 'Served', 'Completed', 'Cancelled'));
alter table public.class_popup_sales add column payment_reference text;

alter table public.payout_sales_entries add column source_sale_id uuid unique references public.class_popup_sales(id);
drop index public.payout_sales_one_daily_entry;
create unique index payout_sales_one_daily_entry on public.payout_sales_entries
  (sale_date, lower(class_name), lower(seller)) where source_sale_id is null;
create view public.payout_sales_report with (security_invoker=true) as
  select entry.* from public.payout_sales_entries entry
  left join public.class_popup_sales sale on sale.id=entry.source_sale_id
  left join public.manual_sales income on income.id=sale.income_id
  where entry.source_sale_id is null or income.status='Posted';
revoke all on public.payout_sales_report from public, anon, authenticated;
grant select on public.payout_sales_report to service_role;
grant select on public.class_popup_sales to service_role;

create table public.popup_restock_events (
  id uuid primary key,
  popup_id uuid not null references public.class_popups(id),
  items jsonb not null,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.popup_restock_events enable row level security;
revoke all on public.popup_restock_events from public, anon, authenticated;
grant select, insert on public.popup_restock_events to service_role;

create or replace function public.class_popup_action(p_action text, p_data jsonb, p_staff uuid default null)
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
  group_row public.popup_classes;
  selected_class uuid := nullif(p_data->>'classId','')::uuid;
  owner boolean;
  quantities jsonb;
  margin integer;
  remittance jsonb;
  item_cash integer;
  item_momo integer;
begin
  if p_action not in ('browse', 'reserve') and p_staff is null then
    raise exception 'Seller access required.';
  end if;

  owner := exists (select 1 from public.user_roles where user_id=p_staff and active and role in ('owner','admin'));
  if p_action in ('open','seller','history') then
    if selected_class is not null then
      select * into group_row from public.popup_classes where id=selected_class for share;
      if not found or (not owner and (group_row.rep_id is distinct from p_staff or not group_row.active)) then
        raise exception 'This class is outside your access.';
      end if;
    elsif not owner then
      raise exception 'Owner access required.';
    end if;
  end if;

  if p_action = 'history' then
    return coalesce((
      select jsonb_agg(to_jsonb(entry)) from (
        select id, label, created_at, settlement from public.class_popups
        where class_id is not distinct from selected_class
        order by created_at desc, id desc limit 30 offset coalesce((p_data->>'offset')::integer, 0)
      ) entry
    ),'[]'::jsonb);
  end if;

  if p_action = 'open' then
    if group_row.id is not null and (not group_row.active or group_row.rep_id is null) then
      raise exception 'Activate this class and assign a rep before opening sales.';
    end if;
    insert into public.class_popups(label, access_code, class_id)
    values (coalesce(group_row.label, p_data->>'label'), coalesce(group_row.code,(select access_code from public.class_popups where class_id is null order by created_at desc limit 1),gen_random_uuid()),selected_class)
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
    if p_action = 'browse' then
      select * into group_row from public.popup_classes where code=(p_data->>'code')::uuid and active;
      select * into run from public.class_popups where access_code=(p_data->>'code')::uuid
        and class_id is not distinct from group_row.id and open and taking_orders
        order by created_at desc limit 1;
    elsif p_data ? 'popupId' then
      select * into run from public.class_popups where id=(p_data->>'popupId')::uuid and class_id is not distinct from selected_class;
    else
      select * into run from public.class_popups where class_id is not distinct from selected_class order by open desc, created_at desc limit 1;
    end if;
    if run.id is null or (p_action = 'browse' and (not run.open or run.access_code is distinct from (p_data->>'code')::uuid)) then
      return jsonb_build_object('stock', '[]'::jsonb, 'sales', '[]'::jsonb, 'profile', case when group_row.id is not null then jsonb_build_object('label',group_row.label,'repName',group_row.rep_name,'portrait',group_row.portrait,'momo',group_row.momo) end);
    end if;
    return jsonb_build_object(
      'run', case when p_action='seller' then to_jsonb(run) else jsonb_build_object('id',run.id,'label',run.label,'open',run.open) end,
      'profile', case when group_row.id is not null then jsonb_build_object('label',group_row.label,'repName',group_row.rep_name,'portrait',group_row.portrait,'momo',group_row.momo) end,
      'stock', coalesce((select jsonb_agg(to_jsonb(s) order by s.label) from public.class_popup_stock s where s.popup_id = run.id), '[]'::jsonb),
      'sales', case when p_action = 'seller' then coalesce((
        select jsonb_agg(to_jsonb(s) || jsonb_build_object('payment_method',m.payment_method,'payment_status',m.status) order by s.created_at)
        from public.class_popup_sales s left join public.manual_sales m on m.id=s.income_id where s.popup_id = run.id
      ), '[]'::jsonb) else '[]'::jsonb end
    );
  end if;

  select * into run from public.class_popups where id = (p_data->>'popupId')::uuid for update;
  if not found then raise exception 'Pop-up not found.'; end if;
  if p_action = 'reserve' and run.access_code is distinct from (p_data->>'code')::uuid then
    raise exception 'Use the pickup link shared with your class.';
  end if;

  if run.class_id is not null then
    select * into group_row from public.popup_classes where id=run.class_id for share;
  end if;
  if p_action <> 'reserve' and not owner and
    (group_row.id is null or not group_row.active or group_row.rep_id is distinct from p_staff) then
    raise exception 'This class is outside your access.';
  end if;

  if p_action = 'stop' then
    if not run.open then raise exception 'This pop-up has closed.'; end if;
    update public.class_popups set taking_orders=false where id=run.id;
    return jsonb_build_object('ok',true);
  end if;

  if p_action = 'topup' then
    if not run.open or not run.taking_orders then raise exception 'This pop-up has closed.'; end if;
    idempotency_key := (p_data->>'requestId')::uuid;
    insert into public.popup_restock_events(id,popup_id,items,recorded_by)
    values (idempotency_key,run.id,p_data->'items',p_staff) on conflict(id) do nothing;
    if not found then return jsonb_build_object('ok',true); end if;
    for item in select key,value from jsonb_each_text(p_data->'items') loop
      insert into public.class_popup_stock as s(popup_id,product_id,label,price,remaining)
      select run.id,id,concat_ws(' · ',name,nullif(size,'')),price,item.value::integer
      from public.products where id=item.key::uuid and kind='item' and price>0
      on conflict (popup_id, product_id) do update set remaining=s.remaining+excluded.remaining;
      if not found then raise exception 'A selected product is unavailable for pop-up sales.'; end if;
    end loop;
    return jsonb_build_object('ok',true);
  end if;

  if p_action in ('settle','verifySettlement') then
    if run.open then raise exception 'Close sales before settling collections.'; end if;
    if p_action = 'verifySettlement' then
      if not owner then raise exception 'Owner access required.'; end if;
      if run.settlement is null then raise exception 'No settlement has been submitted.'; end if;
      update public.class_popups set settlement=run.settlement || jsonb_build_object(
        case when p_data->>'method'='cash' then 'cashVerified' else 'momoVerified' end, now()
      ) where id=run.id;
    else
      if run.settlement ? 'cashVerified' or run.settlement ? 'momoVerified' then
        raise exception 'A verified settlement cannot be replaced.';
      end if;
      select coalesce(sum(m.amount*100) filter(where m.payment_method='Cash'),0),
             coalesce(sum(m.amount*100) filter(where m.payment_method='Mobile Money'),0)
      into item_cash,item_momo from public.class_popup_sales s join public.manual_sales m on m.id=s.income_id
      where s.popup_id=run.id and s.status='Completed' and m.status='Posted';
      remittance := (p_data - 'action' - 'popupId') || jsonb_build_object('expectedCash',item_cash,'expectedMomo',item_momo,'submittedAt',now(),'submittedBy',p_staff);
      update public.class_popups set settlement=remittance where id=run.id;
    end if;
    return jsonb_build_object('ok',true);
  end if;

  if p_action = 'close' then
    if exists (select 1 from public.class_popup_sales where popup_id = run.id and status in ('Pickup','Served')) then
      raise exception 'Complete or cancel all pickups before closing.';
    end if;
    update public.class_popups set open = false, taking_orders = false where id = run.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('reserve', 'quick') then
    idempotency_key := (p_data->>'requestId')::uuid;
    if exists (select 1 from public.class_popup_sales where id = idempotency_key and popup_id = run.id) then
      return jsonb_build_object('ok', true);
    end if;
    if not run.open or not run.taking_orders or (group_row.id is not null and not group_row.active) then raise exception 'This pop-up has closed.'; end if;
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
    values (idempotency_key, run.id, coalesce(p_data->>'buyer', 'Walk-up'), lines, total, case when p_action='quick' then 'Served' else 'Pickup' end) returning * into sale;
    if p_action = 'reserve' or not (p_data ? 'payment') then return jsonb_build_object('ok', true); end if;
  elsif p_action in ('serve', 'complete', 'cancel') then
    select * into sale from public.class_popup_sales where id = (p_data->>'saleId')::uuid and popup_id = run.id;
    if not found then raise exception 'Pickup not found.'; end if;
    if p_action = 'complete' and sale.status = 'Completed' then return jsonb_build_object('ok', true); end if;
    if p_action='serve' and sale.status='Served' then return jsonb_build_object('ok',true); end if;
    if (p_action in ('serve','cancel') and sale.status <> 'Pickup')
       or (p_action='complete' and sale.status <> 'Served' and (run.class_id is not null or sale.status <> 'Pickup')) then
      raise exception 'This pickup has already been handled or has not been served.';
    end if;
    if p_action='serve' then
      update public.class_popup_sales set status='Served' where id=sale.id;
      return jsonb_build_object('ok',true);
    end if;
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
  values ((now() at time zone 'Africa/Accra')::date, left('Class Pop-up · ' || run.label || ' · ' || sale.buyer, 200),
    sale.amount, p_data->>'payment', (select left(string_agg((line->>'quantity') || ' × ' || (line->>'label'), ', '), 500) from jsonb_array_elements(sale.items) line), p_staff)
  returning id into income;
  insert into public.manual_sale_audit_log(manual_sale_id, staff_user_id, action_type, new_value)
  select id, p_staff, 'Created', to_jsonb(m) from public.manual_sales m where id = income;
  update public.class_popup_sales set status = 'Completed', income_id = income, payment_reference=nullif(p_data->>'reference','') where id = sale.id;
  if group_row.id is not null then
    select jsonb_object_agg(sku, qty), sum(qty * case when sku in ('koko','small','large') then 100 else 50 end)
    into quantities,margin
    from (
      select case line->>'label'
        when 'Hausa Porridge' then 'koko' when 'Puff Puff / Bofloat · Small' then 'small'
        when 'Puff Puff / Bofloat · Large' then 'large' when 'Koose' then 'koose'
        when 'Sachet Milk' then 'milk' when 'Roasted Groundnut' then 'groundnuts' else 'unknown' end sku,
        sum((line->>'quantity')::integer)::integer qty
      from jsonb_array_elements(sale.items) line group by 1
    ) mapped;
    if quantities ? 'unknown' or coalesce(margin,0)<=0 then
      raise exception 'A product in this sale has no configured payout margin.';
    end if;
    insert into public.payout_sales_entries(sale_date,class_name,seller,quantities,payees,cash_pesewas,momo_pesewas,standard_margin_pesewas,allocation_units,recorded_by,source_sale_id)
    values ((now() at time zone 'Africa/Accra')::date,run.label,group_row.rep_name,quantities,group_row.payees,
      case when p_data->>'payment'='Cash' then sale.amount*100 else 0 end,
      case when p_data->>'payment'='Mobile Money' then sale.amount*100 else 0 end,
      margin,jsonb_build_object('rep',margin*25,'delivery',margin*12,'manager',margin*5,'social',margin*5,'finance',margin*5,'operations',margin*13,'reserve',margin*10,'surplus',margin*25),p_staff,sale.id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.class_popup_action(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.class_popup_action(text, jsonb, uuid) to service_role;

create function public.configure_popup_class(p_id uuid, p_label text, p_email text, p_rep_name text, p_momo text, p_portrait text, p_payees jsonb, p_active boolean)
returns void language plpgsql set search_path='' as $$
declare rep uuid;
begin
  if p_email is not null then
    select id into rep from auth.users where lower(email)=lower(p_email) and email_confirmed_at is not null;
    if rep is null then raise exception 'The rep needs a confirmed login before assignment.'; end if;
  end if;
  if p_active and (rep is null or p_rep_name is null or p_momo is null or
     not (p_payees ?& array['delivery','manager','social','finance'])) then
    raise exception 'Set a rep, MoMo number and all four role payees before activating.';
  end if;
  if p_id is null then
    insert into public.popup_classes(label,rep_id,rep_email,rep_name,momo,portrait,payees,active)
    values (p_label,rep,p_email,p_rep_name,p_momo,p_portrait,p_payees,p_active);
  else
    perform 1 from public.popup_classes where id=p_id for update;
    if exists(select 1 from public.class_popups where class_id=p_id and open) then
      raise exception 'Close the current session before changing the class setup.';
    end if;
    update public.popup_classes set label=p_label,rep_id=rep,rep_email=p_email,rep_name=p_rep_name,momo=p_momo,
      portrait=p_portrait,payees=p_payees,active=p_active where id=p_id;
    if not found then raise exception 'Class not found.'; end if;
  end if;
end;
$$;
revoke all on function public.configure_popup_class(uuid,text,text,text,text,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.configure_popup_class(uuid,text,text,text,text,text,jsonb,boolean) to service_role;
