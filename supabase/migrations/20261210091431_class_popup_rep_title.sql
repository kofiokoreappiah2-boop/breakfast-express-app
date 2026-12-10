alter table public.popup_classes add column rep_title text
  check (rep_title is null or char_length(btrim(rep_title)) between 2 and 80);

create function public.configure_popup_class_with_title(
  p_id uuid, p_label text, p_email text, p_rep_name text, p_momo text,
  p_payees jsonb, p_active boolean, p_rep_title text
) returns void
language plpgsql set search_path = ''
as $$
begin
  perform public.configure_popup_class_preserving_portrait(
    p_id, p_label, p_email, p_rep_name, p_momo, p_payees, p_active
  );
  update public.popup_classes set rep_title = nullif(btrim(p_rep_title), '')
    where label = p_label and (p_id is null or id = p_id);
end;
$$;

revoke all on function public.configure_popup_class_with_title(uuid,text,text,text,text,jsonb,boolean,text)
  from public, anon, authenticated;
grant execute on function public.configure_popup_class_with_title(uuid,text,text,text,text,jsonb,boolean,text)
  to service_role;
