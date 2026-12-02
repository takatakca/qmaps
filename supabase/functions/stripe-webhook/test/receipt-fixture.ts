export const receiptFixture = {
  clientCreations: 0,
  lookups: 0,
  receipts: [] as Record<string, unknown>[],
};

export function createClient(_url: string, _key: string) {
  receiptFixture.clientCreations++;
  return {
    from(table: string) {
      const filters = new Map<string, string>();
      const query = {
        select: (_columns: string) => query,
        eq(column: string, value: string) {
          filters.set(column, value);
          return query;
        },
        limit: (_count: number) => query,
        maybeSingle() {
          if (table !== "merchant_billing_events" || filters.get("provider") !== "stripe" ||
              !filters.has("provider_event_id")) throw new Error("Unexpected fixture receipt lookup");
          receiptFixture.lookups++;
          const exists = receiptFixture.receipts.some(receipt => receipt.p_event_id === filters.get("provider_event_id"));
          return Promise.resolve({ data: exists ? { id: "local-fixture-receipt" } : null, error: null });
        },
      };
      return query;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name !== "qmaps_apply_stripe_billing_event") throw new Error("Unexpected fixture transaction");
      receiptFixture.receipts.push(args);
      return Promise.resolve({ data: true, error: null });
    },
  };
}
