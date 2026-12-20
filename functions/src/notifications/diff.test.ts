import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { babyDoc, eventDoc, measurementDoc, milestoneDoc } from '../testing/fakes';
import { authorsOf, findAdditions, listAdditions } from './diff';
import { parseBaby } from './model';

function additions(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const items = listAdditions(findAdditions(parseBaby(before), parseBaby(after))) ?? [];
  return items.map((item) => `${item.kind}:${item.uid}`);
}

describe('findAdditions', () => {
  it('finds items added to each list, by uid', () => {
    const before = babyDoc({
      eventsData: [eventDoc('e1', 'author')],
      measurementsData: [measurementDoc('m1', 'author')],
      milestonesData: [milestoneDoc('s1', 'author')],
    });
    const after = babyDoc({
      eventsData: [eventDoc('e1', 'author'), eventDoc('e2', 'author')],
      measurementsData: [measurementDoc('m1', 'author'), measurementDoc('m2', 'author')],
      milestonesData: [milestoneDoc('s1', 'author'), milestoneDoc('s2', 'author')],
    });

    assert.deepEqual(additions(before, after), ['event:e2', 'measurement:m2', 'milestone:s2']);
  });

  it('ignores an edit, which keeps the uid', () => {
    const before = babyDoc({ eventsData: [eventDoc('e1', 'author', 'האכלה', '')] });
    const after = babyDoc({ eventsData: [eventDoc('e1', 'author', 'האכלה', 'הערה חדשה')] });

    assert.deepEqual(additions(before, after), []);
  });

  it('ignores a delete', () => {
    const before = babyDoc({
      eventsData: [eventDoc('e1', 'author'), eventDoc('e2', 'author')],
      milestonesData: [milestoneDoc('s1', 'author')],
    });
    const after = babyDoc({ eventsData: [eventDoc('e2', 'author')], milestonesData: [] });

    assert.deepEqual(additions(before, after), []);
  });

  it('ignores changes to members, image, name and other fields', () => {
    const before = babyDoc({ eventsData: [eventDoc('e1', 'author')] });
    const after = {
      ...babyDoc({ name: 'שם אחר', usersUids: ['author', 'partner', 'joiner'], eventsData: [eventDoc('e1', 'author')] }),
      imageUrl: 'https://example.test/image.jpg',
    };

    assert.deepEqual(additions(before, after), []);
  });

  it('treats a missing milestones list as empty, as on babies created before it', () => {
    const before = babyDoc();
    assert.equal('milestonesData' in before, false);
    const after = babyDoc({ milestonesData: [milestoneDoc('s1', 'author')] });

    assert.deepEqual(additions(before, after), ['milestone:s1']);
  });

  it('counts a duplicated uid once and skips entries without a uid', () => {
    const after = babyDoc({
      eventsData: [
        eventDoc('e1', 'author'),
        eventDoc('e1', 'author'),
        { comment: 'no uid' },
        'not a map' as unknown as Record<string, unknown>,
      ],
    });

    assert.deepEqual(additions(babyDoc(), after), ['event:e1']);
  });

  it('reads a malformed document as empty', () => {
    assert.deepEqual(additions(babyDoc(), { eventsData: 'oops', measurementsData: null }), []);
    assert.equal(listAdditions(findAdditions(parseBaby(undefined), parseBaby(null))), null);
  });
});

describe('authorsOf', () => {
  it('collects createdByUid, and nobody for items added before it existed', () => {
    const after = parseBaby(
      babyDoc({
        eventsData: [eventDoc('e1', 'author'), eventDoc('e2', undefined)],
        measurementsData: [measurementDoc('m1', 'partner')],
        milestonesData: [milestoneDoc('s1', '')],
      }),
    );
    const items = listAdditions(findAdditions(parseBaby(babyDoc()), after)) ?? [];

    assert.equal(items.length, 4);
    assert.deepEqual([...authorsOf(items)].sort(), ['author', 'partner']);
  });
});
