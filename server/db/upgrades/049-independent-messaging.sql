\set ON_ERROR_STOP on
begin;

-- Keep request receipts private. A retry of an ambiguous conversation-create
-- request returns the same conversation and cannot create a second pair.
create table qmaps_private.conversation_creation_receipts (
  creator_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (creator_id,request_id)
);
revoke all on table qmaps_private.conversation_creation_receipts from public,anon,authenticated,qmaps_gateway;

-- SECURITY DEFINER owners may inspect only the account identity fields used by these functions.
-- End-user roles receive no direct access to auth.users.
grant select (id,raw_user_meta_data,deleted_at) on auth.users to qmaps_gateway;
grant select (id,display_name,avatar_url) on public.profiles to qmaps_gateway;
grant select,insert on public.conversations,public.conversation_participants to qmaps_gateway;
grant select,insert,update (is_read) on public.messages to qmaps_gateway;

-- The browser gateway enters the authenticated role. Keep these public tables
-- limited to the exact reads and writes used by the independent API routes.
revoke all on public.conversations, public.conversation_participants, public.messages, public.notifications
  from public,anon,authenticated;
grant select on public.conversations, public.conversation_participants to authenticated;
grant select,insert on public.messages to authenticated;
grant select,update (is_read) on public.notifications to authenticated;

create index if not exists qmaps_conversation_participant_member
  on public.conversation_participants(user_id,conversation_id);
create index if not exists qmaps_message_unread_member
  on public.messages(conversation_id,sender_id,is_read,created_at desc,id desc);

create function public.qmaps_search_message_recipients(p_query text)
returns table(id uuid,display_name text,avatar_url text)
language plpgsql stable security definer set search_path='' as $function$
declare
  viewer uuid:=auth.uid();
  needle text:=pg_catalog.btrim(coalesce(p_query,''));
begin
  if viewer is null or not exists(
    select 1 from qmaps_private.accounts a
      join auth.users u on u.id=a.user_id
    where a.user_id=viewer and u.deleted_at is null
  ) then raise insufficient_privilege; end if;
  if pg_catalog.char_length(needle)>100 or needle ~ '[[:cntrl:]]' then raise check_violation; end if;
  if pg_catalog.char_length(needle)<2 then return; end if;

  return query
    select a.user_id,
      coalesce(
        nullif(pg_catalog.btrim(p.display_name),''),
        nullif(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'),''),
        'Utilisateur'
      ),
      nullif(pg_catalog.btrim(p.avatar_url),'')
    from qmaps_private.accounts a
      join auth.users u on u.id=a.user_id and u.deleted_at is null
      left join public.profiles p on p.id=a.user_id
    where a.user_id<>viewer
      and pg_catalog.strpos(
        pg_catalog.lower(coalesce(
          nullif(pg_catalog.btrim(p.display_name),''),
          nullif(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'),''),
          'Utilisateur'
        )),
        pg_catalog.lower(needle)
      )>0
    order by pg_catalog.lower(coalesce(
      nullif(pg_catalog.btrim(p.display_name),''),
      nullif(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'),''),
      'Utilisateur'
    )),a.user_id
    limit 25;
end;
$function$;

-- Resolve participant names from independent account metadata when a legacy
-- public.profiles row has not been provisioned for that account yet.
create function public.qmaps_read_conversation_participants(p_conversation_id uuid)
returns table(id uuid,display_name text,avatar_url text)
language plpgsql stable security definer set search_path='' as $function$
declare viewer uuid:=auth.uid();
begin
  if viewer is null or not exists(
    select 1 from qmaps_private.accounts a
      join auth.users u on u.id=a.user_id
    where a.user_id=viewer and u.deleted_at is null
  ) then raise insufficient_privilege; end if;
  if not exists(
    select 1 from public.conversation_participants cp
    where cp.conversation_id=p_conversation_id and cp.user_id=viewer
  ) then raise no_data_found; end if;
  return query
    select cp.user_id,
      coalesce(
        nullif(pg_catalog.btrim(p.display_name),''),
        nullif(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'),''),
        'Utilisateur'
      ),
      nullif(pg_catalog.btrim(p.avatar_url),'')
    from public.conversation_participants cp
      join qmaps_private.accounts a on a.user_id=cp.user_id
      join auth.users u on u.id=cp.user_id and u.deleted_at is null
      left join public.profiles p on p.id=cp.user_id
    where cp.conversation_id=p_conversation_id
    order by pg_catalog.lower(coalesce(
      nullif(pg_catalog.btrim(p.display_name),''),
      nullif(pg_catalog.btrim(u.raw_user_meta_data->>'display_name'),''),
      'Utilisateur'
    )),cp.user_id;
end;
$function$;

create function public.qmaps_create_conversation(p_target_user uuid,p_request_id uuid)
returns uuid
language plpgsql security definer set search_path='' as $function$
declare
  viewer uuid:=auth.uid();
  saved_target uuid;
  conversation uuid;
begin
  if viewer is null or p_target_user is null or p_request_id is null or p_target_user=viewer then
    raise invalid_parameter_value;
  end if;

  perform 1 from qmaps_private.accounts a
    join auth.users u on u.id=a.user_id
    where a.user_id=viewer and u.deleted_at is null
    for key share of a,u;
  if not found then raise insufficient_privilege; end if;

  perform 1 from qmaps_private.accounts a
    join auth.users u on u.id=a.user_id
    where a.user_id=p_target_user and u.deleted_at is null
    for key share of a,u;
  if not found then raise no_data_found; end if;

  -- Serialize retries by request ID, then concurrent attempts for the same pair.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(viewer::text||':'||p_request_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      LEAST(viewer::text,p_target_user::text)||':'||
      GREATEST(viewer::text,p_target_user::text),0));

  select r.target_user_id,r.conversation_id into saved_target,conversation
    from qmaps_private.conversation_creation_receipts r
    where r.creator_id=viewer and r.request_id=p_request_id;
  if found then
    if saved_target is distinct from p_target_user then
      raise unique_violation using message='Conversation request ID already used';
    end if;
    return conversation;
  end if;

  -- Preserve a pre-existing one-to-one conversation if the pair already has one.
  select c.id into conversation
    from public.conversations c
    join public.conversation_participants own on own.conversation_id=c.id and own.user_id=viewer
    join public.conversation_participants other on other.conversation_id=c.id and other.user_id=p_target_user
    where (select pg_catalog.count(*) from public.conversation_participants all_members
      where all_members.conversation_id=c.id)=2
    order by c.created_at,c.id
    limit 1;

  if conversation is null then
    insert into public.conversations(created_by) values(viewer) returning id into conversation;
    insert into public.conversation_participants(conversation_id,user_id)
      values(conversation,viewer),(conversation,p_target_user);
  end if;

  insert into qmaps_private.conversation_creation_receipts
    (creator_id,request_id,target_user_id,conversation_id)
    values(viewer,p_request_id,p_target_user,conversation);
  return conversation;
end;
$function$;

create function public.qmaps_mark_conversation_read(p_conversation_id uuid)
returns integer
language plpgsql security definer set search_path='' as $function$
declare
  viewer uuid:=auth.uid();
  changed integer:=0;
begin
  if viewer is null or not exists(
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=viewer and u.deleted_at is null
  ) then raise insufficient_privilege; end if;
  if not exists(select 1 from public.conversation_participants cp
    where cp.conversation_id=p_conversation_id and cp.user_id=viewer) then
    raise no_data_found;
  end if;
  update public.messages m set is_read=true
    where m.conversation_id=p_conversation_id and m.sender_id<>viewer and m.is_read=false;
  get diagnostics changed=row_count;
  return changed;
end;
$function$;

revoke all on function public.qmaps_search_message_recipients(text),
  public.qmaps_create_conversation(uuid,uuid),
  public.qmaps_mark_conversation_read(uuid),
  public.qmaps_read_conversation_participants(uuid)
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_search_message_recipients(text),
  public.qmaps_create_conversation(uuid,uuid),
  public.qmaps_mark_conversation_read(uuid),
  public.qmaps_read_conversation_participants(uuid)
  to authenticated;

commit;
