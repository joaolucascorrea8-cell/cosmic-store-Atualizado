import test from "node:test";
import assert from "node:assert/strict";
import { startNotificationReconciliation } from "../lib/notification-reconciliation";

test("dois minutos sem eventos preservam o fallback rápido e reduzem leituras com Realtime", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let reads = 0;
  const sync = startNotificationReconciliation(async () => { reads++; });
  async function advance(duration: number) {
    for (let elapsed = 0; elapsed < duration; elapsed += 500) {
      t.mock.timers.tick(500);
      await Promise.resolve();
    }
  }
  await advance(120_000);
  assert.equal(reads, 34);
  sync.setSubscribed(true);
  assert.equal(reads, 35); // reconcile any messages missed while joining
  await advance(120_000);
  assert.equal(reads - 35, 4);
  sync.setSubscribed(false);
  const disconnected = reads;
  await advance(7_000);
  assert.equal(reads - disconnected, 2);
  sync.stop();
  await advance(30_000);
  assert.equal(reads - disconnected, 2);
});

test("consultas simultâneas reconciliam uma vez depois da leitura pendente", async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const announcements: boolean[] = [];
  const sync = startNotificationReconciliation(async announce => {
    announcements.push(announce);
    await gate;
  });
  try {
    const first = sync.request(false);
    void sync.request(false);
    void sync.request();
    void sync.request(false);
    assert.deepEqual(announcements, [false]);
    finish();
    await first;
    assert.deepEqual(announcements, [false, true]);
  } finally {
    sync.stop();
  }
});
