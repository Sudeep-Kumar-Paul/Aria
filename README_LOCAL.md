# ARIA: LOCAL SYSTEM CONTROL SETUP

To give Vaishu full control over your computer (opening local apps, folders, and real files), you must run this project on your own machine.

Prefer a real Windows app with a Start Menu entry and an icon? See
[DESKTOP.md](DESKTOP.md) — `npm run dist` builds an installer and a portable
`.exe`. It's the same server and the same UI, so everything below still applies.

## Prerequisites
- **Node.js**: Install from [nodejs.org](https://nodejs.org/)
- **API Key**: A Gemini API key, which you paste into Vaishu at login. Get one free at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).

## Steps to Run Locally
1. **Download**: Export this project as a ZIP (from the settings menu in AI Studio) and extract it.
2. **Install Dependencies**:
   ```bash
   npm install
   ```
3. **Start the Controller**:
   ```bash
   npm run dev
   ```
4. **Open Vaishu**: Visit `http://localhost:3000` in your browser.
5. **Sign in and set up**: Sign in with Google, then enter the name Vaishu should call you and your Gemini API key.

Your key is sent to the local server and held in memory only — never written to
disk and never stored in the browser. Restarting the server means entering it
again, which is deliberate. There is no `.env` key to configure.

## Capabilities When Running Locally
- **"Open Spotify"**: Will launch the actual Spotify app on your system.
- **"Play Bohemian Rhapsody"**: Finds the video on YouTube and actually starts it playing.
- **"Find my resume"**: Searches your home folders recursively and returns real paths — no guessing.
- **"What's on my screen?"**: Takes a screenshot and looks at it. Say "watch my screen" for a continuous view, and "stop watching" to end it.
- **"Create a folder named Project"**: Will create a real folder on your hard drive.
- **"Write a script to hello.py"**: Will save a real file to your Desktop.
- **"What's my system info?"**: Vaishu can run shell commands like `systeminfo` or `uname -a` to tell you about your PC.

### Screenshot support
Screen capture works out of the box on Windows (PowerShell) and macOS
(`screencapture`). On Linux you need one of `import` (ImageMagick),
`gnome-screenshot`, `spectacle`, or `scrot` installed.

## Troubleshooting the login step

`npm run dev` starts `server.ts` once and never reloads it. Editing the server
therefore changes nothing until you stop the terminal and start it again — and a
browser talking to the old process gets a 404 for endpoints that only exist in
the new one. On startup the terminal prints a `Routes:` line; if you don't see
it, the process answering your browser is older than the code on disk. Use
`npm run dev:watch` if you'd rather it restart itself on every server change.

Also make sure you're on `http://localhost:3000`. Vite's own port serves the
same UI but has none of the `/api` routes behind it, so every request fails.

If the setup box says the key itself was rejected, make a fresh one at
[aistudio.google.com/apikey](https://aistudio.google.com/apikey) — and note that
any key that was ever committed or built into `dist/` should be considered
burned and replaced. The exact reason Gemini gave is printed in the terminal.

## Memory is separate for every account

Each email address gets its own memory. What Vaishu remembers, the conversation
transcript, the saved files and the name she calls you are all stored under
`users/{uid}/…`, where `uid` is the Firebase id of the signed-in Google account
— one email, one uid, one memory. Nothing is shared between accounts, and the
security rules only let an account read and write its own subtree, so signing in
as a different email gives Vaishu a blank slate rather than someone else's
history.

The uid is used rather than the email string itself because it's stable: it
survives the address being renamed, and it has no case or alias ambiguity.

The API key plays no part in this. It is a credential for talking to Gemini, not
an identity — swapping to a new key leaves your memory exactly where it was.

### Deploying the rules

`firestore.rules` is a local file. Editing it changes nothing until it is pushed
to Firebase:

```bash
npm i -g firebase-tools   # once
firebase login            # once
firebase deploy --only firestore:rules
```

`firebase.json` points the CLI at `firestore.rules` and `.firebaserc` names the
project, so the command above needs no arguments. Without those two files the
CLI has nothing to deploy and exits telling you the directory isn't a Firebase
project.

Skip the deploy and Vaishu appears to have lost her memory entirely — every read
and write comes back permission-denied.

### Two traps worth knowing about

Rules **do not cascade into subcollections**. `history`, `memories` and `files`
each need their own `match` block; deleting one does not fall back to the
parent's rule, it denies that collection outright.

`allow write` covers create, update **and** delete — but on a delete there is no
incoming document, so `request.resource` is null. A rule like
`allow write: … request.resource.data.userId == request.auth.uid` therefore
errors while being evaluated and **denies every delete**. Nothing throws on the
client, so a delete button reports success while the data stays put. Deletes only
need to prove ownership, so the rules split the two:

```
allow create, update: if isOwner(userId) && <payload check>;
allow delete:         if isOwner(userId);
```

Both of these are enforced by a static check that reads `src/App.tsx` and
`firestore.rules` and cross-checks them. It needs no network and no emulator:

```bash
npm run check:isolation
```

## Security
**System control is restricted to this machine.** Everything under
`/api/system/*` — shell commands, file access, screenshots — only answers
requests coming from localhost. If you genuinely want to reach Vaishu from another
device on your network, start the server with
`ARIA_ALLOW_REMOTE_SYSTEM_CONTROL=true`, and understand that this hands anyone
who can reach the port a shell on your computer.

**Do not deploy this publicly with system control enabled.** The shell and
screenshot endpoints are designed for a machine you own and sit at.

**Security Warning**: Only give Vaishu shell command permissions if you trust the commands she generates. She is loyal, but she is powerful!
