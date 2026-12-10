const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const code = fs.readFileSync(__dirname + '/../massugu_report_github_public/gas/Code.gs', 'utf8');

function fixture() {
  const a = 'w_' + 'a'.repeat(32), b = 'w_' + 'b'.repeat(32);
  const tokenA = a + '.' + 'a'.repeat(64), tokenB = b + '.' + 'b'.repeat(64);
  const rows = [Array(35).fill('')];
  rows[0][34] = '施工担当ID';
  for (let i = 1; i <= 51; i++) {
    const row = Array(35).fill('');
    Object.assign(row, {0: 'REPORT-' + i, 2: '2026-11-30T09:00', 3: 'CASE-' + i, 4: '同じ名前', 5: '大阪', 6: '照明', 26: '[]', 34: i === 51 ? '' : (i % 2 ? a : b)});
    rows.push(row);
  }
  const sheet = {
    getLastRow: () => rows.length, getLastColumn: () => 35,
    getRange: (row, col, n = 1, m = 1) => ({getValues: () => rows.slice(row - 1, row - 1 + n).map(r => r.slice(col - 1, col - 1 + m))})
  };
  const props = new Map([['SPREADSHEET_ID','test'],['SESSION_SECRET','secret']]);
  const context = vm.createContext({
    SpreadsheetApp: {openById: () => ({getSheetByName: () => sheet})},
    PropertiesService: {getScriptProperties: () => ({getProperty: key => props.get(key) || null})},
    Utilities: {computeDigest: (_, s) => crypto.createHash('sha256').update(s).digest(), DigestAlgorithm: {SHA_256: 1}, Charset: {UTF_8: 1}, base64EncodeWebSafe: x => Buffer.from(x).toString('base64url'), computeHmacSha256Signature: (s, k) => crypto.createHmac('sha256', k).update(s).digest()}
  });
  vm.runInContext(code, context);
  for (const [id, key] of [[a, tokenA], [b, tokenB]]) props.set('worker:' + id, JSON.stringify({name: '同じ名前', hash: context.hashToken_(key)}));
  return {c: context, props, rows, a, b, tokenA, tokenB};
}

test('same name, separate owners, older records and filters', () => {
  const {c, tokenA, tokenB, a, rows} = fixture();
  const worker = c.authenticateRequest_(tokenA);
  const first = c.workerHistory_(worker, {}), second = c.workerHistory_(worker, {before:first.next});
  assert.equal(first.reports.length, 20);
  assert.equal(second.reports.length, 5);
  assert.equal(second.next, 0);
  const all = [...first.reports, ...second.reports];
  assert.equal(new Set(all.map(r => r.id)).size, 25);
  for (const report of all) assert.equal(rows[report.row - 1][34], a);
  const own = first.reports[0], other = c.authenticateRequest_(tokenB);
  assert.ok(c.workerReport_(worker, {row: own.row, reportId: own.id}).fields.length);
  for (const action of ['photo', 'report']) assert.throws(() => c.workerReport_(other, {action, row: own.row, reportId: own.id}));
  assert.equal(c.workerHistory_(worker,{q:'case-49',month:'2026-11'}).reports.length,1);
  assert.equal(c.workerHistory_(worker,{month:'2026-12'}).reports.length,0);
  const legacy = {row: 52, reportId: 'REPORT-51'};
  assert.throws(() => c.workerReport_(worker, legacy));
  rows[51][34] = a;
  assert.ok(c.workerReport_(worker, legacy).fields.length);
});

test('disabled, forged, shared credentials and upload scope', () => {
  const {c, props, a, tokenA, tokenB} = fixture();
  const worker = c.authenticateRequest_(tokenA), other = c.authenticateRequest_(tokenB);
  const signed = c.createSessionId_('report', 'folder', worker);
  c.validateSession_('report', 'folder', signed, worker);
  assert.throws(() => c.validateSession_('report', 'folder', signed, other));
  assert.throws(() => c.validateSession_('report', 'folder', signed, null));
  assert.throws(() => c.authenticateRequest_(tokenA.slice(0,-1) + '0'));
  props.set('APP_TOKEN_SHA256', c.hashToken_('shared'));
  assert.equal(c.authenticateRequest_('shared'), null);
  assert.throws(() => c.requireWorker_(null));
  props.delete('worker:' + a);
  assert.throws(() => c.authenticateRequest_(tokenA));
});

test('administrative functions require the owner before touching storage', () => {
  const {c} = fixture();
  for (const email of ['', 'different@example.invalid']) {
    c.Session = {getActiveUser: () => ({getEmail: () => email}), getEffectiveUser: () => ({getEmail: () => 'owner@example.invalid'})};
    for (const name of ['setup','rotateAppToken','getSetupInfo','setupWorkerPortal','applyWorkerChanges']) assert.throws(() => c[name](), /管理者/);
  }
});
