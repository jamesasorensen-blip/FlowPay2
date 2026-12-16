const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const date = vm.createContext({document:{addEventListener(){}}});
vm.runInContext(readFileSync('scripts/guest-date-format.txt', 'utf8'), date);

test('financial dates retain their calendar day and validate leap years', () => {
  assert.equal(date.guestFormatDate('2027-01-08'), '01/08/2027');
  assert.equal(date.guestFormatDate('2028-02-29'), '02/29/2028');
  assert.equal(date.guestFormatDate('2027-02-29'), '');
  assert.equal(date.guestFormatDate(null), '');
  assert.deepEqual(['2027-01-08', '2026-12-15'].sort().map(date.guestFormatDate), ['12/15/2026', '01/08/2027']);
});

test('clock times show uppercase AM and PM without seconds', () => {
  assert.equal(date.guestFormatTime('00:00'), '12:00 AM');
  assert.equal(date.guestFormatTime('12:00'), '12:00 PM');
  assert.equal(date.guestFormatTime('16:05:22'), '4:05 PM');
  assert.equal(date.guestFormatTime('28:00'), '');
});

test('timestamp offsets, midnight rollover and daylight saving use the chosen zone', () => {
  const zone = 'America/New_York';
  assert.equal(date.guestFormatTimestamp('2027-01-08T01:05:30Z', zone), '01/07/2027, 8:05 PM');
  assert.equal(date.guestFormatTimestamp('2026-03-08T01:59:00-05:00', zone), '03/08/2026, 1:59 AM');
  assert.equal(date.guestFormatTimestamp('2026-03-08T07:00:00Z', zone), '03/08/2026, 3:00 AM');
  for (const invalid of [null, '', 'invalid', '2027-02-30T00:00Z', '2027-01-01 00:00:00']) {
    assert.equal(date.guestFormatTimestamp(invalid, zone), '');
  }
});

test('known SQLite retrieval times are displayed as UTC instants', () => {
  const timestamp = '2026-12-16T16:22:36Z';
  assert.ok(date.guestFormatDatabaseTimestamp('2026-12-16 16:22:36'));
  assert.equal(date.guestFormatDatabaseTimestamp('2026-12-16 16:22:36'), date.guestFormatTimestamp(timestamp));
});
