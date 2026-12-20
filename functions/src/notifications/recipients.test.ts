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
  it('sends once to every browser only recipients hold', () => {
    const targets = selectTargets(
      [registration('partner', 'fid-p1'), registration('partner', 'fid-p2'), registration('grandma', 'fid-g')],
      [registration('author', 'fid-a')],
    );

    assert.deepEqual(targets.map((target) => target.fid).sort(), ['fid-g', 'fid-p1', 'fid-p2']);
  });

  it('skips a shared browser the author registered after the recipient', () => {
    const targets = selectTargets(
      [registration('partner', 'fid-shared', 1_000)],
      [registration('author', 'fid-shared', 2_000)],
    );

    assert.deepEqual(targets, []);
  });

  it('skips a shared browser when the author and recipient registered at the same time', () => {
    const targets = selectTargets(
      [registration('partner', 'fid-shared', 1_000)],
      [registration('author', 'fid-shared', 1_000)],
    );

    assert.deepEqual(targets, []);
  });

  it('sends to a shared browser the recipient registered after the author', () => {
    const recipientCopy = registration('partner', 'fid-shared', 2_000);
    const targets = selectTargets([recipientCopy], [registration('author', 'fid-shared', 1_000)]);

    assert.deepEqual(targets, [recipientCopy]);
  });

  it('sends once to a browser two recipients share, as its latest user', () => {
    const latest = registration('grandma', 'fid-shared', 3_000);
    const targets = selectTargets([registration('partner', 'fid-shared', 1_000), latest], []);

    assert.deepEqual(targets, [latest]);
  });
});
