// Opens Baby-Log in headless Chrome, signed in to the Firebase auth emulator,
// over the Chrome DevTools Protocol. Node 22+ (global fetch and WebSocket); no
// dependencies. Needs the emulators and `ng serve` running (see ../SKILL.md).
//
// CLI:
//   node .claude/skills/run-app/scripts/emulator-sign-in.mjs [--path /baby-events]
//     [--shot <file.png>] [--email test1@test.com] [--width 360] [--height 780] [--port 9333]
// Module:
//   import { openSignedIn } from './.claude/skills/run-app/scripts/emulator-sign-in.mjs';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const AUTH_EMULATOR = 'http://127.0.0.1:9099';
const DEFAULT_APP = 'http://localhost:4200';
const DEFAULT_EMAIL = 'test1@test.com';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Reads the web API key and project id the dev build uses. */
function firebaseConfig() {
  const source = readFileSync(join(ROOT, 'src/environments/environment.development.ts'), 'utf8');
  const read = (key) => source.match(new RegExp(`${key}:\\s*'([^']+)'`))?.[1];
  const apiKey = read('apiKey');
  const projectId = read('projectId');
  if (!apiKey || !projectId) {
    throw new Error('Could not read apiKey/projectId from src/environments/environment.development.ts');
  }
  return { apiKey, projectId };
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  ].filter(Boolean);
  const chrome = candidates.find((path) => existsSync(path));
  if (!chrome) throw new Error('Chrome not found; set CHROME_PATH.');
  return chrome;
}

async function authEmulator(path, init) {
  try {
    return await fetch(`${AUTH_EMULATOR}${path}`, init);
  } catch {
    throw new Error(`The auth emulator is not reachable on ${AUTH_EMULATOR}. Start the emulators first.`);
  }
}

/** The Google rawId of an existing emulator account, so its data is reused. */
async function googleRawId(projectId, email) {
  const res = await authEmulator(
    `/identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:batchGet?maxResults=500`,
    { headers: { Authorization: 'Bearer owner' } },
  );
  const { users = [] } = await res.json();
  const user = users.find((u) => u.email === email);
  return user?.providerUserInfo?.find((p) => p.providerId === 'google.com')?.rawId ?? null;
}

/**
 * Signs in through the emulator's REST API with a fake Google id_token and
 * returns the record the Firebase JS SDK persists in IndexedDB.
 */
async function emulatorSignIn(email) {
  const { apiKey, projectId } = firebaseConfig();
  let rawId = await googleRawId(projectId, email);
  if (!rawId) {
    rawId = `run-app-${email}`;
    console.warn(`No emulator account for ${email}; signing in creates a new, empty one.`);
  }

  const idToken = JSON.stringify({ sub: rawId, email });
  const res = await authEmulator(`/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${apiKey}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
      requestUri: 'http://localhost',
      returnIdpCredential: true,
      returnSecureToken: true,
    }),
  });
  const signIn = await res.json();
  if (!signIn.idToken) throw new Error(`Emulator sign-in failed: ${JSON.stringify(signIn)}`);

  const now = Date.now();
  return {
    key: `firebase:authUser:${apiKey}:[DEFAULT]`,
    value: {
      uid: signIn.localId,
      email,
      emailVerified: false,
      isAnonymous: false,
      displayName: signIn.displayName ?? null,
      photoURL: null,
      providerData: [
        { providerId: 'google.com', uid: rawId, displayName: null, email, phoneNumber: null, photoURL: null },
      ],
      stsTokenManager: {
        refreshToken: signIn.refreshToken,
        accessToken: signIn.idToken,
        expirationTime: now + 3600 * 1000,
      },
      createdAt: String(now),
      lastLoginAt: String(now),
      apiKey,
      appName: '[DEFAULT]',
    },
  };
}

async function connect(port) {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = targets.find((t) => t.type === 'page');
    } catch {
      /* Chrome is still starting */
    }
    if (!target) await sleep(250);
  }
  if (!target) throw new Error('Chrome did not start.');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((open, fail) => {
    ws.onopen = open;
    ws.onerror = fail;
  });

  let seq = 0;
  const pending = new Map();
  const problems = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(JSON.stringify(msg.error)));
      else ok(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params.exceptionDetails;
      problems.push(`exception: ${details.exception?.description ?? details.text}`);
    } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      problems.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((ok, fail) => {
      const id = ++seq;
      pending.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, send, problems };
}

/**
 * Launches headless Chrome, signs in as `email`, and opens the app once the
 * session has settled (normally on /baby-events).
 *
 * @returns Helpers: send (raw CDP), eval, waitFor, goto, click, rightClick,
 *   setViewport, screenshot, problems (console errors/warnings) and close.
 */
export async function openSignedIn({
  email = DEFAULT_EMAIL,
  width = 360,
  height = 780,
  app = DEFAULT_APP,
  port = 9333,
} = {}) {
  const session = await emulatorSignIn(email);
  const profile = mkdtempSync(join(tmpdir(), 'baby-log-chrome-'));
  const chrome = spawn(
    findChrome(),
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const { ws, send, problems } = await connect(port);

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  };

  const waitFor = async (expression, timeoutMs = 15000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch {
        /* the page is navigating */
      }
      await sleep(150);
    }
    throw new Error(`Timed out after ${timeoutMs} ms waiting for: ${expression}`);
  };

  const center = (selector, index) =>
    evaluate(`(() => {
      const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);

  const mouseClick = async (selector, index, button) => {
    const point = await center(selector, index);
    if (!point) throw new Error(`No element matches ${selector} [${index}]`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, clickCount: 1 });
  };

  const setViewport = async (w, h) => {
    const mobile = w < 768;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 5 });
  };

  const close = async () => {
    ws.close();
    chrome.kill();
    await new Promise((done) => {
      if (chrome.exitCode !== null) done();
      else chrome.once('exit', done);
    });
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  try {
    await send('Page.enable');
    await send('Runtime.enable');
    await setViewport(width, height);

    // The SDK reads its user from IndexedDB on the app's origin. A static file
    // on that origin gives a page to write it from without booting the app.
    await send('Page.navigate', { url: `${app}/favicon.ico` });
    await waitFor(`location.origin === ${JSON.stringify(new URL(app).origin)}`);
    await evaluate(`new Promise((done, fail) => {
      const req = indexedDB.open('firebaseLocalStorageDb', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
      req.onerror = () => fail(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction('firebaseLocalStorage', 'readwrite');
        tx.objectStore('firebaseLocalStorage').put(${JSON.stringify({ fbase_key: session.key, value: session.value })});
        tx.oncomplete = () => done(true);
        tx.onerror = () => fail(tx.error);
      };
    })`);

    // Deep links bounce through /loading until the session is ready, so open
    // the root and wait for the guard to settle before navigating in-app.
    await send('Page.navigate', { url: `${app}/` });
    const landed = await waitFor(
      `!['/', '/loading', '/favicon.ico'].includes(location.pathname) && location.pathname`,
      30000,
    );
    if (landed === '/login') throw new Error('The app shows /login: the emulator session was not picked up.');
  } catch (error) {
    await close();
    throw error;
  }

  return {
    send,
    problems,
    eval: evaluate,
    waitFor,
    setViewport,
    close,
    /** Navigates inside the running app, as a deep link cannot. */
    async goto(route) {
      const path = appPath(route);
      await evaluate(
        `history.pushState(null, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate')); true`,
      );
      await waitFor(`location.pathname === ${JSON.stringify(path)}`);
      await sleep(600);
    },
    click: (selector, index = 0) => mouseClick(selector, index, 'left'),
    /** Opens long-press menus: emulated touch closes them again, see SKILL.md. */
    rightClick: (selector, index = 0) => mouseClick(selector, index, 'right'),
    async screenshot(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    },
  };
}

/** Accepts `/preferences` or `preferences`; rejects a path Git Bash rewrote. */
function appPath(route) {
  if (/^[a-z]:[\\/]/i.test(route)) {
    throw new Error(
      `"${route}" is a route Git Bash rewrote into a Windows path. Run from PowerShell, ` +
        'pass it without the leading slash (--path preferences), or set MSYS_NO_PATHCONV=1.',
    );
  }
  return route.startsWith('/') ? route : `/${route}`;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`Unexpected argument: ${argv[i]}`);
    args[argv[i].slice(2)] = argv[i + 1];
  }
  return args;
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (invokedDirectly) {
  const args = parseArgs(process.argv.slice(2));
  let page;
  try {
    page = await openSignedIn({
      email: args.email,
      width: args.width ? Number(args.width) : undefined,
      height: args.height ? Number(args.height) : undefined,
      port: args.port ? Number(args.port) : undefined,
    });
    if (args.path) await page.goto(args.path);
    else await sleep(1000);
    const shot = args.shot ? await page.screenshot(resolve(args.shot)) : null;
    const path = await page.eval('location.pathname');
    console.log(JSON.stringify({ path, screenshot: shot, problems: page.problems }, null, 2));
  } catch (error) {
    console.error(`run-app: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await page?.close();
  }
}
