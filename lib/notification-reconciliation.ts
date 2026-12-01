// Inserts arrive through Realtime. Keep fast polling while the subscription is unavailable.
export function startNotificationReconciliation(read: (announce: boolean) => Promise<void>) {
  let subscribed = false;
  let stopped = false;
  let running = false;
  let pending: boolean | undefined;

  async function request(announce = true) {
    if (stopped) return;
    if (running) {
      pending = Boolean(pending || announce);
      return;
    }
    running = true;
    try {
      await read(announce);
    } finally {
      running = false;
      if (pending !== undefined) {
        const next = pending;
        pending = undefined;
        void request(next);
      }
    }
  }

  let timer = setInterval(request, 3_500);
  return {
    request,
    setSubscribed(ready: boolean) {
      if (stopped || subscribed === ready) return;
      subscribed = ready;
      clearInterval(timer);
      timer = setInterval(request, ready ? 30_000 : 3_500);
      void request();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
