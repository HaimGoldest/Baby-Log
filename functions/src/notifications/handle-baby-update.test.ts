import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  babyDoc,
  eventDoc,
  FakeDirectory,
  FakeTransport,
  isolated,
  measurementDoc,
  milestoneDoc,
  registration,
  stamp,
  timestamp,
} from '../testing/fakes';
import { handleBabyUpdate } from './handle-baby-update';
import type { PushRegistration } from './recipients';

const BABY_ID = 'baby-1';
const MEMBERS = ['author', 'partner', 'grandma'];
/** When the update under test was committed, as the trigger passes it. */
const UPDATED_AT_MS = '1766224800123';

/** Every member lists the baby, and everyone has one browser. */
function family(
  registrations: PushRegistration[] = [
    registration('author', 'fid-author'),
    registration('partner', 'fid-partner'),
    registration('grandma', 'fid-grandma'),
  ],
  babiesByUser: Record<string, string[]> = {
    author: [BABY_ID],
    partner: [BABY_ID],
    grandma: [BABY_ID, 'baby-2'],
  },
): { directory: FakeDirectory; transport: FakeTransport } {
  return { directory: new FakeDirectory(babiesByUser, registrations), transport: new FakeTransport() };
}

function sentFids(transport: FakeTransport): string[] {
  return transport.messages.flatMap((message) => message.fids).sort();
}

function assertNothingRead({ directory, transport }: ReturnType<typeof family>): void {
  const { babiesCalls, registrationCalls, fidCalls } = directory;
  assert.equal(babiesCalls.length + registrationCalls.length + fidCalls.length, 0);
  assert.equal(transport.messages.length, 0);
}

describe('handleBabyUpdate', () => {
  it('does nothing, and reads nothing, when no item changed', async () => {
    const deps = family();
    const event = { ...eventDoc('e1', 'author'), time: timestamp('2026-12-20T08:00:42Z') };
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [event] });
    const updates = [
      { ...before, imageUrl: 'https://example.test/new.jpg', usersUids: [...MEMBERS, 'joiner'] },
      // The event form saved untouched: a stamped write that shows no difference.
      babyDoc({
        usersUids: MEMBERS,
        eventsData: [{ ...event, time: timestamp('2026-12-20T08:00:00Z'), lastEditedBy: 'Partner' }],
        lastMutation: stamp('partner'),
      }),
    ];

    for (const after of updates) {
      assert.deepEqual(await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps), { status: 'no-changes' });
    }
    assertNothingRead(deps);
  });

  it('sends nothing for edits and deletes without a fresh stamp, from an older app version', async () => {
    const deps = family();
    const events = [eventDoc('e1', 'author'), eventDoc('e2', 'author')];
    const edited = [eventDoc('e1', 'author', 'האכלה', 'edited'), eventDoc('e2', 'author')];
    // No stamp at all, then one left on the baby by the partner's last change.
    for (const lastMutation of [undefined, stamp('partner')]) {
      const baby = (eventsData: Record<string, unknown>[]): Record<string, unknown> =>
        babyDoc({ usersUids: MEMBERS, eventsData, ...(lastMutation ? { lastMutation } : {}) });

      assert.deepEqual(await handleBabyUpdate(BABY_ID, baby(events), baby(edited), UPDATED_AT_MS, deps), {
        status: 'unattributed',
        added: 0,
        edited: 1,
        deleted: 0,
      });
      assert.deepEqual(await handleBabyUpdate(BABY_ID, baby(events), baby([]), UPDATED_AT_MS, deps), {
        status: 'unattributed',
        added: 0,
        edited: 0,
        deleted: 2,
      });
    }
    assertNothingRead(deps);
  });

  it('notifies about an edit, including the user who added the item but not the one who edited it', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')], lastMutation: stamp('author') });
    const after = babyDoc({
      usersUids: MEMBERS,
      eventsData: [eventDoc('e1', 'author', 'האכלה', '150')],
      lastMutation: stamp('partner', '2026-12-20T11:00:00Z'),
    });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 0,
      edited: 1,
      deleted: 0,
      type: 'event',
      recipients: 2,
      targets: 2,
      delivered: 2,
      failed: 0,
      pruned: 0,
    });
    assert.deepEqual(sentFids(deps.transport), ['fid-author', 'fid-grandma']);
    assert.deepEqual(deps.transport.messages[0]?.data, {
      title: `${isolated('נועה')} • האכלה`,
      body: `עודכן אירוע: האכלה (${isolated('150')})`,
      route: '/baby-events?babyId=baby-1',
      babyId: BABY_ID,
      tag: 'event-e1',
      type: 'event',
      updatedAtMs: UPDATED_AT_MS,
    });
  });

  it('notifies about a delete, with the content of the deleted item', async () => {
    const before = babyDoc({
      usersUids: MEMBERS,
      eventsData: [eventDoc('e1', 'author', 'האכלה', '120')],
      measurementsData: [measurementDoc('m1', 'author', { weight: 3.2 })],
      milestonesData: [milestoneDoc('s1', 'author')],
    });
    const cases: [string, string, string][] = [
      ['eventsData', 'event-e1', `נמחק אירוע: האכלה (${isolated('120')})`],
      ['measurementsData', 'measurement-m1', 'נמחקה מדידה: משקל 3.2 ק"ג'],
      ['milestonesData', 'milestone-s1', `נמחקה אבן דרך: ${isolated('צעד ראשון')}`],
    ];

    for (const [list, tag, body] of cases) {
      const deps = family();
      const after = { ...before, [list]: [], lastMutation: stamp('partner') };

      const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

      assert.equal(outcome.status === 'sent' ? outcome.deleted : 0, 1);
      assert.deepEqual(sentFids(deps.transport), ['fid-author', 'fid-grandma']);
      assert.equal(deps.transport.messages[0]?.data?.tag, tag);
      assert.equal(deps.transport.messages[0].data.body, body);
    }
  });

  it('sends one summary for a mixed update, to nobody who made part of it', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'grandma'), eventDoc('e2', 'grandma')] });
    const after = babyDoc({
      usersUids: MEMBERS,
      eventsData: [eventDoc('e1', 'grandma', 'האכלה', 'edited'), eventDoc('e3', 'author')],
      lastMutation: stamp('partner'),
    });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
      edited: 1,
      deleted: 1,
      type: 'event',
      recipients: 1,
      targets: 1,
      delivered: 1,
      failed: 0,
      pruned: 0,
    });
    assert.deepEqual(sentFids(deps.transport), ['fid-grandma']);
    assert.equal(deps.transport.messages[0]?.data?.body, 'בוצעו 3 שינויים');
  });

  it('reports only the additions of a mixed update without a fresh stamp', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')], lastMutation: stamp('grandma') });
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e2', 'author')], lastMutation: stamp('grandma') });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

    assert.equal(outcome.status, 'sent');
    assert.deepEqual(sentFids(deps.transport), ['fid-grandma', 'fid-partner']);
    assert.equal(deps.transport.messages[0]?.data?.tag, 'event-e2');
    assert.equal(deps.transport.messages[0].data.body, 'נוסף אירוע: האכלה');
  });

  it('notifies the other members, not the author, with the formatted data', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS });
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author', 'החתלה', 'טיטול מלא')] });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
      edited: 0,
      deleted: 0,
      type: 'event',
      recipients: 2,
      targets: 2,
      delivered: 2,
      failed: 0,
      pruned: 0,
    });
    assert.deepEqual(deps.directory.babiesCalls, [['partner', 'grandma']]);
    assert.deepEqual(sentFids(deps.transport), ['fid-grandma', 'fid-partner']);
    const [message] = deps.transport.messages;
    assert.ok(message);
    assert.deepEqual(message.data, {
      title: `${isolated('נועה')} • החתלה`,
      body: `נוסף אירוע: החתלה (${isolated('טיטול מלא')})`,
      route: '/baby-events?babyId=baby-1',
      babyId: BABY_ID,
      tag: 'event-e1',
      type: 'event',
      updatedAtMs: UPDATED_AT_MS,
    });
    assert.deepEqual(message.webpush, { headers: { Urgency: 'high' } });
    assert.equal('notification' in message, false);
  });

  it('skips members whose profile no longer lists the baby', async () => {
    const deps = family(undefined, { author: [BABY_ID], partner: [BABY_ID], grandma: ['baby-2'] });
    const after = babyDoc({ usersUids: MEMBERS, measurementsData: [measurementDoc('m1', 'author', { weight: 3.2 })] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, deps);

    assert.equal(outcome.status, 'sent');
    assert.deepEqual(sentFids(deps.transport), ['fid-partner']);
    assert.equal(deps.transport.messages[0]?.data?.body, 'נוספה מדידה חדשה: משקל 3.2 ק"ג');
  });

  it('notifies everyone, author included, for an item without createdByUid', async () => {
    const deps = family();
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('legacy', undefined)] });

    await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, deps);

    assert.deepEqual(sentFids(deps.transport), ['fid-author', 'fid-grandma', 'fid-partner']);
  });

  it('stops before sending when the author is the only member', async () => {
    const deps = family();
    const after = babyDoc({ usersUids: ['author'], milestonesData: [milestoneDoc('s1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: ['author'] }), after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, { status: 'no-recipients', added: 1, edited: 0, deleted: 0, type: 'milestone' });
    assert.equal(deps.directory.babiesCalls.length, 0);
    assert.equal(deps.transport.messages.length, 0);
  });

  it('skips a shared browser the author holds the latest registration of', async () => {
    const deps = family([
      registration('partner', 'fid-tablet', 1_000),
      registration('author', 'fid-tablet', 5_000),
      registration('grandma', 'fid-phone', 1_000),
      registration('author', 'fid-phone', 500),
    ]);
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')] });

    await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, deps);

    // The recipients' browsers, then every user's copy of them.
    assert.deepEqual(deps.directory.registrationCalls, [['partner', 'grandma']]);
    assert.deepEqual(deps.directory.fidCalls, [['fid-tablet', 'fid-phone']]);
    assert.deepEqual(sentFids(deps.transport), ['fid-phone']);
  });

  it('never sends to a browser an outsider registered after a member signed out', async () => {
    // The partner signed out of the kiosk offline, so its delete is still
    // queued; then a user outside the family signed in there and turned push
    // on. Firebase gave them the same FID.
    const partnerStaleCopy = registration('partner', 'fid-kiosk', 1_000);
    const outsiderCopy = registration('outsider', 'fid-kiosk', 2_000);
    const deps = family(
      [
        registration('partner', 'fid-partner'),
        partnerStaleCopy,
        registration('grandma', 'fid-grandma'),
        outsiderCopy,
      ],
      { author: [BABY_ID], partner: [BABY_ID], grandma: [BABY_ID], outsider: ['baby-elsewhere'] },
    );
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author', 'האכלה', 'note')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
      edited: 0,
      deleted: 0,
      type: 'event',
      recipients: 2,
      targets: 2,
      delivered: 2,
      failed: 0,
      pruned: 0,
    });
    assert.deepEqual(sentFids(deps.transport), ['fid-grandma', 'fid-partner']);
    assert.deepEqual(deps.directory.fidCalls, [['fid-partner', 'fid-kiosk', 'fid-grandma']]);
    // Only the family's profiles are read; both kiosk copies stay.
    assert.deepEqual(deps.directory.babiesCalls, [['partner', 'grandma']]);
    assert.deepEqual(deps.directory.deleted, []);
  });

  it('reports no targets when an outsider now holds the only recipient browser', async () => {
    const deps = family([
      registration('partner', 'fid-kiosk', 1_000),
      registration('outsider', 'fid-kiosk', 2_000),
    ]);
    const after = babyDoc({ usersUids: ['author', 'partner'], eventsData: [eventDoc('e1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: ['author', 'partner'] }), after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, { status: 'no-targets', added: 1, edited: 0, deleted: 0, type: 'event', recipients: 1 });
    assert.equal(deps.transport.messages.length, 0);
  });

  it('reports no targets when no recipient has a browser of their own', async () => {
    const deps = family([registration('author', 'fid-only', 1_000), registration('partner', 'fid-only', 1_000)]);
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, deps);

    assert.deepEqual(outcome, { status: 'no-targets', added: 1, edited: 0, deleted: 0, type: 'event', recipients: 2 });
    assert.equal(deps.transport.messages.length, 0);
  });

  it('deletes every copy of a browser FCM reports as gone, and nothing else', async () => {
    const goneCopy = registration('partner', 'fid-gone', 2_000, 'partner-gone');
    const staleAuthorCopy = registration('author', 'fid-gone', 1_000, 'author-gone');
    const staleOutsiderCopy = registration('outsider', 'fid-gone', 500, 'outsider-gone');
    const deps = family([
      goneCopy,
      staleAuthorCopy,
      staleOutsiderCopy,
      registration('partner', 'fid-bad-payload'),
      registration('grandma', 'fid-grandma'),
    ]);
    const transport = new FakeTransport({
      'fid-gone': 'messaging/installation-id-not-registered',
      'fid-bad-payload': 'messaging/invalid-argument',
    });
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, UPDATED_AT_MS, {
      directory: deps.directory,
      transport,
    });

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
      edited: 0,
      deleted: 0,
      type: 'event',
      recipients: 2,
      targets: 3,
      delivered: 1,
      failed: 2,
      pruned: 3,
    });
    assert.deepEqual(deps.directory.deleted, [goneCopy, staleAuthorCopy, staleOutsiderCopy]);
  });

  it('sends one summary for several items added in one update', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e0', 'author')] });
    const after = babyDoc({
      usersUids: MEMBERS,
      eventsData: [eventDoc('e0', 'author'), eventDoc('e1', 'author'), eventDoc('e2', 'partner')],
      measurementsData: [measurementDoc('m1', 'author', { height: 50 })],
    });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, UPDATED_AT_MS, deps);

    assert.equal(deps.transport.messages.length, 1);
    assert.deepEqual(outcome, {
      status: 'sent',
      added: 3,
      edited: 0,
      deleted: 0,
      type: 'mixed',
      recipients: 1,
      targets: 1,
      delivered: 1,
      failed: 0,
      pruned: 0,
    });
    // Both authors are excluded; only grandma is left.
    assert.deepEqual(sentFids(deps.transport), ['fid-grandma']);
    const data = deps.transport.messages[0]?.data;
    assert.ok(data);
    assert.equal(data.body, 'נוספו 3 עדכונים חדשים');
    assert.equal(data.type, 'mixed');
    assert.match(data.tag ?? '', /^batch-/);
  });
});
