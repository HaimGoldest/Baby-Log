/**
 * firestore.rules against the Firestore emulator, through the same REST
 * requests the web SDK makes: each flow the app uses is allowed for the
 * right user and denied for the others.
 */
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import {
  arrayWrite,
  EmulatorClient,
  mutationWrite,
  runId,
  setWrite,
  updateWrite,
  type Caller,
  type TestUser,
  type Write,
} from './emulator-client';

const client = new EmulatorClient();
const run = runId();

let alice: TestUser;
let bob: TestUser;
let carol: TestUser;

function as(user: TestUser): Caller {
  return { idToken: user.idToken };
}

async function status(reply: Promise<{ status: number }>): Promise<number> {
  return (await reply).status;
}

function commit(caller: Caller, ...writes: Write[]): Promise<number> {
  return status(client.commit(writes, caller));
}

const ALLOWED = 200;
const DENIED = 403;

function profile(user: TestUser, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uid: user.uid,
    name: 'Test User',
    email: `${user.uid}@example.test`,
    eventFavorites: [{ categoryId: 'feeding', commonComments: ['120'] }],
    babiesUids: [],
    theme: 'default',
    photoUrl: null,
    ...extra,
  };
}

before(async () => {
  [alice, bob, carol] = await Promise.all([
    client.signUp(`alice-${run}@example.test`),
    client.signUp(`bob-${run}@example.test`),
    client.signUp(`carol-${run}@example.test`),
  ]);
});

describe('users/{uid}', () => {
  it('lets a user create, update, overwrite and delete only their own profile', async () => {
    const own = client.name(`users/${alice.uid}`);
    assert.equal(await commit(as(alice), setWrite(own, profile(alice))), ALLOWED);
    assert.equal(await commit(as(alice), updateWrite(own, { theme: 'dark', photoUrl: 'https://example.test/me.jpg' })), ALLOWED);
    // The reconciler's full overwrite, which drops fields the model no longer has.
    assert.equal(await commit(as(alice), setWrite(own, profile(alice, { theme: 'dark' }))), ALLOWED);

    const other = client.name(`users/${bob.uid}`);
    assert.equal(await commit(as(alice), setWrite(other, profile(bob))), DENIED);
    assert.equal(await commit(as(bob), setWrite(other, profile(bob))), ALLOWED);
    assert.equal(await commit(as(alice), updateWrite(other, { name: 'Hijacked' })), DENIED);
    assert.equal(await status(client.delete(`users/${bob.uid}`, as(alice))), DENIED);
  });

  it('rejects a profile with an unknown field, a foreign uid or a missing required field', async () => {
    const own = client.name(`users/${carol.uid}`);
    assert.equal(await commit(as(carol), setWrite(own, profile(carol, { isAdmin: true }))), DENIED);
    assert.equal(await commit(as(carol), setWrite(own, profile(carol, { uid: alice.uid }))), DENIED);
    const withoutBabies = Object.fromEntries(
      Object.entries(profile(carol)).filter(([key]) => key !== 'babiesUids'),
    );
    assert.equal(await commit(as(carol), setWrite(own, withoutBabies)), DENIED);
    assert.equal(await commit(as(carol), setWrite(own, profile(carol))), ALLOWED);
    assert.equal(await commit(as(carol), updateWrite(own, { babiesUids: null })), DENIED);
  });

  it('accepts updates to a legacy profile and its migration by the reconciler', async () => {
    // Profiles from before favourites: an obsolete field, no eventFavorites.
    const legacy = await client.signUp(`legacy-${run}@example.test`);
    await client.seed({
      [`users/${legacy.uid}`]: {
        uid: legacy.uid,
        name: 'Legacy User',
        email: `${legacy.uid}@example.test`,
        babiesUids: [],
        babyEventsPreferences: [{ id: 'feeding' }],
      },
    });
    const own = client.name(`users/${legacy.uid}`);

    assert.equal(await commit(as(legacy), updateWrite(own, { theme: 'dark' })), ALLOWED);
    assert.equal(await commit(as(legacy), updateWrite(own, { babyEventsPreferences: [] })), DENIED);
    assert.equal(await commit(as(legacy), setWrite(own, profile(legacy))), ALLOWED);
  });

  it('lets any signed-in user open a profile by id, but nobody list them', async () => {
    assert.equal(await status(client.get(`users/${alice.uid}`, as(bob))), ALLOWED);
    assert.equal(await status(client.get(`users/${alice.uid}`, 'anonymous')), DENIED);
    assert.equal(await status(client.list('users', as(bob))), DENIED);
  });
});

describe('users/{uid}/pushRegistrations', () => {
  const path = (user: TestUser, id: string): string => `users/${user.uid}/pushRegistrations/${id}`;
  const registration = { fid: 'cKz0aB1_x-9', userAgent: 'Mozilla/5.0 test', origin: 'https://baby-log.test' };

  it('lets the owner register, read, refresh and delete a browser', async () => {
    const name = client.name(path(alice, 'browser-1'));
    assert.equal(await commit(as(alice), setWrite(name, registration, ['updatedAt'])), ALLOWED);
    assert.equal(await status(client.get(path(alice, 'browser-1'), as(alice))), ALLOWED);
    assert.equal(await status(client.list(`users/${alice.uid}/pushRegistrations`, as(alice))), ALLOWED);
    assert.equal(await commit(as(alice), setWrite(name, registration, ['updatedAt'])), ALLOWED);
    assert.equal(await status(client.delete(path(alice, 'browser-1'), as(alice))), ALLOWED);
  });

  it('requires the server time, a well-formed FID and known fields only', async () => {
    const name = client.name(path(alice, 'browser-2'));
    assert.equal(
      await commit(as(alice), setWrite(name, { ...registration, updatedAt: new Date('2020-01-01') })),
      DENIED,
    );
    assert.equal(await commit(as(alice), setWrite(name, { ...registration, fid: 'has spaces' }, ['updatedAt'])), DENIED);
    assert.equal(await commit(as(alice), setWrite(name, { ...registration, fid: '' }, ['updatedAt'])), DENIED);
    assert.equal(await commit(as(alice), setWrite(name, { ...registration, extra: 1 }, ['updatedAt'])), DENIED);
    assert.equal(await commit(as(alice), setWrite(name, { userAgent: 'no fid' }, ['updatedAt'])), DENIED);
  });

  it('denies other signed-in users and unauthenticated requests everything', async () => {
    await client.seed({ [path(alice, 'browser-3')]: { ...registration, updatedAt: new Date() } });

    for (const caller of [as(bob), 'anonymous'] as const) {
      assert.equal(await status(client.get(path(alice, 'browser-3'), caller)), DENIED);
      assert.equal(await status(client.list(`users/${alice.uid}/pushRegistrations`, caller)), DENIED);
      assert.equal(await status(client.delete(path(alice, 'browser-3'), caller)), DENIED);
      assert.equal(
        await commit(caller, setWrite(client.name(path(alice, 'planted')), registration, ['updatedAt'])),
        DENIED,
      );
    }
  });
});

describe('babies/{babyId}, in the order the app uses them', () => {
  const babyId = `baby-${run}`;
  const baby = (): string => client.name(`babies/${babyId}`);
  const event = (uid: string, author: TestUser): Record<string, unknown> => ({
    uid,
    category: { id: 'feeding', value: 'האכלה', imagePath: 'assets/images/feeding.png' },
    comment: '',
    time: new Date(),
    createdBy: 'Test User',
    lastEditedBy: null,
    createdByUid: author.uid,
  });
  const newBaby = (usersUids: string[]): Record<string, unknown> => ({
    uid: babyId,
    name: 'נועה',
    gender: 'Female',
    birthDate: new Date('2026-06-01T00:00:00Z'),
    imageUrl: null,
    eventsData: [],
    measurementsData: [],
    milestonesData: [],
    usersUids,
  });

  it('creates a baby only with the creator as its single member and empty lists', async () => {
    assert.equal(await commit(as(alice), setWrite(baby(), newBaby([alice.uid, bob.uid]))), DENIED);
    assert.equal(await commit(as(alice), setWrite(baby(), newBaby([bob.uid]))), DENIED);
    assert.equal(
      await commit(as(alice), setWrite(baby(), { ...newBaby([alice.uid]), eventsData: [event('e0', alice)] })),
      DENIED,
    );
    assert.equal(await commit(as(alice), setWrite(baby(), { ...newBaby([alice.uid]), gender: 'Other' })), DENIED);
    assert.equal(await commit('anonymous', setWrite(baby(), newBaby([alice.uid]))), DENIED);
    assert.equal(await commit(as(alice), setWrite(baby(), newBaby([alice.uid]))), ALLOWED);
  });

  it('lets a signed-in user open a baby by its share code, but not list babies', async () => {
    assert.equal(await status(client.get(`babies/${babyId}`, as(bob))), ALLOWED);
    assert.equal(await status(client.get(`babies/${babyId}`, 'anonymous')), DENIED);
    assert.equal(await status(client.list('babies', as(bob))), DENIED);
  });

  it('lets a non-member join by adding only themselves', async () => {
    assert.equal(await commit(as(bob), arrayWrite(baby(), { usersUids: { union: [carol.uid] } })), DENIED);
    assert.equal(await commit(as(bob), arrayWrite(baby(), { usersUids: { union: [bob.uid, carol.uid] } })), DENIED);
    assert.equal(
      await commit(as(bob), arrayWrite(baby(), { usersUids: { union: [bob.uid] }, eventsData: { union: [event('e-join', bob)] } })),
      DENIED,
    );
    assert.equal(await commit(as(bob), updateWrite(baby(), { usersUids: [bob.uid] })), DENIED);
    assert.equal(await commit(as(bob), arrayWrite(baby(), { usersUids: { union: [bob.uid] } })), ALLOWED);
    // Then they add the baby to their own profile, and see the other member's.
    assert.equal(await commit(as(bob), updateWrite(client.name(`users/${bob.uid}`), { babiesUids: [babyId] })), ALLOWED);
    assert.equal(await status(client.get(`users/${alice.uid}`, as(bob))), ALLOWED);
  });

  it('lets members add, edit and delete items and change the photo; nobody else', async () => {
    assert.equal(await commit(as(bob), arrayWrite(baby(), { eventsData: { union: [event('e1', bob)] } })), ALLOWED);
    assert.equal(await commit(as(alice), arrayWrite(baby(), { milestonesData: { union: [{ uid: 's1', date: new Date(), description: 'צעד ראשון', createdByUid: alice.uid }] } })), ALLOWED);
    // mutateArray as app versions from before lastMutation wrote it: one list, no stamp.
    assert.equal(
      await commit(as(alice), updateWrite(baby(), { eventsData: [{ ...event('e1', bob), comment: 'נערך', lastEditedBy: 'Alice' }] })),
      ALLOWED,
    );
    assert.equal(await commit(as(alice), updateWrite(baby(), { eventsData: [] })), ALLOWED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { imageUrl: 'https://example.test/baby.jpg' })), ALLOWED);

    assert.equal(await commit(as(carol), arrayWrite(baby(), { eventsData: { union: [event('e2', carol)] } })), DENIED);
    assert.equal(await commit(as(carol), updateWrite(baby(), { imageUrl: null })), DENIED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { uid: 'other-id' })), DENIED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { name: '' })), DENIED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { unknownField: true })), DENIED);
  });

  it('lets a member stamp an edit or a delete as their own', async () => {
    assert.equal(await commit(as(alice), arrayWrite(baby(), { eventsData: { union: [event('e3', bob)] } })), ALLOWED);
    const edited = { ...event('e3', bob), comment: 'נערך', lastEditedBy: 'Alice' };
    assert.equal(await commit(as(alice), mutationWrite(baby(), { eventsData: [edited] }, alice.uid)), ALLOWED);
    assert.equal(await commit(as(alice), mutationWrite(baby(), { milestonesData: [] }, alice.uid)), ALLOWED);
    assert.equal(await commit(as(bob), mutationWrite(baby(), { eventsData: [] }, bob.uid)), ALLOWED);

    const { lastMutation } = (await client.read(`babies/${babyId}`)) ?? {};
    assert.equal((lastMutation as { byUid?: unknown }).byUid, bob.uid);
    assert.ok((lastMutation as { at?: unknown }).at instanceof Date);
  });

  it('still accepts writes that leave the stamp alone, from older app versions and for other fields', async () => {
    assert.equal(await commit(as(alice), arrayWrite(baby(), { eventsData: { union: [event('e4', alice)] } })), ALLOWED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { eventsData: [] })), ALLOWED);
    assert.equal(await commit(as(alice), updateWrite(baby(), { imageUrl: null })), ALLOWED);
  });

  it('rejects a stamp that is forged, not at the server time, malformed or by a non-member', async () => {
    const lists = { eventsData: [] };
    assert.equal(await commit(as(alice), mutationWrite(baby(), lists, bob.uid)), DENIED);
    assert.equal(await commit(as(carol), mutationWrite(baby(), lists, carol.uid)), DENIED);
    assert.equal(await commit('anonymous', mutationWrite(baby(), lists, alice.uid)), DENIED);

    const { lastMutation: current } = (await client.read(`babies/${babyId}`)) ?? {};
    const badStamps: unknown[] = [
      { byUid: alice.uid },
      { byUid: alice.uid, at: new Date('2020-01-01') },
      { byUid: alice.uid, at: new Date() },
      // Bob's stamp, taken over at its own time.
      { ...(current as Record<string, unknown>), byUid: alice.uid },
      alice.uid,
      null,
    ];
    for (const lastMutation of badStamps) {
      assert.equal(await commit(as(alice), updateWrite(baby(), { ...lists, lastMutation })), DENIED);
    }
    assert.equal(
      await commit(
        as(alice),
        updateWrite(baby(), { ...lists, lastMutation: { byUid: alice.uid, extra: 1 } }, ['lastMutation.at']),
      ),
      DENIED,
    );
    assert.equal(await commit(as(alice), updateWrite(baby(), { lastMutation: {} }, ['lastMutation.at'])), DENIED);
  });

  it('does not let a non-member stamp the baby while joining', async () => {
    assert.equal(
      await commit(
        as(carol),
        updateWrite(baby(), { usersUids: [alice.uid, bob.uid, carol.uid], lastMutation: { byUid: carol.uid } }, ['lastMutation.at']),
      ),
      DENIED,
    );
  });

  it('lets a member leave, but not remove or add anyone else', async () => {
    assert.equal(await commit(as(alice), arrayWrite(baby(), { usersUids: { remove: [bob.uid] } })), DENIED);
    assert.equal(await commit(as(alice), arrayWrite(baby(), { usersUids: { union: [carol.uid] } })), DENIED);
    assert.equal(await status(client.delete(`babies/${babyId}`, as(alice))), DENIED);

    // BabiesService.removeUser writes the whole list without the member who leaves.
    assert.equal(await commit(as(alice), updateWrite(baby(), { usersUids: [alice.uid] })), DENIED);
    assert.equal(await commit(as(bob), updateWrite(baby(), { usersUids: [] })), DENIED);
    assert.equal(await commit(as(bob), updateWrite(baby(), { usersUids: [alice.uid, carol.uid] })), DENIED);
    assert.equal(await commit(as(bob), updateWrite(baby(), { usersUids: [alice.uid] })), ALLOWED);
    assert.deepEqual((await client.read(`babies/${babyId}`))?.usersUids, [alice.uid]);
  });

  it('lets a user who left take the baby off their own profile, and nobody else do it', async () => {
    const own = client.name(`users/${bob.uid}`);
    const removal = arrayWrite(own, { babiesUids: { remove: [babyId] } });
    assert.equal(await commit(as(alice), removal), DENIED);
    assert.equal(await commit('anonymous', removal), DENIED);
    assert.deepEqual((await client.read(`users/${bob.uid}`))?.babiesUids, [babyId]);

    assert.equal(await commit(as(bob), removal), ALLOWED);
    assert.deepEqual((await client.read(`users/${bob.uid}`))?.babiesUids, []);
  });

  it('still lets a member leave with arrayRemove, as older app versions do', async () => {
    assert.equal(await commit(as(bob), arrayWrite(baby(), { usersUids: { union: [bob.uid] } })), ALLOWED);
    assert.equal(await commit(as(bob), arrayWrite(baby(), { usersUids: { remove: [bob.uid] } })), ALLOWED);
    assert.deepEqual((await client.read(`babies/${babyId}`))?.usersUids, [alice.uid]);
  });

  it('lets only the last member delete the baby', async () => {
    assert.equal(await status(client.delete(`babies/${babyId}`, as(bob))), DENIED);
    assert.equal(await status(client.delete(`babies/${babyId}`, as(carol))), DENIED);
    assert.equal(await status(client.delete(`babies/${babyId}`, as(alice))), ALLOWED);
  });
});

describe('everything else', () => {
  it('is denied by default', async () => {
    assert.equal(await commit(as(alice), setWrite(client.name(`unlisted/${run}`), { any: 1 })), DENIED);
    assert.equal(await status(client.get(`unlisted/${run}`, as(alice))), DENIED);
    assert.equal(await status(client.list('emulatorPushCaptures', as(alice))), DENIED);
    assert.equal(await commit(as(alice), setWrite(client.name(`users/${alice.uid}/other/${run}`), { any: 1 })), DENIED);
  });
});
