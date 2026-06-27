# notion-members

Browser automation to retrieve the member list from a Notion workspace. Uses Playwright with a persistent Chrome session. Login runs once; subsequent runs reuse the saved session.

## Requirements

- Node.js >= 18
- Google Chrome installed
- A Google account with access to a Notion workspace

## Setup

```bash
npm install
```

Copy the example env file and fill in your credentials:

```bash
cp .env.example .env
```

```env
GOOGLE_EMAIL=you@gmail.com
GOOGLE_PASSWORD=yourpassword
```

## Running

Make sure Chrome is fully closed before starting, then:

```bash
npm start
```

**First run:** A Chrome window opens and signs in via Google OAuth. After login the session is saved to `.session/` on disk.

**TOTP / 2FA:** The code includes a commented-out TOTP implementation using the `otpauth` library (`src/index.ts`). It was not activated because Google recognized the test machine as a trusted device and skipped the 2FA prompt during login, making it impossible to test end-to-end. The implementation is there and ready to enable.

**Subsequent runs:** The saved session is reused with no login prompt.

## Output

Members are printed to stdout as JSON and saved to `members.json`:

```json
[
  {
    "name": "Jane Doe",
    "email": "jane@example.com",
    "role": "Workspace owner"
  },
  {
    "name": "John Smith",
    "email": "john@example.com",
    "role": "Member"
  }
]
```

A screenshot of the members page is saved to `screenshots/members.png`. A screen recording of the full automation run is also included in the `screenshots/` folder.

> **Note:** Notion renders the members list as a virtualized table. The scraper scrolls incrementally to load all rows, but very large workspaces (hundreds of members) may need additional scroll iterations.

## What I learned

**Google's OAuth flow performs browser integrity checks.** During development, Playwright's bundled Chromium triggered the "This browser may not be secure" page. Launching Playwright with channel: "chrome" uses the locally installed Chrome, which completed the OAuth flow successfully.

**Notion's settings panel is an overlay, not a route.** The Members view cannot be accessed through a direct URL, so the automation navigates through the UI (Workspace Switcher → Settings → People → Members).

**Persistent browser context is the right approach for OAuth flows.** Automating login on every run risks triggering Google's bot detection. `launchPersistentContext` saves cookies and session state to disk so login runs once and everything after is session reuse.

**`force: true` is sometimes necessary for overlapping elements.** Notion renders an overlay container during page transitions that temporarily intercepts pointer events. Playwright's default click action refuses to interact with an obscured element. Using `force: true` alongside `waitFor` on the target element resolves this reliably.
