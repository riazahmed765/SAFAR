-- Run this once in the SAFAR Supabase project's SQL Editor.
-- The email must already have a SAFAR auth account (sign in once first).
do $$
declare
  admin_user_id uuid;
begin
  select id into admin_user_id
  from auth.users
  where lower(email) = lower('riazusufzai@gmail.com');

  if admin_user_id is null then
    raise exception 'No SAFAR account found for riazusufzai@gmail.com. Sign up or sign in with that email first.';
  end if;

  update public.profiles
  set is_admin = true
  where id = admin_user_id;
end;
$$;

select u.email, p.is_admin
from auth.users as u
join public.profiles as p on p.id = u.id
where lower(u.email) = lower('riazusufzai@gmail.com');
