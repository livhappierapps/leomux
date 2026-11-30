import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'buffer';
import { Framer, encode, MAX_LINE } from './protocol';

test('NDJSON survives split multibyte UTF-8 and merged TCP reads', () => {
  const data = Buffer.from(encode({ type: 'output', id: 'a', stream: 'pty', data: 'héllo 🎙\nworld' }) + encode({ type: 'pong' }));
  const f = new Framer(); const messages = [];
  for (const byte of data) messages.push(...f.feed(Buffer.from([byte])));
  assert.deepEqual(messages, [{ type: 'output', id: 'a', stream: 'pty', data: 'héllo 🎙\nworld' }, { type: 'pong' }]);
});
test('invalid schemas, old protocol and complete/incomplete oversize frames fail closed', () => {
  for (const bad of ['[]\n', '{"type":"decision"}\n', '{"type":"hello","ok":true,"version":1,"session_id":"x"}\n'])
    assert.throws(() => new Framer().feed(Buffer.from(bad)));
  assert.throws(() => new Framer().feed(Buffer.from(' '.repeat(MAX_LINE) + '\n')));
  assert.throws(() => new Framer().feed(Buffer.from(' '.repeat(MAX_LINE + 1))));
  assert.throws(() => encode({ data: 'x'.repeat(MAX_LINE) }));
});
test('native approval payload fields roundtrip without executing anything', () => {
  const proposal = { type: 'proposed', id: 'a', cmd: 'pwd', reason: 'test', risk: { level: 'low', tags: [] },
    nonce: '01'.repeat(32), cmd_hash: '02'.repeat(32), session_id: '03'.repeat(16), deadline: 99999, timeout: 60 };
  assert.deepEqual(new Framer().feed(Buffer.from(encode(proposal))), [proposal]);
});
test('Hermes-style subarray (plain Uint8Array result) still decodes UTF-8 lines', () => {
  // On Hermes, Buffer#subarray returns a plain Uint8Array whose toString() is "123,34,...".
  const proto = Buffer.prototype as unknown as { subarray: (s?: number, e?: number) => Uint8Array };
  const original = proto.subarray;
  proto.subarray = function (this: Uint8Array, s?: number, e?: number) {
    return new Uint8Array(this.buffer, this.byteOffset, this.length).subarray(s, e);
  };
  try {
    const data = Buffer.from(encode({ type: 'output', id: 'a', stream: 'pty', data: '\u001b[0;32mok; é\u001b[0m' }) + encode({ type: 'pong' }));
    const f = new Framer(); const messages = [];
    for (let i = 0; i < data.length; i += 7) messages.push(...f.feed(Uint8Array.prototype.slice.call(data, i, i + 7)));
    assert.deepEqual(messages, [{ type: 'output', id: 'a', stream: 'pty', data: '\u001b[0;32mok; é\u001b[0m' }, { type: 'pong' }]);
  } finally { proto.subarray = original; }
});
test('stray non-JSON lines and CRLF are skipped, not fatal', () => {
  const f = new Framer();
  assert.deepEqual(f.feed(Buffer.from('Leo server is running; ok\r\n' + encode({ type: 'pong' }).replace('\n', '\r\n'))), [{ type: 'pong' }]);
  assert.equal(f.skipped, 1);
});
