import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registration } from '../testing/fakes';
import { candidateRecipients, confirmMembership, selectTargets } from './recipients';

describe('candidateRecipients', () => {
  it('drops the authors and duplicates', () => {
    assert.deepEqual(
      candidateRecipients(['author', 'partner', 'partner', 'grandma'], new Set(['author'])),
      ['partner', 'grandma'],
    );
  });

  it('keeps everyone when no author is known (items from before authors were stamped)', () => {
    assert.deepEqual(candidateRecipients(['author', 'partner'], new Set()), ['author', 'partner']);
  });
});

describe('confirmMembership', () => {
  it('keeps only users whose profile still lists the baby', () => {
    const babiesByUser = new Map([
      ['partner', ['baby-1', 'baby-2']],
      ['left', ['baby-2']],
    ]);

    assert.deepEqual(
      confirmMembership(['partner', 'left', 'no-profile'], babiesByUser, 'baby-1'),
      ['partner'],
    );
  });
});

describe('selectTargets', () => {
  const recipients = new Set(['partner', 'grandma']);

  it('sends once to every browser only recipients hold', () => {
    const targets = selectTargets(
      [
        registration('partner', 'fid-p1'),
        registration('partner', 'fid-p2'),
        registration('grandma', 'fid-g'),
        registration('author', 'fid-a'),
      ],
      recipients,
    );

    assert.deepEqual(targets.map((target) => target.fid).sort(), ['fid-g', 'fid-p1', 'fid-p2']);
  });

  it('skips a shared browser the author registered after the recipient', () => {
    const targets = selectTargets(
      [registration('partner', 'fid-shared', 1_000), registration('author', 'fid-shared', 2_000)],
      recipients,
    );

    assert.deepEqual(targets, []);
  });

  it('skips a shared browser when the author and recipient registered at the same time', () => {
    for (const copies of [
      [registration('partner', 'fid-shared', 1_000), registration('author', 'fid-shared', 1_000)],
      [registration('author', 'fid-shared', 1_000), registration('partner', 'fid-shared', 1_000)],
    ]) {
      assert.deepEqual(selectTargets(copies, recipients), []);
    }
  });

  it('sends to a shared browser the recipient registered after the author', () => {
    const recipientCopy = registration('partner', 'fid-shared', 2_000);
    const targets = selectTargets([recipientCopy, registration('author', 'fid-shared', 1_000)], recipients);

    assert.deepEqual(targets, [recipientCopy]);
  });

  it('sends once to a browser two recipients share, as its latest user', () => {
    const latest = registration('grandma', 'fid-shared', 3_000);
    const targets = selectTargets([registration('partner', 'fid-shared', 1_000), latest], recipients);

    assert.deepEqual(targets, [latest]);
  });

  it('skips a browser someone outside the family registered after the recipient', () => {
    // The partner signed out offline, so their delete is still queued, and a
    // stranger then signed in on that browser and turned push on: same FID.
    const targets = selectTargets(
      [registration('partner', 'fid-kiosk', 1_000), registration('stranger', 'fid-kiosk', 2_000)],
      recipients,
    );

    assert.deepEqual(targets, []);
  });

  it('skips a browser a recipient and an outsider registered at the same time', () => {
    const targets = selectTargets(
      [registration('stranger', 'fid-kiosk', 1_000), registration('partner', 'fid-kiosk', 1_000)],
      recipients,
    );

    assert.deepEqual(targets, []);
  });

  it('sends to a browser the recipient registered after an outsider', () => {
    const recipientCopy = registration('partner', 'fid-kiosk', 2_000);
    const targets = selectTargets([registration('stranger', 'fid-kiosk', 1_000), recipientCopy], recipients);

    assert.deepEqual(targets, [recipientCopy]);
  });
});
