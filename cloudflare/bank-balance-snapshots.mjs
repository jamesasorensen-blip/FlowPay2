const amount = value => Number.isFinite(value) ? value : null;

export function normalizeLiveBalances(accounts) {
  if (!Array.isArray(accounts)) throw Error("Invalid balance response");
  return accounts.map(account => ({
    id: account.account_id,
    name: account.name,
    currency: account.balances?.iso_currency_code ?? null,
    current: amount(account.balances?.current),
    available: amount(account.balances?.available),
    institution_updated_at: account.balances?.last_updated_datetime ?? null
  }));
}

export async function attachStoredBalances(db, userId, accounts) {
  if (accounts.length === 0) return accounts;
  // Order by reservation, so a slow response cannot replace a later request.
  const {results} = await db.prepare(`
    SELECT c.id AS connection_id, s.retrieved_at, s.balances_json
    FROM bank_connections c
    JOIN real_live_balance_snapshots s ON s.request_id = (
      SELECT snap.request_id FROM real_live_balance_snapshots snap
      JOIN real_live_balance_requests r ON r.id = snap.request_id
      WHERE snap.connection_id = c.id
      ORDER BY r.rowid DESC LIMIT 1
    )
    WHERE c.user_id = ?
  `).bind(userId).all();
  const snapshots = new Map(results.map(row => [row.connection_id, {
    retrievedAt: row.retrieved_at, balances: new Map(JSON.parse(row.balances_json).map(balance => [balance.id, balance]))
  }]));
  return accounts.map(account => {
    const snapshot = snapshots.get(account.connection_id);
    const live = snapshot?.balances.get(account.id);
    if (!live || live.currency !== account.currency) return {...account, balance_source: "plaid_cached"};
    return {...account, current_balance: amount(live.current), available_balance: amount(live.available),
      balance_source: "plaid_live", balance_endpoint: "/accounts/balance/get",
      balance_retrieved_at: snapshot.retrievedAt, balance_updated_at: snapshot.retrievedAt,
      institution_balance_updated_at: live.institution_updated_at ?? null};
  });
}
