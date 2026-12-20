<p align="center">
  <a href="https://baby-log-management.web.app">
  <img src="assets-source/logo-with-text.jpeg" alt="Baby-Log image">
  </a>
</p>

# Baby-Log

> Baby-Log is a SaaS (Software as a Service) web application born from a personal challenge.<br>
> Recognizing the lack of adequate solutions in the market (both free and paid), I developed this dedicated application to address a specific need.<br>
> Built using "Angular framework" with the "Angular Material" library for its user interface.<br>
> This application use Firebase (Google Cloud) for the backend.<br>
> Baby-Log represents a tailored solution to a problem that demanded a custom approach.

## Usage

The Baby-Log application is designed to simplify tracking important information about your baby and make it easy to share updates instantly with family members, such as parents and grandparents.<br>
The app allows you to effortlessly keep track of all activities and events related to your baby, as well as monitor their growth over time.

[Visit the Website Application](https://baby-log-management.web.app)

## Installation On Local Machine

Requirements: Node.js 22+, the [Firebase CLI](https://firebase.google.com/docs/cli) and a Java runtime (JDK 21+) for the Firebase emulators.

1. Navigate in Console/CMD to the desired location and clone the repository:

```bash
git clone https://github.com/HaimGoldest/baby-log.git
```

2. Open the baby-log folder:

```bash
cd baby-log
```

3. Install dependencies, for the app and for the Cloud Functions in `functions/`:

```bash
npm install
npm --prefix functions install
```

4. Run the application against the local Firebase emulators:

```bash
npm run start:with-emulators
```

This builds the Cloud Functions, starts the Auth, Firestore, Functions, Storage and Hosting emulators (emulator UI on `http://127.0.0.1:4000`) and the dev server on `http://localhost:4200/`. The development build always talks to the emulators, never to the live project.

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Dev server only, on `http://localhost:4200/` |
| `npm run start:with-emulators` | Emulators and dev server together |
| `npm run firebase:emulators` | Emulators only, after building `functions/`; imports `./firebase-emulator-data` and saves back to it on exit |
| `npm run test:emulators` | Security-rules and Cloud Functions tests in throwaway emulators (needs their ports free) |
| `npm run lint` | ESLint over `src/**/*.ts` and `src/**/*.html` |
| `npm run build` | Production build to `dist/baby-log/browser`, including the service worker |
| `npm run icons:generate` | Regenerates the PWA icons and favicon from `assets-source/logo.jpeg` (Windows PowerShell) |
| `npm run images:generate` | Regenerates the login logo and link-preview image from `assets-source/logo-with-text.jpeg` (Windows PowerShell) |

Before opening a pull request, make sure these all pass with 0 errors:

```bash
npx tsc -p tsconfig.app.json --noEmit
npm run lint
npm run build
npm --prefix functions run lint
npm --prefix functions run build
npm --prefix functions run test
npm run test:emulators
```

Merges to `main` deploy to Firebase Hosting through GitHub Actions, and pull requests get a preview channel. Both use the live database and Cloud Functions, and neither deploys them: deploy the Firestore rules and indexes and `functions/` by hand, before merging a change that needs them (see "Deploying" in `functions/CLAUDE.md`).

Guidance for Claude Code lives in `CLAUDE.md`, `functions/CLAUDE.md`, `.claude/rules/`, `.claude/skills/` and `.claude/settings.json` (permissions and edit hooks).

## Contributing

If you would like to contribute to Baby-Log, please follow these steps:

1. Fork the repository.
2. Create a new branch:

```bash
git checkout -b new-branch-name
```

3. Make your changes and commit them:

```bash
git commit -m "Your commit message"
```

4. Push your changes:

```bash
git push origin new-branch-name
```

5. Create a pull request from your branch to the main branch of the original repository.
6. Wait for feedback and approval.
