alter table public.business_settings add column popup_apron_url text;

-- Keep image updates independent of class assignments and active sales.
create function public.configure_popup_class_preserving_portrait(
  p_id uuid, p_label text, p_email text, p_rep_name text, p_momo text,
  p_payees jsonb, p_active boolean
) returns void
language plpgsql set search_path = ''
as $$
declare
  current_portrait text;
begin
  if p_id is not null then
    select portrait into current_portrait from public.popup_classes where id = p_id for update;
  end if;
  perform public.configure_popup_class(
    p_id, p_label, p_email, p_rep_name, p_momo, current_portrait, p_payees, p_active
  );
end;
$$;

revoke all on function public.configure_popup_class_preserving_portrait(uuid,text,text,text,text,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.configure_popup_class_preserving_portrait(uuid,text,text,text,text,jsonb,boolean)
  to service_role;
