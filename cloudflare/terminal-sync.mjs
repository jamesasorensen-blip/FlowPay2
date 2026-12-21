// Persist only known provider codes. A suspended job requires explicit review.
const terminal = ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'USER_PERMISSION_REVOKED',
  'USER_ACCOUNT_REVOKED', 'ITEM_ACCESS_REVOKED', 'ITEM_CONSENT_REVOKED'];
export const suspended = code => terminal.includes(code);
export const eligible = "COALESCE(last_error_code,'') NOT IN (" +
  terminal.map(code => "'" + code + "'").join(',') + ")";
export function terminalEvent(event) {
  if (event.webhook_type !== 'ITEM') return null;
  const code = event.webhook_code === 'ERROR' ? event.error?.error_code : event.webhook_code;
  return suspended(code) ? code : null;
}
