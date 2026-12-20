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
} from '../testing/fakes';
import { handleBabyUpdate } from './handle-baby-update';
import type { PushRegistration } from './recipients';

const BABY_ID = 'baby-1';
const MEMBERS = ['author', 'partner', 'grandma'];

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

describe('handleBabyUpdate', () => {
  it('does nothing, and reads nothing, when no item was added', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author'), eventDoc('e2', 'author')] });
    const edits = [
      babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author', 'האכלה', 'edited'), eventDoc('e2', 'author')] }),
      babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e2', 'author')] }),
      { ...before, imageUrl: 'https://example.test/new.jpg', usersUids: [...MEMBERS, 'joiner'] },
    ];

    for (const after of edits) {
      assert.deepEqual(await handleBabyUpdate(BABY_ID, before, after, deps), { status: 'no-additions' });
    }
    const { babiesCalls, registrationCalls, fidCalls } = deps.directory;
    assert.equal(babiesCalls.length + registrationCalls.length + fidCalls.length, 0);
    assert.equal(deps.transport.messages.length, 0);
  });

  it('notifies the other members, not the author, with the formatted data', async () => {
    const deps = family();
    const before = babyDoc({ usersUids: MEMBERS });
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author', 'החתלה', 'טיטול מלא')] });

    const outcome = await handleBabyUpdate(BABY_ID, before, after, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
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
    });
    assert.deepEqual(message.webpush, { headers: { Urgency: 'high' } });
    assert.equal('notification' in message, false);
  });

  it('skips members whose profile no longer lists the baby', async () => {
    const deps = family(undefined, { author: [BABY_ID], partner: [BABY_ID], grandma: ['baby-2'] });
    const after = babyDoc({ usersUids: MEMBERS, measurementsData: [measurementDoc('m1', 'author', { weight: 3.2 })] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, deps);

    assert.equal(outcome.status, 'sent');
    assert.deepEqual(sentFids(deps.transport), ['fid-partner']);
    assert.equal(deps.transport.messages[0]?.data?.body, 'נוספה מדידה חדשה: משקל 3.2 ק"ג');
  });

  it('notifies everyone, author included, for an item without createdByUid', async () => {
    const deps = family();
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('legacy', undefined)] });

    await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, deps);

    assert.deepEqual(sentFids(deps.transport), ['fid-author', 'fid-grandma', 'fid-partner']);
  });

  it('stops before sending when the author is the only member', async () => {
    const deps = family();
    const after = babyDoc({ usersUids: ['author'], milestonesData: [milestoneDoc('s1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: ['author'] }), after, deps);

    assert.deepEqual(outcome, { status: 'no-recipients', added: 1, type: 'milestone' });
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

    await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, deps);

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

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, deps);

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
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

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: ['author', 'partner'] }), after, deps);

    assert.deepEqual(outcome, { status: 'no-targets', added: 1, type: 'event', recipients: 1 });
    assert.equal(deps.transport.messages.length, 0);
  });

  it('reports no targets when no recipient has a browser of their own', async () => {
    const deps = family([registration('author', 'fid-only', 1_000), registration('partner', 'fid-only', 1_000)]);
    const after = babyDoc({ usersUids: MEMBERS, eventsData: [eventDoc('e1', 'author')] });

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, deps);

    assert.deepEqual(outcome, { status: 'no-targets', added: 1, type: 'event', recipients: 2 });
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

    const outcome = await handleBabyUpdate(BABY_ID, babyDoc({ usersUids: MEMBERS }), after, {
      directory: deps.directory,
      transport,
    });

    assert.deepEqual(outcome, {
      status: 'sent',
      added: 1,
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

    const outcome = await handleBabyUpdate(BABY_ID, before, after, deps);

    assert.equal(deps.transport.messages.length, 1);
    assert.deepEqual(outcome, {
      status: 'sent',
      added: 3,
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
