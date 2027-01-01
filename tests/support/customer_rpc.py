"""Lebensdauer der lokalen RPCs im Kunden-Browsertest beobachten."""


def observe_customer_rpc(sdk):
    # Erst nach dem Lesen des Antwortinhalts ist der Aufruf abgeschlossen.
    # Der EventSource-Kanal bleibt immer offen und zählt hier nicht als RPC.
    return sdk + b"""
    (() => {
      const create = window.supabase.createClient;
      const state = window.customerTestRpc = {started: 0, pending: 0, last: 0};
      window.supabase.createClient = (...args) => {
        const client = create(...args);
        const rpc = client.rpc.bind(client);
        client.rpc = async (...params) => {
          state.started++;
          state.pending++;
          try {
            return await rpc(...params);
          } finally {
            state.pending--;
            state.last = performance.now();
          }
        };
        return client;
      };
    })();
    """


def wait_customer_rpc(page):
    # Auch Folgeabrufe durch eine neue Revision vor dem Seitenwechsel abschliessen.
    page.wait_for_function("""() => {
      const state = window.customerTestRpc;
      return state?.started > 0 && state.pending === 0 && performance.now() - state.last >= 250
        && AH_SYNC.phase === 'ready' && !AH_SYNC.outbox.length && !AH_SYNC.conflict;
    }""", timeout=15000)
