// Executado por test:postgres exclusivamente no contêiner efêmero da suíte.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = function checkPolicyOptimization({ sql, migrate, ids, create }) {
  const other = randomUUID(), server = randomUUID();
  const buyerOrder = randomUUID(), otherOrder = randomUUID();
  const name = 'Consultar propria permissao';
  sql(`create policy "${name}" on public.admins for select to authenticated using ((select auth.uid()) = user_id)`);
  const policies = () => JSON.parse(sql(`select jsonb_agg(to_jsonb(p) order by tablename,policyname)
    from pg_policies p where schemaname='public' and policyname <> '${name}'`));
  const before = policies();
  const setup = `begin;
    grant usage on schema auth to anon, authenticated;
    grant select on public.orders, public.order_items, public.notifications, public.support_tickets to anon,authenticated;
    grant update on public.notifications to authenticated;
    insert into auth.users(id,email) values('${other}','second@example.invalid');
    insert into public.notifications(user_id,title,body)
      values ('${ids.user}','RLS fixture','A'), ('${other}','RLS fixture','B');
    insert into public.support_tickets(user_id,subject)
      values ('${ids.user}','RLS fixture'), ('${other}','RLS fixture');
    insert into public.game_servers(id,game_name,name,join_url)
      values ('${server}','Teste','Servidor','https://example.invalid/game');`;
  function visibility(role, user) {
    const data = sql(`${setup}
      ${create(buyerOrder,ids.user)}; ${create(otherOrder,other)};
      set local role ${role}; select set_config('request.jwt.claim.sub','${user}',true);
      select jsonb_build_object(
        'orders',(select count(*) from orders where checkout_token in ('${buyerOrder}','${otherOrder}')),
        'items',(select count(*) from order_items i join orders o on o.id=i.order_id where o.checkout_token in ('${buyerOrder}','${otherOrder}')),
        'support',(select count(*) from support_tickets where subject='RLS fixture'),
        'notifications',(select count(*) from notifications where title='RLS fixture'),
        'foreignNotifications',(select count(*) from notifications where title='RLS fixture' and user_id<>auth.uid()));
      rollback;`).split('\n').at(-1);
    return JSON.parse(data);
  }
  function verifyRoles() {
    for (const user of [ids.user, other]) {
      assert.deepEqual(visibility('authenticated',user),
        {orders:1,items:1,support:1,notifications:1,foreignNotifications:0});
      const writes = sql(`${setup} set local role authenticated; select set_config('request.jwt.claim.sub','${user}',true);
        with changed as (update notifications set read_at=now() where title='RLS fixture' returning user_id)
          select jsonb_build_array(count(*),bool_and(user_id=auth.uid())) from changed;
        select public.set_product_preference('${ids.a}','favorite',true)->>'user_id';
        select public.report_game_server('${server}','cannot_join','') = public.report_game_server('${server}','cannot_join','');
        select count(*) from admins; rollback;`).split('\n');
      assert.deepEqual(JSON.parse(writes.at(-4)),[1,true]);
      assert.deepEqual(writes.slice(-3),[user,'t','0']);
    }
    assert.deepEqual(visibility('authenticated',ids.admin),
      {orders:2,items:2,support:2,notifications:0,foreignNotifications:0});
    assert.deepEqual(visibility('anon',''),
      {orders:0,items:0,support:0,notifications:0,foreignNotifications:0});
    const acl = sql(`select has_function_privilege('anon','public.report_game_server(uuid,text,text)','EXECUTE')
      or has_function_privilege('anon','public.set_product_preference(uuid,text,boolean)','EXECUTE')`);
    assert.equal(acl,'f');
  }

  // Mesmo plano de leitura sob RLS, com a distribuição e os papéis idênticos nas duas versões.
  function notificationPlan() {
    const raw = sql(`${setup}
      insert into notifications(user_id,title,body) select case when n%2=0 then '${ids.user}'::uuid else '${other}'::uuid end,'bench','x'
      from generate_series(1,10000) n;
      analyze notifications; set local role authenticated; select set_config('request.jwt.claim.sub','${ids.user}',true);
      explain (analyze, buffers, format json) select count(*) from notifications where title='bench';
      rollback;`);
    return JSON.parse(raw.slice(raw.indexOf('[')))[0];
  }

  verifyRoles();
  const oldPlan = notificationPlan();
  migrate();
  const after = policies();
  const normalize = expr => expr?.replaceAll('( SELECT auth.uid() AS uid)', 'auth.uid()') ?? null;
  assert.equal(after.length, before.length);
  let optimized = 0;
  for (let i = 0; i < before.length; i++) {
    if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) optimized++;
    for (const policy of [before[i], after[i]]) {
      policy.qual = normalize(policy.qual);
      policy.with_check = normalize(policy.with_check);
    }
    assert.deepEqual(after[i], before[i]);
  }
  assert.equal(optimized,29);
  assert.equal(sql(`select count(*) from pg_policies where tablename='admins' and policyname='${name}'`),'0');
  verifyRoles();
  const newPlan = notificationPlan();
  const nodes = plan => [plan,...(plan.Plans ?? []).flatMap(nodes)];
  const init = result => nodes(result.Plan).filter(node => node['Parent Relationship'] === 'InitPlan');
  assert.equal(init(oldPlan).length,0);
  assert.deepEqual(init(newPlan).map(node => node['Actual Loops']),[1]);
  console.log('RLS isolated plan', JSON.stringify({rows:10000, initPlansBefore:0, initPlanLoopsAfter:1,
    beforeMs:oldPlan['Execution Time'], afterMs:newPlan['Execution Time']}));
};
