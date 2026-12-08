-- Class configuration is an owner-authorized server operation. The service role
-- cannot read auth.users directly, so resolve confirmed reps inside this RPC.
alter function public.configure_popup_class(uuid,text,text,text,text,text,jsonb,boolean)
  security definer;
revoke all on function public.configure_popup_class(uuid,text,text,text,text,text,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.configure_popup_class(uuid,text,text,text,text,text,jsonb,boolean)
  to service_role;
