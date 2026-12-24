/**
 * onBabyUpdated end to end in the emulators: a member's write through
 * firestore.rules → the Firestore trigger → the emulator transport, which
 * records each message in `emulatorPushCaptures` instead of calling FCM.
 */
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import {
  arrayWrite,
  EmulatorClient,
  eventually,
  expectOk,
  mutationWrite,
  runId,
  setWrite,
  sleep,
  updateWrite,
  type TestUser,
  type Write,
} from './emulator-client';

const client = new EmulatorClient();
const run = runId();
const FSI = '⁨';
const PDI = '⁩';

/** The author, signed in: every triggering write goes through the rules. */
let alice: TestUser;

interface CapturedMessage {
  fids: string[];
  data: Record<string, string>;
  webpush?: unknown;
  notification?: unknown;
}

interface Family {
  babyId: string;
  /** The co-member who should be notified. */
  bob: string;
  fid: (name: string) => string;
  deadFid: string;
}

function at(second: number): Date {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second));
}

function profile(uid: string, babiesUids: string[]): Record<string, unknown> {
  return { uid, name: 'Test User', email: `${uid}@example.test`, eventFavorites: [], babiesUids };
}

function event(uid: string, createdByUid: string | undefined, comment = ''): Record<string, unknown> {
  return {
    uid,
    category: { id: 'feeding', value: 'האכלה', imagePath: 'assets/images/feeding.png' },
    comment,
    time: new Date(),
    createdBy: 'Alice',
    lastEditedBy: null,
    ...(createdByUid ? { createdByUid } : {}),
  };
}

function measurement(uid: string, createdByUid: string, weight: number): Record<string, unknown> {
  return { uid, date: at(0), weight, height: null, headMeasure: null, createdByUid };
}

function milestone(uid: string, createdByUid: string, description: string): Record<string, unknown> {
  return { uid, date: at(0), description, createdByUid };
}

/** The co-member's uid in the family seeded with this label. */
function bobOf(label: string): string {
  return `bob-${label}-${run}`;
}

/**
 * Bob is the member to notify. Carol is a member whose profile no longer
 * lists the baby, and Dave lists it without being a member: neither may be
 * notified. Browsers:
 * - Bob's phone, and an old laptop FCM reports as gone (to be pruned);
 * - a tablet Bob registered before Alice did: now Alice's, so skipped;
 * - a desktop Alice registered before Bob did: now Bob's, so sent to;
 * - Alice's own browser, never sent to while she is the author.
 *
 * @param lists The baby's lists, instead of one event Alice added.
 */
async function seedFamily(
  label: string,
  lists: Record<string, unknown> = { eventsData: [event('e0', alice.uid)] },
): Promise<Family> {
  const id = `${label}-${run}`;
  const babyId = `baby-${id}`;
  const bob = bobOf(label);
  const carol = `carol-${id}`;
  const dave = `dave-${id}`;
  const fid = (name: string): string => `${name}-${id}`;
  const deadFid = `emulator-unregistered-${id}`;
  const registrations = (user: string): string => `users/${user}/pushRegistrations`;

  await client.seed({
    [`users/${alice.uid}`]: profile(alice.uid, [babyId]),
    [`users/${bob}`]: profile(bob, [babyId]),
    [`users/${carol}`]: profile(carol, []),
    [`users/${dave}`]: profile(dave, [babyId]),
    // Created without milestonesData, like babies from before milestones.
    [`babies/${babyId}`]: {
      uid: babyId,
      name: 'נועה',
      gender: 'Female',
      birthDate: new Date('2026-06-01T00:00:00Z'),
      imageUrl: null,
      usersUids: [alice.uid, bob, carol],
      eventsData: [],
      measurementsData: [],
      ...lists,
    },
    [`${registrations(bob)}/phone`]: { fid: fid('bob-phone'), updatedAt: at(1) },
    [`${registrations(bob)}/old-laptop`]: { fid: deadFid, updatedAt: at(1) },
    [`${registrations(bob)}/tablet`]: { fid: fid('tablet'), updatedAt: at(1) },
    [`${registrations(alice.uid)}/tablet`]: { fid: fid('tablet'), updatedAt: at(2) },
    [`${registrations(alice.uid)}/desktop`]: { fid: fid('desktop'), updatedAt: at(1) },
    [`${registrations(bob)}/desktop`]: { fid: fid('desktop'), updatedAt: at(2) },
    [`${registrations(alice.uid)}/own`]: { fid: fid('alice-own'), updatedAt: at(1) },
    [`${registrations(carol)}/phone`]: { fid: fid('carol'), updatedAt: at(1) },
    [`${registrations(dave)}/phone`]: { fid: fid('dave'), updatedAt: at(1) },
  });
  return { babyId, bob, fid, deadFid };
}

async function asAlice(...writes: Write[]): Promise<void> {
  expectOk(await client.commit(writes, { idToken: alice.idToken }), 'write as the author');
}

function baby(family: Family): string {
  return client.name(`babies/${family.babyId}`);
}

/** When the baby was last updated, as its messages carry it. */
async function updatedAtMs(family: Family): Promise<string> {
  const reply = await client.get(`babies/${family.babyId}`, 'owner');
  expectOk(reply, 'read the baby');
  return String(Date.parse((reply.body as { updateTime: string }).updateTime));
}

async function capturesFor(babyId: string): Promise<CapturedMessage[]> {
  const captures = await client.readAll('emulatorPushCaptures');
  return captures
    .map((capture) => capture.data.message as CapturedMessage)
    .filter((message) => message.data.babyId === babyId);
}

/** Waits for `count` messages about the baby, then checks no more follow. */
async function expectCaptures(babyId: string, count: number): Promise<CapturedMessage[]> {
  await eventually(`${String(count)} message(s) for ${babyId}`, async () =>
    (await capturesFor(babyId)).length >= count ? true : undefined,
  );
  await sleep(2_000);
  const captures = await capturesFor(babyId);
  assert.equal(captures.length, count, `expected exactly ${String(count)} message(s)`);
  return captures;
}

function bodiesByTag(captures: readonly CapturedMessage[]): Record<string, string | undefined> {
  return Object.fromEntries<string | undefined>(captures.map(({ data }) => [data.tag ?? '', data.body]));
}

/** Bob's three browsers; never the tablet Alice now holds, Alice's own, Carol's or Dave's. */
function expectedFids(family: Family): string[] {
  return [family.fid('bob-phone'), family.deadFid, family.fid('desktop')].sort();
}

before(async () => {
  alice = await client.signUp(`alice-${run}@example.test`);
});

describe('onBabyUpdated in the emulators', () => {
  it('notifies the other member about a new event, and prunes the dead browser', async () => {
    const family = await seedFamily('event');

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e1', alice.uid, 'bottle 120ml')] } }));

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.deepEqual([...message.fids].sort(), expectedFids(family));
    assert.deepEqual(message.data, {
      title: `${FSI}נועה${PDI} • האכלה`,
      body: `נוסף אירוע: האכלה (${FSI}bottle 120ml${PDI})`,
      route: `/baby-events?babyId=${family.babyId}`,
      babyId: family.babyId,
      tag: 'event-e1',
      type: 'event',
      updatedAtMs: await updatedAtMs(family),
    });
    assert.deepEqual(message.webpush, { headers: { Urgency: 'high' } });
    assert.equal('notification' in message, false);

    await eventually('the dead registration to be deleted', async () =>
      (await client.read(`users/${family.bob}/pushRegistrations/old-laptop`)) === null ? true : undefined,
    );
    assert.notEqual(await client.read(`users/${family.bob}/pushRegistrations/phone`), null);
    assert.notEqual(await client.read(`users/${family.bob}/pushRegistrations/desktop`), null);
  });

  it('notifies about a new measurement', async () => {
    const family = await seedFamily('measurement');

    await asAlice(
      arrayWrite(baby(family), {
        measurementsData: {
          union: [{ uid: 'm1', date: new Date(), weight: 3.45, height: null, headMeasure: 35, createdByUid: alice.uid }],
        },
      }),
    );

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.deepEqual([...message.fids].sort(), expectedFids(family));
    assert.equal(message.data.title, `${FSI}נועה${PDI} • מעקב גדילה`);
    assert.equal(message.data.body, 'נוספה מדידה חדשה: משקל 3.45 ק"ג, היקף ראש 35 ס"מ');
    assert.equal(message.data.route, `/growth-tracking?babyId=${family.babyId}`);
    assert.equal(message.data.tag, 'measurement-m1');
  });

  it('notifies about the first milestone of a baby created before milestones', async () => {
    const family = await seedFamily('milestone');

    await asAlice(
      arrayWrite(baby(family), {
        milestonesData: { union: [{ uid: 's1', date: new Date(), description: 'צעד ראשון', createdByUid: alice.uid }] },
      }),
    );

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.equal(message.data.title, `${FSI}נועה${PDI} • אבן דרך חדשה`);
    assert.equal(message.data.body, `${FSI}צעד ראשון${PDI}`);
    assert.equal(message.data.route, `/milestones?babyId=${family.babyId}`);
    assert.equal(message.data.type, 'milestone');
  });

  it('notifies about an edit, even the user who added the item, but never the one who edited it', async () => {
    // Bob added all three; Alice edits them, one write each, as the app does.
    const family = await seedFamily('edit', {
      eventsData: [event('e1', bobOf('edit'), 'bottle 120ml')],
      measurementsData: [measurement('m1', bobOf('edit'), 3.45)],
      milestonesData: [milestone('s1', bobOf('edit'), 'צעד ראשון')],
    });

    await asAlice(
      mutationWrite(baby(family), { eventsData: [event('e1', family.bob, 'bottle 150ml')] }, alice.uid),
    );
    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.deepEqual([...message.fids].sort(), expectedFids(family));
    assert.deepEqual(message.data, {
      title: `${FSI}נועה${PDI} • האכלה`,
      body: `עודכן אירוע: האכלה (${FSI}bottle 150ml${PDI})`,
      route: `/baby-events?babyId=${family.babyId}`,
      babyId: family.babyId,
      tag: 'event-e1',
      type: 'event',
      updatedAtMs: await updatedAtMs(family),
    });

    await asAlice(mutationWrite(baby(family), { measurementsData: [measurement('m1', family.bob, 3.5)] }, alice.uid));
    await asAlice(
      mutationWrite(baby(family), { milestonesData: [milestone('s1', family.bob, 'שני צעדים')] }, alice.uid),
    );
    const bodies = bodiesByTag(await expectCaptures(family.babyId, 3));
    assert.equal(bodies['measurement-m1'], 'עודכנה מדידה: משקל 3.5 ק"ג');
    assert.equal(bodies['milestone-s1'], `עודכנה אבן דרך: ${FSI}שני צעדים${PDI}`);
  });

  it('notifies about a delete with what was deleted, under the tag of the item', async () => {
    const family = await seedFamily('delete', {
      eventsData: [event('e1', bobOf('delete'), 'bottle 120ml')],
      measurementsData: [measurement('m1', bobOf('delete'), 3.45)],
      milestonesData: [milestone('s1', bobOf('delete'), 'צעד ראשון')],
    });

    await asAlice(mutationWrite(baby(family), { eventsData: [] }, alice.uid));
    await asAlice(mutationWrite(baby(family), { measurementsData: [] }, alice.uid));
    await asAlice(mutationWrite(baby(family), { milestonesData: [] }, alice.uid));

    const captures = await expectCaptures(family.babyId, 3);
    // The first delete prunes Bob's dead browser, so the later ones may skip it.
    const live = expectedFids(family).filter((fid) => fid !== family.deadFid);
    for (const { fids } of captures) {
      assert.deepEqual(fids.filter((fid) => fid !== family.deadFid).sort(), live);
    }
    assert.deepEqual(bodiesByTag(captures), {
      'event-e1': `נמחק אירוע: האכלה (${FSI}bottle 120ml${PDI})`,
      'measurement-m1': 'נמחקה מדידה: משקל 3.45 ק"ג',
      'milestone-s1': `נמחקה אבן דרך: ${FSI}צעד ראשון${PDI}`,
    });
  });

  it('sends one summary for a mixed update', async () => {
    const family = await seedFamily('mixed-actions', {
      eventsData: [event('e1', bobOf('mixed-actions')), event('e2', bobOf('mixed-actions'))],
    });

    await asAlice(
      mutationWrite(
        baby(family),
        { eventsData: [event('e1', family.bob, 'נערך'), event('e3', alice.uid)] },
        alice.uid,
      ),
    );

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.deepEqual([...message.fids].sort(), expectedFids(family));
    assert.equal(message.data.title, `${FSI}נועה${PDI}`);
    assert.equal(message.data.body, 'בוצעו 3 שינויים');
    assert.equal(message.data.type, 'event');
  });

  it('stays silent for a save that changes nothing the app shows', async () => {
    const logged = { ...event('e1', alice.uid, '120'), time: new Date('2026-12-20T08:00:42.500Z') };
    const family = await seedFamily('no-op', { eventsData: [logged] });

    // The event form drops the seconds, and the card stamps the editor's name.
    const saved = { ...logged, time: new Date('2026-12-20T08:00:00Z'), lastEditedBy: 'Alice' };
    await asAlice(mutationWrite(baby(family), { eventsData: [saved] }, alice.uid));
    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('sentinel', alice.uid)] } }));

    const [message] = await expectCaptures(family.babyId, 1);
    assert.equal(message?.data.tag, 'event-sentinel');
  });

  it('stays silent for edits and deletes of an older app version, with no stamp or an old one', async () => {
    const family = await seedFamily('unstamped');

    await asAlice(updateWrite(baby(family), { eventsData: [event('e0', alice.uid, 'נערך')] }));
    // A current version stamps an edit, and the stamp stays on the baby.
    await asAlice(mutationWrite(baby(family), { eventsData: [event('e0', alice.uid, 'חתום')] }, alice.uid));
    // The older version writes around it, so its changes are nobody's.
    await asAlice(updateWrite(baby(family), { eventsData: [event('e0', alice.uid, 'שוב')] }));
    await asAlice(updateWrite(baby(family), { eventsData: [] }));
    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('sentinel', alice.uid)] } }));

    const bodies = bodiesByTag(await expectCaptures(family.babyId, 2));
    assert.deepEqual(bodies, {
      'event-e0': `עודכן אירוע: האכלה (${FSI}חתום${PDI})`,
      'event-sentinel': 'נוסף אירוע: האכלה',
    });
  });

  it('stays silent for changes to the photo and the members', async () => {
    const family = await seedFamily('silent');

    await asAlice(updateWrite(baby(family), { imageUrl: 'https://example.test/baby.jpg' }));
    expectOk(
      await client.commit([arrayWrite(baby(family), { usersUids: { union: [`dave-silent-${run}`] } })], 'owner'),
      'add a member',
    );
    // An add after them: once its message arrives, the earlier triggers have had their chance.
    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('sentinel', alice.uid)] } }));

    const [message] = await expectCaptures(family.babyId, 1);
    assert.equal(message?.data.tag, 'event-sentinel');
  });

  it('sends one summary for several items added in one write', async () => {
    const family = await seedFamily('batch');

    await asAlice(
      arrayWrite(baby(family), {
        eventsData: { union: [event('e1', alice.uid), event('e2', alice.uid)] },
        measurementsData: { union: [{ uid: 'm1', date: new Date(), weight: null, height: 50, headMeasure: null, createdByUid: alice.uid }] },
      }),
    );
    const [mixed] = await expectCaptures(family.babyId, 1);
    assert.ok(mixed);
    assert.deepEqual([...mixed.fids].sort(), expectedFids(family));
    assert.equal(mixed.data.body, 'נוספו 3 עדכונים חדשים');
    assert.equal(mixed.data.title, `${FSI}נועה${PDI}`);
    assert.equal(mixed.data.type, 'mixed');
    assert.equal(mixed.data.route, `/baby-events?babyId=${family.babyId}`);
    assert.match(mixed.data.tag ?? '', /^batch-[0-9a-f]{32}$/);

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e3', alice.uid), event('e4', alice.uid)] } }));
    const captures = await expectCaptures(family.babyId, 2);
    const events = captures.find((message) => message.data.type === 'event');
    assert.equal(events?.data.body, 'נוספו 2 אירועים חדשים');
  });

  it('never sends to a browser an outsider registered after a member signed out', async () => {
    const family = await seedFamily('outsider');
    const kiosk = family.fid('kiosk');
    // Bob signed out of a shared kiosk while offline: the delete of his
    // registration is still queued there, so the document stays.
    await client.seed({ [`users/${family.bob}/pushRegistrations/kiosk`]: { fid: kiosk, updatedAt: at(1) } });

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e1', alice.uid)] } }));
    const [first] = await expectCaptures(family.babyId, 1);
    assert.ok(first);
    assert.deepEqual([...first.fids].sort(), [...expectedFids(family), kiosk].sort());
    await eventually('the dead registration to be deleted', async () =>
      (await client.read(`users/${family.bob}/pushRegistrations/old-laptop`)) === null ? true : undefined,
    );

    // Eve, outside the family, signs in on the kiosk and turns push on
    // through the rules, as the app does. Firebase keeps the kiosk's FID.
    const eve = await client.signUp(`eve-${run}@example.test`);
    await client.seed({ [`users/${eve.uid}`]: profile(eve.uid, [`baby-eve-${run}`]) });
    const eveKiosk = `users/${eve.uid}/pushRegistrations/kiosk`;
    expectOk(
      await client.commit(
        [setWrite(client.name(eveKiosk), { fid: kiosk, userAgent: 'kiosk', origin: 'https://example.test' }, ['updatedAt'])],
        { idToken: eve.idToken },
      ),
      'register the kiosk as Eve',
    );

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e2', alice.uid, 'private note')] } }));
    const captures = await expectCaptures(family.babyId, 2);
    const second = captures.find((message) => message.data.tag === 'event-e2');
    assert.ok(second);
    assert.deepEqual([...second.fids].sort(), [family.fid('bob-phone'), family.fid('desktop')].sort());
    // FCM never reported the kiosk as gone, so both copies stay.
    assert.notEqual(await client.read(`users/${family.bob}/pushRegistrations/kiosk`), null);
    assert.notEqual(await client.read(eveKiosk), null);
  });

  it('checks every browser when there are more than one query can match (30)', async () => {
    const family = await seedFamily('many');
    // Bob's 36 browsers take two collection-group queries. The kiosk, which a
    // user outside the family registered after him, falls in the second.
    const extras = Array.from({ length: 31 }, (_, index) => family.fid(`extra-${String(index)}`));
    const outsider = `outsider-many-${run}`;
    await client.seed({
      ...Object.fromEntries(
        extras.map((fid, index) => [`users/${family.bob}/pushRegistrations/extra-${String(index)}`, { fid, updatedAt: at(1) }]),
      ),
      [`users/${family.bob}/pushRegistrations/kiosk`]: { fid: family.fid('kiosk'), updatedAt: at(1) },
      [`users/${outsider}/pushRegistrations/kiosk`]: { fid: family.fid('kiosk'), updatedAt: at(2) },
    });

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e1', alice.uid)] } }));

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    assert.deepEqual([...message.fids].sort(), [...expectedFids(family), ...extras].sort());
  });

  it('includes the author for an item without createdByUid, from an older app version', async () => {
    const family = await seedFamily('legacy');

    await asAlice(arrayWrite(baby(family), { eventsData: { union: [event('e1', undefined)] } }));

    const [message] = await expectCaptures(family.babyId, 1);
    assert.ok(message);
    // Alice is now a recipient too: her own browser and the tablet she holds join Bob's.
    assert.deepEqual(
      [...message.fids].sort(),
      [...expectedFids(family), family.fid('alice-own'), family.fid('tablet')].sort(),
    );
  });
});
