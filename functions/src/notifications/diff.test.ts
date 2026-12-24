import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { babyDoc, eventDoc, measurementDoc, milestoneDoc, stamp, timestamp } from '../testing/fakes';
import { authorsOf, findChanges, mutationActor } from './diff';
import { parseBaby } from './model';

type Doc = Record<string, unknown>;

function changes(before: unknown, after: unknown): string[] {
  return findChanges(parseBaby(before), parseBaby(after)).map(
    ({ action, item }) => `${action} ${item.kind}:${item.uid}`,
  );
}

/** The changes from `before` to `after` of one item, in the list that holds it. */
function changeOf(list: 'eventsData' | 'measurementsData' | 'milestonesData', before: Doc, after: Doc): string[] {
  return changes(babyDoc({ [list]: [before] }), babyDoc({ [list]: [after] }));
}

describe('findChanges', () => {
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

    assert.deepEqual(changes(before, after), ['added event:e2', 'added measurement:m2', 'added milestone:s2']);
  });

  it('finds an edit of each field the app shows', () => {
    const event = eventDoc('e1', 'author', 'האכלה', '120');
    const later = timestamp('2026-12-20T08:01:00Z');
    for (const edit of [{ comment: '150' }, { comment: '' }, { time: later }, { category: { value: 'שינה' } }]) {
      assert.deepEqual(changeOf('eventsData', event, { ...event, ...edit }), ['edited event:e1']);
    }

    const measurement = measurementDoc('m1', 'author', { weight: 3.2 });
    for (const edit of [{ weight: 3.3 }, { weight: null }, { height: 50 }, { headMeasure: 35 }, { date: later }]) {
      assert.deepEqual(changeOf('measurementsData', measurement, { ...measurement, ...edit }), ['edited measurement:m1']);
    }

    const milestone = milestoneDoc('s1', 'author');
    for (const edit of [{ description: 'מילה ראשונה' }, { date: later }]) {
      assert.deepEqual(changeOf('milestonesData', milestone, { ...milestone, ...edit }), ['edited milestone:s1']);
    }
  });

  it('ignores a save that changes nothing the app shows', () => {
    // The event form drops the seconds, and the card stamps the editor's name.
    const event = { ...eventDoc('e1', 'author', 'האכלה', '120'), time: timestamp('2026-12-20T08:00:42.500Z') };
    const saved = { ...event, time: timestamp('2026-12-20T08:00:00Z'), comment: '120 ', lastEditedBy: 'Partner' };
    assert.deepEqual(changeOf('eventsData', event, saved), []);

    // Saving an old measurement writes null for a value it never had.
    const measurement = measurementDoc('m1', 'author', { weight: 3.2 });
    const legacy = Object.fromEntries(Object.entries(measurement).filter(([key]) => key !== 'headMeasure'));
    assert.deepEqual(changeOf('measurementsData', legacy, measurement), []);

    const milestone = milestoneDoc('s1', 'author', ' צעד ראשון');
    assert.deepEqual(changeOf('milestonesData', milestone, { ...milestone, description: 'צעד ראשון' }), []);
  });

  it('finds deletes, with the item as it was', () => {
    const before = babyDoc({
      eventsData: [eventDoc('e1', 'author', 'האכלה', 'הערה'), eventDoc('e2', 'author')],
      milestonesData: [milestoneDoc('s1', 'author')],
    });
    const after = babyDoc({ eventsData: [eventDoc('e2', 'author')], milestonesData: [] });

    assert.deepEqual(changes(before, after), ['deleted event:e1', 'deleted milestone:s1']);
    const [deleted] = findChanges(parseBaby(before), parseBaby(after));
    assert.equal(deleted?.item.kind === 'event' ? deleted.item.comment : null, 'הערה');
  });

  it('finds an add, an edit and a delete made in one update, and ignores reordering', () => {
    const before = babyDoc({ eventsData: [eventDoc('e1', 'author'), eventDoc('e2', 'author'), eventDoc('e3', 'author')] });
    const after = babyDoc({
      eventsData: [eventDoc('e4', 'author'), eventDoc('e3', 'author'), eventDoc('e1', 'author', 'האכלה', 'חדש')],
    });

    assert.deepEqual(changes(before, after), ['added event:e4', 'edited event:e1', 'deleted event:e2']);
  });

  it('ignores changes to members, image, name, the stamp and other fields', () => {
    const before = babyDoc({ eventsData: [eventDoc('e1', 'author')] });
    const after = {
      ...babyDoc({
        name: 'שם אחר',
        usersUids: ['author', 'partner', 'joiner'],
        eventsData: [eventDoc('e1', 'author')],
        lastMutation: stamp('author'),
      }),
      imageUrl: 'https://example.test/image.jpg',
    };

    assert.deepEqual(changes(before, after), []);
  });

  it('treats a missing milestones list as empty, as on babies created before it', () => {
    const before = babyDoc();
    assert.equal('milestonesData' in before, false);
    const after = babyDoc({ milestonesData: [milestoneDoc('s1', 'author')] });

    assert.deepEqual(changes(before, after), ['added milestone:s1']);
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

    assert.deepEqual(changes(babyDoc(), after), ['added event:e1']);
  });

  it('reads a malformed document as empty, and a malformed time as none', () => {
    assert.deepEqual(changes(babyDoc(), { eventsData: 'oops', measurementsData: null }), []);
    assert.deepEqual(changes(undefined, null), []);

    const event = eventDoc('e1', 'author');
    assert.deepEqual(changeOf('eventsData', { ...event, time: 'oops' }, { ...event, time: null }), []);
  });
});

describe('mutationActor', () => {
  const actor = (before: Doc | undefined, after: Doc | undefined): string | null =>
    mutationActor(
      parseBaby(babyDoc(before ? { lastMutation: before } : {})),
      parseBaby(babyDoc(after ? { lastMutation: after } : {})),
    );

  it('names the user of a stamp this update made or renewed', () => {
    assert.equal(actor(undefined, stamp('partner')), 'partner');
    assert.equal(actor(stamp('author'), stamp('partner', '2026-12-20T11:00:00Z')), 'partner');
    assert.equal(actor(stamp('partner'), stamp('partner', '2026-12-20T10:00:00.001Z')), 'partner');
  });

  it('names nobody for a missing stamp, or one left from an earlier change', () => {
    assert.equal(actor(undefined, undefined), null);
    assert.equal(actor(stamp('partner'), stamp('partner')), null);
    assert.equal(actor(stamp('partner'), undefined), null);
  });

  it('names nobody for a malformed stamp', () => {
    assert.equal(actor(undefined, { byUid: '', at: timestamp('2026-12-20T10:00:00Z') }), null);
    assert.equal(actor(undefined, { byUid: 'partner', at: 'yesterday' }), null);
    assert.equal(actor(undefined, { byUid: 'partner' }), null);
  });
});

describe('authorsOf', () => {
  it('collects the authors of added items, and nobody for items added before they were stamped', () => {
    const after = parseBaby(
      babyDoc({
        eventsData: [eventDoc('e1', 'author'), eventDoc('e2', undefined)],
        measurementsData: [measurementDoc('m1', 'partner')],
        milestonesData: [milestoneDoc('s1', '')],
      }),
    );
    const added = findChanges(parseBaby(babyDoc()), after);

    assert.equal(added.length, 4);
    assert.deepEqual([...authorsOf(added, null)].sort(), ['author', 'partner']);
  });

  it('takes whoever edited or deleted an item, not the user who added it', () => {
    const before = parseBaby(babyDoc({ eventsData: [eventDoc('e1', 'author'), eventDoc('e2', 'author')] }));
    const after = parseBaby(babyDoc({ eventsData: [eventDoc('e1', 'author', 'האכלה', 'נערך')] }));

    assert.deepEqual([...authorsOf(findChanges(before, after), 'partner')], ['partner']);
  });
});
