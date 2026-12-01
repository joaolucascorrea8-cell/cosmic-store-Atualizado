-- O dono da linha e as condições correlacionadas continuam sendo avaliados por linha.
-- Apenas a identidade da sessão, estável no statement, passa a ser um InitPlan.
begin;
set local lock_timeout = '2s';
set local search_path = pg_catalog, public;

-- Use a definição local: instalações existentes podem ter condições adicionais
-- (por exemplo, orders.chat_closed_at). ALTER preserva papéis, comando e modo.
do $policies$
declare
  policy record;
  predicate text;
  rewritten text;
  clauses text;
begin
  for policy in
    select p.* from (values
      ('admins', 'Limit client admin role visibility'),
      ('admins', 'Read own admin role'),
      ('chat_bans', 'Usuario ve proprio banimento'),
      ('chat_mutes', 'Usuario ve proprio bloqueio'),
      ('customer_product_preferences', 'Preferencias proprias'),
      ('feedbacks', 'Cliente avalia pedido entregue'),
      ('feedbacks', 'Cliente edita propria avaliacao'),
      ('feedbacks', 'Todos veem feedbacks publicados'),
      ('global_messages', 'Autor ou admin apaga mensagem global'),
      ('global_messages', 'Logados escrevem no chat global'),
      ('message_reports', 'Usuario denuncia mensagem'),
      ('notifications', 'Usuario marca notificacao'),
      ('notifications', 'Usuario ve notificacoes'),
      ('order_additional_payments', 'Cliente consulta recebimentos extras'),
      ('order_items', 'Cliente e admin veem itens'),
      ('order_messages', 'Participantes enviam no chat do pedido'),
      ('order_messages', 'Participantes veem chat do pedido'),
      ('order_refunds', 'Cliente consulta valores devolvidos'),
      ('orders', 'Cliente e admin veem pedidos'),
      ('profiles', 'Usuario atualiza o proprio perfil'),
      ('profiles', 'Usuario cria o proprio perfil'),
      ('robux_account_order_details', 'Owner safe account details'),
      ('robux_account_policy_acceptances', 'Own account policy acceptance'),
      ('robux_orders', 'Cliente e admin veem pedido Robux'),
      ('server_reports', 'Relatos proprios ou admin'),
      ('support_messages', 'Participantes escrevem suporte'),
      ('support_messages', 'Participantes veem mensagens suporte'),
      ('support_tickets', 'Cliente abre ticket'),
      ('support_tickets', 'Cliente ve proprios tickets')
    ) as audited(tablename, policyname)
    join pg_policies p using (tablename, policyname)
    where p.schemaname = 'public'
    order by p.tablename, p.policyname
  loop
    clauses := '';
    foreach predicate in array array[policy.qual, policy.with_check] loop
      if predicate is not null then
        -- Os predicados revisados comparam a identidade à esquerda ou à direita.
        -- Recuse texto/identificadores literais com esse nome caso haja drift.
        if exists (
          select 1 from regexp_matches(predicate, $quoted$('(?:[^']|'')*'|"(?:[^"]|"")*")$quoted$, 'g') as m(token)
          where strpos(m.token[1], 'auth.uid()') > 0
        ) then
          raise exception 'Revise o predicado %.%', policy.tablename, policy.policyname;
        end if;
      end if;
    end loop;
    if policy.qual is not null then
      rewritten := replace(replace(policy.qual, '= auth.uid()', '= (select auth.uid())'),
                                                'auth.uid() =', '(select auth.uid()) =');
      if rewritten <> policy.qual then clauses := format(' using (%s)', rewritten); end if;
    end if;
    if policy.with_check is not null then
      rewritten := replace(replace(policy.with_check, '= auth.uid()', '= (select auth.uid())'),
                                                      'auth.uid() =', '(select auth.uid()) =');
      if rewritten <> policy.with_check then clauses := clauses || format(' with check (%s)', rewritten); end if;
    end if;
    if clauses <> '' then
      execute format('alter policy %I on public.%I%s', policy.policyname, policy.tablename, clauses);
    end if;
  end loop;
end
$policies$;

-- Instalações anteriores à migration de admins podem ter uma cópia adicional.
-- Só remover a política legada se ambas permitirem exatamente leitura do cargo próprio.
do $cleanup$
begin
  if exists (
    select 1 from pg_policies legacy join pg_policies canonical
      using (schemaname, tablename, roles, cmd, permissive)
    where legacy.schemaname = 'public' and legacy.tablename = 'admins'
      and legacy.policyname = 'Consultar propria permissao'
      and canonical.policyname = 'Read own admin role'
      and legacy.roles = array['authenticated']::name[] and legacy.cmd = 'SELECT'
      and legacy.permissive = 'PERMISSIVE'
      and legacy.qual = '(( SELECT auth.uid() AS uid) = user_id)'
      and canonical.qual = '(user_id = ( SELECT auth.uid() AS uid))'
  ) then
    drop policy "Consultar propria permissao" on public.admins;
  end if;
end
$cleanup$;
commit;
