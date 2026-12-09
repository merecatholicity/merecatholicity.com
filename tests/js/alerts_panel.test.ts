/* The Operations admin screens (2026-09-16; retargeted to app/views/admin_ops.ts
 * in Admin UI Slice S-C, 2026-12-08): the Alerts screen and the worker's settings
 * door agree on the five keys, the address is validated by the ONE rule
 * (Domain.Ops.isEmailAddress through the membrane) on both ends, webhook URLs
 * opt out of sessionStorage drafts (`draft: false`, #22 Note 1), Send test alert
 * disables while Channels is dirty (no hidden save), and Health reads /admin/health
 * and backs up through /backup without swallowing backup failures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ops = readFileSync(join(root, 'app', 'views', 'admin_ops.ts'), 'utf8');
const door = readFileSync(join(root, 'comments-worker', 'src', 'routes', 'admin.ts'), 'utf8');
const core = readFileSync(join(root, 'app', 'core.ts'), 'utf8');
const KEYS = ['alert_email', 'alert_email_on', 'alert_discord_webhook', 'alert_discord_on', 'alert_dm_on'];
const WEBHOOK_KEYS = ['alert_discord_webhook', 'discord_forum_webhook', 'discord_feed_webhook'];

test('every alert key the Alerts screen saves is a key the settings door allows', () => {
  /* anchored on the declaration, not its type (2026-09-17) */
  const allowed = door.slice(door.indexOf('const allowed'), door.indexOf('};', door.indexOf('const allowed')));
  for (const k of KEYS) {
    assert.ok(new RegExp('\\b' + k + ': 1').test(allowed), k + ' is in the door\'s allowed map');
    assert.ok(new RegExp("key:\\s*'" + k + "'").test(ops), k + ' is bound in admin_ops.ts');
  }
  /* the switches are normalised to 1/0 at the door, like every other switch */
  assert.match(door, /k === 'alert_email_on' \|\| k === 'alert_discord_on' \|\| k === 'alert_dm_on'\) v = \(v === '1' \|\| v === 'true'\) \? '1' : '0'/);
});

test('the address is validated by the one kernel rule on both ends, and Send test alert disables while Channels is dirty', () => {
  assert.match(core, /export const opsIsEmailAddress = \(v: unknown\): boolean => Ops\.isEmailAddress\(/, 'the membrane erases the kernel rule once');
  assert.match(ops, /window\.mcCore\.opsIsEmailAddress\(/, 'the screen asks the membrane, never a regex of its own');
  assert.doesNotMatch(ops, /\[\^\\s@\]\+@/, 'no re-inlined email regex in the client');
  assert.match(door, /if \(v && !OpsK\.isEmailAddress\(v\)\) return json\(\{ ok: false, error: 'That is not a valid email address\.' \}, 400\)/, 'the door refuses with its sentence');
  assert.match(ops, /adminWrite\(kit,\s*'\/admin\/alert-test'/, 'the button presses the test door via adminWrite');
  assert.match(door, /async function handleAlertTest\(request: Request, env: Env\)/);
  assert.match(ops, /Save your changes to test them/, 'Test card shows dirty-disable help while Channels is dirty');
  assert.match(ops, /if \(!kit \|\| this\.testing \|\| this\._channels\.isDirty\) return;/, 'Send test alert refuses to run while Channels is dirty (no hidden save)');
  assert.match(ops, /disabled:\s*dirty \|\| this\._channels\.saving/, 'Send test alert button is disabled while Channels is dirty');
});

test('credential webhook URL fields set draft: false so they never persist to sessionStorage (#22 Note 1)', () => {
  for (const k of WEBHOOK_KEYS) {
    assert.match(
      ops,
      new RegExp("\\{[^{}]*key:\\s*'" + k + "'[^{}]*draft:\\s*false[^{}]*\\}"),
      k + ' sets draft: false on its FieldDef',
    );
  }
});

test('the Health screen reads the one health object and its Back up now runs the documented door', () => {
  assert.match(ops, /adminRead\(kit,\s*'\/admin\/health'/, 'the screen reads POST /admin/health via adminRead');
  assert.match(door, /async function handleOpsHealth\(request: Request, env: Env\)/);
  assert.match(door, /return json\(\{ ok: true, health: await readOps\(env\) \}, 200\)/, 'the door serves ops.ts readOps, nothing of its own');
  assert.match(ops, /adminWrite\(kit,\s*'\/backup'/, 'Back up now presses POST /backup via adminWrite');
  for (const field of ['heartbeat', 'object', 'open', 'webtest', 'backup']) {
    assert.match(ops, new RegExp('h\\.' + field + '\\b'), 'the screen shows ' + field);
  }
  assert.match(ops, /if \(bk && bk\.error\) return 'Backup failed: ' \+ bk\.error;/, 'a failed backup is read on screen, never swallowed');
});
