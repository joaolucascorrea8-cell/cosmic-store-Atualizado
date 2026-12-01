import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createDatabase } from "./fixture";

test("upgrade preserva avaliações históricas com imagem e impede novas associações e uploads diretos", async () => {
  const db = await createDatabase("20261201003912_optimize_owner_policy_checks.sql");
  try {
    await db.exec(`insert into feedbacks(source,discord_message_id,author_nickname,rating,comment,attachment_path,attachment_name,attachment_type)
      values ('discord','fixture-legacy','Autora original',5,'Texto original','discord/legacy.webp','legado.webp','image/webp');
      insert into storage.objects(bucket_id,name) values('review-attachments','discord/legacy.webp');
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant insert on storage.objects to authenticated;
      create policy fixture_permissive on storage.objects for insert to authenticated with check(true)`);
    const query = "select source,author_nickname,rating,comment,attachment_path,attachment_name,attachment_type from feedbacks where discord_message_id='fixture-legacy'";
    const previous = (await db.query<{attachment_path: string}>(query)).rows;
    await db.exec(await readFile("supabase/migrations/20261201152418_delivery_attachment_retention.sql", "utf8"));
    assert.deepEqual((await db.query<{attachment_path: string}>(query)).rows, previous);
    await db.exec("update feedbacks set comment='Texto atualizado' where discord_message_id='fixture-legacy'");
    assert.equal((await db.query<{attachment_path: string}>(query)).rows[0].attachment_path, "discord/legacy.webp");
    await assert.rejects(db.exec("update feedbacks set attachment_path='novo.png' where discord_message_id='fixture-legacy'"), /anexos/);
    await assert.rejects(db.exec("insert into feedbacks(source,discord_message_id,author_nickname,rating,comment,attachment_path) values('discord','other','Outra autora',5,'Avaliação','nova.webp')"), /anexos/);
    await db.exec("set role authenticated");
    await assert.rejects(db.exec("insert into storage.objects(bucket_id,name) values('review-attachments','novo.webp')"), /row-level security/);
    await db.exec("reset role");
    assert.equal((await db.query<{n: number}>("select count(*)::int n from storage.objects where bucket_id='review-attachments'")).rows[0].n, 1);
  } finally {
    await db.close();
  }
});
