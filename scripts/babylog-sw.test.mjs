// Delivers pushes to src/babylog-sw.js in headless Chrome and checks which
// notification stays on display. Run it with `npm run test:sw`.
//
// The push events, the worker and Angular's ngsw-worker.js are real. The
// display is not: headless Chrome cannot show notifications everywhere, and
// where it can they pop up on the desktop, so DISPLAY below stands in for it.
//
// It needs no build and no emulators, only Chrome (set CHROME_PATH if it is
// not in a usual place) and Node 22+ (global WebSocket). Chrome can reach
// nothing but the server started here, so no push service is ever involved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const FILES = {
  '/babylog-sw.js': ['src/babylog-sw.js', 'text/javascript'],
  '/ngsw-worker.js': ['node_modules/@angular/service-worker/ngsw-worker.js', 'text/javascript'],
};
/** An app with nothing to cache. Angular's worker unregisters itself when `ngsw.json` is missing. */
const MANIFEST = {
  configVersion: 1,
  timestamp: 1,
  index: '/index.html',
  assetGroups: [],
  dataGroups: [],
  hashTable: {},
  navigationUrls: [],
};
const TIMEOUT_MS = 15_000;

/**
 * Runs in the worker before the app's script. Keeps notifications in memory by
 * the rules of the Notifications API: a tag's notification is replaced by the
 * next one, `data` is a structured clone, and both calls take a moment.
 * `shown` counts the calls, so a notification shown again is told apart.
 */
const DISPLAY = `
  let notifications = [];
  let shown = 0;
  const aMoment = () => new Promise((done) => setTimeout(done, 5));
  ServiceWorkerRegistration.prototype.showNotification = async (title, options = {}) => {
    const notification = { ...structuredClone(options), title, shown: ++shown };
    await aMoment();
    notifications = notifications.filter(({ tag }) => !tag || tag !== notification.tag);
    notifications.push(notification);
  };
  ServiceWorkerRegistration.prototype.getNotifications = async ({ tag = '' } = {}) => {
    await aMoment();
    return notifications.filter((notification) => !tag || notification.tag === tag);
  };
`;

/** An update time, as the Cloud Function sends it, and earlier and later ones. */
const TIME = 1_766_224_800_123;
const EARLIER = TIME - 1;
const LATER = TIME + 1;

let server;
let chrome;
let profile;
let browser;
let origin;
let page;
let worker;
let registrationId;
let tagCount = 0;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Polls until `probe` returns something truthy. */
async function eventually(what, probe) {
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(25);
  }
}

function findChrome() {
  const windowsPath = 'Google/Chrome/Application/chrome.exe';
  const found = [
    process.env.CHROME_PATH,
    ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].map(
      (folder) => folder && join(folder, windowsPath),
    ),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error('Chrome not found; set CHROME_PATH.');
  return found;
}

async function startServer() {
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><title>test</title>');
    } else if (pathname === '/worker.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(`${DISPLAY}\nimportScripts('/babylog-sw.js');`);
    } else if (pathname === '/ngsw.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(MANIFEST));
    } else if (FILES[pathname]) {
      const [file, type] = FILES[pathname];
      response.setHeader('Content-Type', type);
      response.end(readFileSync(join(ROOT, file)));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
}

/** Starts Chrome and connects to it over the DevTools Protocol. */
async function startChrome() {
  profile = mkdtempSync(join(tmpdir(), 'baby-log-sw-test-'));
  chrome = spawn(
    findChrome(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  // Chrome writes the port it chose, then the path of its socket.
  const portFile = join(profile, 'DevToolsActivePort');
  const [port, path] = await eventually('Chrome to start', () => {
    const lines = existsSync(portFile) ? readFileSync(portFile, 'utf8').split('\n') : [];
    return lines.length > 1 && lines;
  });
  browser = await connect(`ws://127.0.0.1:${port}${path}`);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((open, fail) => {
    socket.onopen = open;
    socket.onerror = () => fail(new Error('Could not connect to Chrome.'));
  });

  let lastId = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      events.push(message);
      return;
    }
    const { done, fail } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) fail(new Error(message.error.message));
    else done(message.result);
  };
  return {
    events,
    close: () => socket.close(),
    send: (method, params = {}, sessionId = undefined) =>
      new Promise((done, fail) => {
        const id = ++lastId;
        pending.set(id, { done, fail });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      }),
  };
}

async function evaluate(sessionId, expression) {
  const { result, exceptionDetails } = await browser.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
}

async function attach(targetId) {
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  return sessionId;
}

/** Opens a page of the app's origin with the worker active, then hides it. */
async function startWorker() {
  const { targetId } = await browser.send('Target.createTarget', { url: `${origin}/` });
  page = await attach(targetId);
  await eventually('the page to load', () =>
    evaluate(page, `location.origin === '${origin}' && document.readyState === 'complete'`),
  );
  await evaluate(
    page,
    `navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready).then(() => true)`,
  );

  // Staying attached also keeps the worker, and its notifications, alive.
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'service_worker' }] });
  worker = await attach(targetInfos.find(({ url }) => url === `${origin}/worker.js`).targetId);

  await browser.send('ServiceWorker.enable', {}, page);
  registrationId = await eventually('the worker registration', () =>
    browser.events
      .filter(({ method }) => method === 'ServiceWorker.workerRegistrationUpdated')
      .flatMap(({ params }) => params.registrations)
      .find(({ scopeURL }) => scopeURL === `${origin}/`)?.registrationId,
  );

  // The worker shows nothing while a page of the app is visible.
  await browser.send('Target.createTarget', { url: 'about:blank' });
  await eventually('the page to be hidden', () => evaluate(page, `document.visibilityState === 'hidden'`));
}

/** A tag no other test uses. */
function newTag() {
  return `event-${++tagCount}`;
}

/** The Cloud Function's payload for one event; undefined fields are left out. */
function payload(tag, body, updatedAtMs) {
  return {
    title: 'נועה • האכלה',
    body,
    route: '/baby-events?babyId=baby-1',
    babyId: 'baby-1',
    tag,
    type: 'event',
    updatedAtMs: updatedAtMs === undefined ? undefined : String(updatedAtMs),
  };
}

function deliver(data) {
  return browser.send(
    'ServiceWorker.deliverPushMessage',
    { origin, registrationId, data: JSON.stringify({ data }) },
    page,
  );
}

/** The displayed notifications with this tag, or all of them. */
function displayed(tag = '') {
  return evaluate(worker, `self.registration.getNotifications({ tag: '${tag}' })`);
}

/**
 * Delivers the payloads together, and returns what is displayed under the tag
 * once the worker has handled them all: it takes pushes in turn, so a last one
 * under a tag of its own is shown only after them.
 */
async function afterPushes(tag, ...payloads) {
  const last = newTag();
  await Promise.all([...payloads, payload(last, 'last')].map(deliver));
  await eventually('the pushes to be handled', async () => (await displayed(last)).length);
  return displayed(tag);
}

function bodies(notifications) {
  return notifications.map(({ body }) => body);
}

describe('babylog-sw.js, pushes about the same item', () => {
  before(async () => {
    await startServer();
    await startChrome();
    await startWorker();
  });

  after(async () => {
    browser?.close();
    if (chrome && chrome.exitCode === null) {
      const exited = new Promise((done) => chrome.once('exit', done));
      chrome.kill();
      await exited;
    }
    server?.closeAllConnections();
    server?.close();
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('replaces the notification with a newer one, and keeps its data', async () => {
    const tag = newTag();
    assert.deepEqual(bodies(await afterPushes(tag, payload(tag, 'added', TIME))), ['added']);

    const [notification, ...others] = await afterPushes(tag, payload(tag, 'edited', LATER));

    assert.equal(notification.body, 'edited');
    assert.deepEqual(notification.data, {
      route: '/baby-events?babyId=baby-1',
      babyId: 'baby-1',
      type: 'event',
      updatedAtMs: LATER,
    });
    assert.equal(others.length, 0);
  });

  it('ignores an older one that arrives late', async () => {
    const tag = newTag();
    const newer = await afterPushes(tag, payload(tag, 'deleted', TIME));

    assert.deepEqual(await afterPushes(tag, payload(tag, 'added', EARLIER)), newer);
    assert.deepEqual(bodies(newer), ['deleted']);
  });

  it('ignores a second delivery of the same one', async () => {
    const tag = newTag();
    const push = payload(tag, 'added', TIME);
    const first = await afterPushes(tag, push);

    // The same `shown`, so it was not shown again.
    assert.deepEqual(await afterPushes(tag, push), first);
    assert.deepEqual(bodies(first), ['added']);
  });

  it('keeps the newest when several arrive together, in any order', async () => {
    for (const times of [[LATER, TIME, EARLIER], [EARLIER, LATER, TIME], [EARLIER, TIME, LATER]]) {
      const tag = newTag();
      const pushes = times.map((time) => payload(tag, String(time), time));

      assert.deepEqual(bodies(await afterPushes(tag, ...pushes)), [String(LATER)], `order ${times.join(', ')}`);
    }
  });

  it('shows a push without a valid time, as before', async () => {
    for (const time of [undefined, '', 'soon', '-1', '9'.repeat(400)]) {
      const tag = newTag();
      await afterPushes(tag, payload(tag, 'timed', TIME));

      assert.deepEqual(bodies(await afterPushes(tag, payload(tag, 'untimed', time))), ['untimed'], `time ${time}`);
    }
  });

  it('replaces a notification that has no valid time, as before', async () => {
    const tag = newTag();
    await afterPushes(tag, payload(tag, 'untimed'));

    assert.deepEqual(bodies(await afterPushes(tag, payload(tag, 'timed', EARLIER))), ['timed']);
  });

  it('compares only notifications with the same tag', async () => {
    const [tag, other] = [newTag(), newTag()];
    await afterPushes(tag, payload(tag, 'newer', LATER));

    assert.deepEqual(bodies(await afterPushes(other, payload(other, 'older', EARLIER))), ['older']);
    assert.deepEqual(bodies(await displayed(tag)), ['newer']);

    const { tag: _, ...untagged } = payload(tag, 'untagged', EARLIER);
    await afterPushes(tag, untagged);
    assert.ok(bodies(await displayed()).includes('untagged'));
  });
});
