import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeTransport } from '../testing/fakes';
import { deliver, MULTICAST_LIMIT } from './sender';

const DATA = { title: 'כותרת', body: 'גוף', route: '/baby-events?babyId=b', babyId: 'b', tag: 't', type: 'event' };

describe('deliver', () => {
  it('sends a data-only, high-urgency message', async () => {
    const transport = new FakeTransport();

    const report = await deliver(transport, ['fid-1', 'fid-2'], DATA);

    assert.deepEqual(report, { delivered: 2, failed: 0, unregisteredFids: [] });
    assert.deepEqual(transport.messages, [
      { fids: ['fid-1', 'fid-2'], data: DATA, webpush: { headers: { Urgency: 'high' } } },
    ]);
    assert.equal('notification' in (transport.messages[0] ?? {}), false);
  });

  it('splits targets into batches of 500 and maps results back to each FID', async () => {
    const fids = Array.from({ length: MULTICAST_LIMIT * 2 + 1 }, (_, index) => `fid-${String(index)}`);
    const transport = new FakeTransport({
      'fid-700': 'messaging/installation-id-not-registered',
      'fid-1000': 'messaging/registration-token-not-registered',
    });

    const report = await deliver(transport, fids, DATA);

    assert.deepEqual(transport.messages.map((message) => message.fids.length), [500, 500, 1]);
    assert.deepEqual(report, {
      delivered: fids.length - 2,
      failed: 2,
      unregisteredFids: ['fid-700', 'fid-1000'],
    });
  });

  it('reports other failures without marking the FID as gone', async () => {
    const transport = new FakeTransport({
      'fid-bad-payload': 'messaging/invalid-argument',
      'fid-busy': 'messaging/server-unavailable',
    });

    const report = await deliver(transport, ['fid-bad-payload', 'fid-busy', 'fid-ok'], DATA);

    assert.deepEqual(report, { delivered: 1, failed: 2, unregisteredFids: [] });
  });

  it('sends nothing when there is nobody to send to', async () => {
    const transport = new FakeTransport();

    assert.deepEqual(await deliver(transport, [], DATA), { delivered: 0, failed: 0, unregisteredFids: [] });
    assert.equal(transport.messages.length, 0);
  });
});
