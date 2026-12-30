'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const security = require('../electron/lib/security.cjs');
const osAgent = require('../electron/ipc/os-agent.cjs');

test('isSafeExternalUrl allows only http(s)', () => {
  assert.equal(security.isSafeExternalUrl('https://openrouter.ai/keys'), true);
  assert.equal(security.isSafeExternalUrl('http://localhost:5173'), true);
  assert.equal(security.isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(security.isSafeExternalUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(security.isSafeExternalUrl('smb://attacker/share'), false);
  assert.equal(security.isSafeExternalUrl(''), false);
  assert.equal(security.isSafeExternalUrl(null), false);
});

test('isLoopbackHttpUrl accepts loopback hosts only', () => {
  assert.equal(security.isLoopbackHttpUrl('http://localhost:5173'), true);
  assert.equal(security.isLoopbackHttpUrl('http://127.0.0.1:3000/app'), true);
  assert.equal(security.isLoopbackHttpUrl('http://[::1]:8080'), true);
  assert.equal(security.isLoopbackHttpUrl('http://localhost.evil.com'), false);
  assert.equal(security.isLoopbackHttpUrl('https://example.com'), false);
  assert.equal(security.isLoopbackHttpUrl('file:///etc/passwd'), false);
});

test('resolveWithin blocks path traversal', () => {
  const root = path.resolve('/srv/project');
  assert.equal(security.resolveWithin(root, '/index.html'), path.join(root, 'index.html'));
  assert.equal(security.resolveWithin(root, '/assets/app.js'), path.join(root, 'assets', 'app.js'));
  assert.equal(security.resolveWithin(root, '/../../etc/passwd'), null);
  assert.equal(security.resolveWithin(root, '\\..\\..\\Windows\\win.ini'), null);
  // Percent-encoded traversal is not decoded here, so it stays confined to root.
  const encoded = security.resolveWithin(root, '/..%2f..%2fetc/passwd');
  assert.ok(encoded === null || encoded.startsWith(root + path.sep));
});

test('escapeHtml and serializeForScript neutralize markup', () => {
  assert.equal(security.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  const serialized = security.serializeForScript('</script><script>alert(1)</script>');
  assert.equal(serialized.includes('</script>'), false);
  assert.equal(serialized.includes('<'), false);
  // It must still round-trip as a JS string literal.
  assert.equal(JSON.parse(serialized), '</script><script>alert(1)</script>');
});

test('isTrustedEvent accepts only main frame of trusted webContents', () => {
  const fakeWc = { id: 42, once() {} };
  security.trustWebContents(fakeWc);

  const mainFrame = { routingId: 0, processId: 7 };
  const sender = { id: 42, mainFrame };
  assert.equal(security.isTrustedEvent({ sender, senderFrame: { routingId: 0, processId: 7 } }), true);
  // Sub-frame (iframe / webview) inside a trusted window is rejected.
  assert.equal(security.isTrustedEvent({ sender, senderFrame: { routingId: 9, processId: 7 } }), false);
  // Different process is rejected.
  assert.equal(security.isTrustedEvent({ sender, senderFrame: { routingId: 0, processId: 8 } }), false);
  // Untrusted webContents id is rejected.
  assert.equal(
    security.isTrustedEvent({ sender: { id: 99, mainFrame }, senderFrame: { routingId: 0, processId: 7 } }),
    false,
  );
  // Missing frame data is rejected.
  assert.equal(security.isTrustedEvent({ sender }), false);
  assert.equal(security.isTrustedEvent({}), false);
});

test('sanitizeOsAction enforces the allowlist and parameter shapes', () => {
  assert.deepEqual(osAgent.sanitizeOsAction('mouse_move', { x: 10.4, y: 20.6 }), {
    action: 'mouse_move',
    params: { x: 10, y: 21 },
  });
  assert.deepEqual(osAgent.sanitizeOsAction('left_click', {}), { action: 'left_click', params: {} });
  assert.deepEqual(osAgent.sanitizeOsAction('right_click'), { action: 'right_click', params: {} });
  assert.deepEqual(osAgent.sanitizeOsAction('type_text', { text: 'hello' }), {
    action: 'type_text',
    params: { text: 'hello' },
  });

  // Unknown actions and injection attempts are rejected.
  assert.equal(osAgent.sanitizeOsAction('exec', { text: 'calc.exe' }), null);
  assert.equal(osAgent.sanitizeOsAction('__proto__', {}), null);
  assert.equal(osAgent.sanitizeOsAction('mouse_move', { x: '1; calc.exe', y: 2 }), null);
  assert.equal(osAgent.sanitizeOsAction('mouse_move', { x: -5, y: 2 }), null);
  assert.equal(osAgent.sanitizeOsAction('mouse_move', { x: 1e9, y: 2 }), null);
  assert.equal(osAgent.sanitizeOsAction('mouse_move', {}), null);
  assert.equal(osAgent.sanitizeOsAction('type_text', { text: '' }), null);
  assert.equal(osAgent.sanitizeOsAction('type_text', { text: 'x'.repeat(10001) }), null);
  assert.equal(osAgent.sanitizeOsAction('type_text', { text: 123 }), null);
});

test('translateKey converts only safe key chords into SendKeys tokens', () => {
  assert.equal(osAgent.translateKey('enter'), '{ENTER}');
  assert.equal(osAgent.translateKey('CTRL+Shift+S'), '^+s');
  assert.equal(osAgent.translateKey('alt+f4'), '%{F4}');
  assert.equal(osAgent.translateKey('a'), 'a');
  assert.equal(osAgent.translateKey('ctrl+enter'), '^{ENTER}');
  // Raw SendKeys payloads and shell metacharacters are rejected.
  assert.equal(osAgent.translateKey('{ENTER}'), null);
  assert.equal(osAgent.translateKey('~'), null);
  assert.equal(osAgent.translateKey('ctrl+;calc'), null);
  assert.equal(osAgent.translateKey(''), null);
  assert.equal(osAgent.translateKey(42), null);
});
