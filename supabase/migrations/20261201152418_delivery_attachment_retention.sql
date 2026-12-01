-- No histórico de e-mail anterior não há prova do arquivo enviado. Sem backfill.
begin;
set local lock_timeout = '2s';
create table public.delivery_attachment_receipts (
  message_id uuid primary key references public.order_messages(id),
  order_id uuid not null references public.orders(id),
  path text not null unique,
  sent_at timestamptz not null
);
create table public.chat_cleanup_claims (
  path text primary key,
  scope text not null check (scope in ('orders','support')),
  message_id uuid not null,
  token uuid not null,
  lease_until timestamptz not null,
  completed_at timestamptz
);
create unique index chat_cleanup_active_token_idx on public.chat_cleanup_claims(token) where completed_at is null;
alter table public.delivery_attachment_receipts enable row level security;
alter table public.chat_cleanup_claims enable row level security;
revoke all on public.delivery_attachment_receipts,public.chat_cleanup_claims from public,anon,authenticated,service_role;

-- A confirmação de SMTP e o registro do caminho exato são uma transação.
create function public.finish_delivery_image_email(p_order_id uuid,p_token uuid,p_message_id uuid,p_path text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.finish_order_email(p_order_id,'delivery',p_token,'sent','');
  insert into public.delivery_attachment_receipts(message_id,order_id,path,sent_at)
    select m.id,o.id,m.attachment_path,now()
    from public.order_messages m join public.orders o on o.id=m.order_id
    where m.id=p_message_id and o.id=p_order_id and m.attachment_path=p_path
      and o.status='delivered' and o.delivered_at is not null
      and exists(select 1 from public.admins a where a.user_id=m.user_id and a.role in ('owner','admin'));
  -- If the message/role changed during SMTP, the send still succeeded. Retain the file.
end $$;

-- Uploaded objects have unique immutable keys. Do not let another message acquire
-- a reference during physical deletion or reuse a retired path after completion.
create function public.guard_chat_attachment_reference() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.attachment_path is null then return new; end if;
  if tg_op='UPDATE' and old.attachment_path is not distinct from new.attachment_path then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.attachment_path,0));
  if exists(select 1 from public.order_messages where attachment_path=new.attachment_path)
    or exists(select 1 from public.support_messages where attachment_path=new.attachment_path)
    or exists(select 1 from public.chat_cleanup_claims where path=new.attachment_path) then
    raise exception 'O anexo já está vinculado a uma mensagem.';
  end if;
  return new;
end $$;
create trigger guard_chat_reference before insert or update of attachment_path on public.order_messages
 for each row execute function public.guard_chat_attachment_reference();
create trigger guard_chat_reference before insert or update of attachment_path on public.support_messages
 for each row execute function public.guard_chat_attachment_reference();
create index order_chat_attachment_path_idx on public.order_messages(attachment_path) where attachment_path is not null;
create index support_chat_attachment_path_idx on public.support_messages(attachment_path) where attachment_path is not null;

create function public.chat_cleanup_batch(p_hours integer,p_support_days integer,p_preview boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare candidates jsonb; claimed jsonb;
begin
  if p_hours is null or p_hours not in (3,24) or p_support_days is null or p_support_days not between 1 and 3650 or p_preview is null then
    raise exception 'Prazo de retenção inválido.';
  end if;
  with possible as (
    select 'orders' as scope,r.message_id,r.order_id as conversation_id,r.path,
      greatest(o.delivered_at,o.delivery_email_sent_at,r.sent_at)+make_interval(hours=>p_hours) as due
    from public.delivery_attachment_receipts r
    join public.order_messages m on m.id=r.message_id and m.order_id=r.order_id and m.attachment_path=r.path
    join public.orders o on o.id=r.order_id
    join public.order_email_jobs j on j.order_id=o.id and j.kind='delivery'
    where o.status='delivered' and o.delivered_at is not null and o.delivery_email_sent_at is not null
      and j.status='sent' and m.attachment_deleted_at is null
    union all
    select 'support',m.id,t.id,m.attachment_path,t.closed_at+make_interval(days=>p_support_days)
    from public.support_messages m join public.support_tickets t on t.id=m.ticket_id
    where t.status='closed' and t.closed_at is not null and m.attachment_path is not null and m.attachment_deleted_at is null
  ), batch as (
    select p.*,exists(select 1 from storage.objects s where s.bucket_id='chat-attachments' and s.name=p.path) as object_present
    from possible p left join public.chat_cleanup_claims c on c.path=p.path
    where p.due<=now() and (c.path is null or (c.completed_at is null and c.lease_until<=now()))
      and p.path ~ ('^'||p.scope||'/'||p.conversation_id::text||'/[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}[.](jpg|png|webp)$')
      and not exists(select 1 from public.order_messages x where x.attachment_path=p.path and (p.scope<>'orders' or x.id<>p.message_id))
      and not exists(select 1 from public.support_messages x where x.attachment_path=p.path and (p.scope<>'support' or x.id<>p.message_id))
    order by p.due,p.path limit 50
  ) select coalesce(jsonb_agg(to_jsonb(b)),'[]') into candidates from batch b;
  if p_preview then return candidates; end if;
  with reserved as (
    insert into public.chat_cleanup_claims(path,scope,message_id,token,lease_until)
      select b.path,b.scope,b.message_id,gen_random_uuid(),now()+interval '30 minutes'
      from jsonb_to_recordset(candidates) as b(path text,scope text,message_id uuid)
      order by b.path
    on conflict(path) do update set token=excluded.token,lease_until=excluded.lease_until
      where chat_cleanup_claims.completed_at is null and chat_cleanup_claims.lease_until<=now()
        and chat_cleanup_claims.message_id=excluded.message_id and chat_cleanup_claims.scope=excluded.scope
    returning path,token
  ) select coalesce(jsonb_agg(b || jsonb_build_object('token',r.token)),'[]') into claimed
    from jsonb_array_elements(candidates) b join reserved r on r.path=b->>'path';
  return claimed;
end $$;

create function public.finish_chat_cleanup(p_tokens uuid[]) returns integer
language plpgsql security definer set search_path='' as $$
declare job public.chat_cleanup_claims%rowtype; n integer:=0;
begin
  for job in select * from public.chat_cleanup_claims where token=any(p_tokens) and completed_at is null for update loop
    if exists(select 1 from storage.objects where bucket_id='chat-attachments' and name=job.path) then continue; end if;
    if job.scope='orders' then
      update public.order_messages set attachment_path=null,attachment_type=null,attachment_name=null,attachment_deleted_at=now(),
        message=coalesce(nullif(message,''),'Anexo expirado.') where id=job.message_id and attachment_path=job.path;
    else
      update public.support_messages set attachment_path=null,attachment_type=null,attachment_name=null,attachment_deleted_at=now(),
        message=coalesce(nullif(message,''),'Anexo expirado.') where id=job.message_id and attachment_path=job.path;
    end if;
    if not found then raise exception 'A referência do anexo mudou.'; end if;
    update public.chat_cleanup_claims set completed_at=now() where path=job.path;
    n:=n+1;
  end loop;
  return n;
end $$;

-- Keep historical review metadata readable, prevent new associations through the Data API.
create function public.freeze_review_attachment() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.attachment_path is null and new.attachment_type is null and new.attachment_name is null then return new; end if;
  elsif row(new.attachment_path,new.attachment_name,new.attachment_type) is not distinct from
        row(old.attachment_path,old.attachment_name,old.attachment_type) then return new;
  end if;
  raise exception 'Avaliações não aceitam novos anexos.';
end $$;
create trigger freeze_review_attachment before insert or update of attachment_path,attachment_name,attachment_type on public.feedbacks
 for each row execute function public.freeze_review_attachment();
create policy "No review image uploads" on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id<>'review-attachments');
create policy "No review image overwrites" on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id<>'review-attachments') with check(bucket_id<>'review-attachments');

revoke all on function public.guard_chat_attachment_reference(), public.freeze_review_attachment(),
 public.finish_delivery_image_email(uuid,uuid,uuid,text),public.chat_cleanup_batch(integer,integer,boolean),
 public.finish_chat_cleanup(uuid[]) from public,anon,authenticated;
grant execute on function public.finish_delivery_image_email(uuid,uuid,uuid,text),
 public.chat_cleanup_batch(integer,integer,boolean),public.finish_chat_cleanup(uuid[]) to service_role;
commit;
