import { chromium, BrowserContext, Page } from "playwright";
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
// import * as OTPAuth from "otpauth";

dotenv.config();

const SESSION_DIR = path.join(process.cwd(), ".session");
const SCREENSHOTS_DIR = path.join(process.cwd(), "screenshots");

interface Member {
  name: string;
  email: string;
  role: string;
}

async function isLoggedIn(page: Page): Promise<boolean> {
  await page.goto("https://app.notion.com/", { waitUntil: "domcontentloaded", timeout: 60_000 });
  return Promise.race([
    page.locator(".notion-sidebar-switcher").waitFor({ state: "visible", timeout: 15_000 }).then(() => true),
    page.locator("input[type='email']").waitFor({ state: "visible", timeout: 15_000 }).then(() => false),
  ]).catch(() => false);
}

async function loginWithGoogle(page: Page, email: string, password: string /*, totpSecret?: string */) {
  await page.goto("https://www.notion.so/login");
  await page.getByRole("button", { name: /Google/i }).waitFor({ state: "visible" });
  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("button", { name: /Google/i }).click(),
  ]);
  await popup.getByLabel("Email or phone").waitFor({ state: "visible" });
  await popup.getByLabel("Email or phone").fill(email);
  await popup.getByRole("button", { name: "Next" }).click();

  await popup.getByLabel("Enter your password").waitFor({ state: "visible" });
  await popup.getByLabel("Enter your password").fill(password);
  await popup.getByRole("button", { name: "Next" }).click();
  // if (totpSecret) {
  //   const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(totpSecret) });
  //   await popup.getByLabel("Enter code").waitFor({ state: "visible", timeout: 30_000 });
  //   await popup.getByLabel("Enter code").fill(totp.generate());
  //   await popup.getByRole("button", { name: "Next" }).click();
  // }
  await popup.waitForEvent("close", { timeout: 60_000 });
  await page.waitForURL(/notion\.com/, { timeout: 30_000 });
  await page.locator(".notion-sidebar-switcher").waitFor({ state: "visible", timeout: 30_000 });
}

async function openMembersPanel(page: Page) {
  if (!page.url().includes("app.notion.com") || page.url().includes("login")) {
    await page.goto("https://app.notion.com/", { waitUntil: "domcontentloaded" });
    await page.locator(".notion-sidebar-switcher").waitFor({ state: "visible", timeout: 30_000 });
  }

  await page.locator(".notion-sidebar-switcher").click({ timeout: 15_000 });

  await page.getByRole("button", { name: "Settings", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Settings", exact: true }).click({ force: true });

  // "People" left-nav entry opens the section; "Members" is a sub-tab within it
  await page.locator('[data-testid="settings-tab-members"]').waitFor({ state: "visible" });
  await page.locator('[data-testid="settings-tab-members"]').click();

  await page.getByRole("tab", { name: /^Members/ }).waitFor({ state: "visible" });
  await page.getByRole("tab", { name: /^Members/ }).click();

  await page.locator("[data-index]").first().waitFor({ state: "visible" });
}

async function scrapeMembers(page: Page): Promise<Member[]> {
  const seen = new Set<string>();
  const members: Member[] = [];

  // Members list is virtualized — scroll incrementally until no new rows appear
  let prevCount = -1;
  while (members.length !== prevCount) {
    prevCount = members.length;

    const batch = await page.evaluate((): Member[] => {
      const results: Member[] = [];
      document.querySelectorAll("[data-index]").forEach((row) => {
        const allTitles = Array.from(row.querySelectorAll("[title]"));
        const nameEl = allTitles.find((el) => el.getAttribute("title") && !el.getAttribute("title")?.includes("@"));
        const emailEl = allTitles.find((el) => el.getAttribute("title")?.includes("@"));
        const roleEl = row.querySelector("span.notranslate") ?? row.querySelector("[data-value]");

        const name = nameEl?.getAttribute("title")?.trim() ?? "";
        const email = emailEl?.getAttribute("title")?.trim() ?? "";
        const role = roleEl?.textContent?.trim() ?? "";

        if (name && email) results.push({ name, email, role });
      });
      return results;
    });

    for (const m of batch) {
      if (!seen.has(m.email)) {
        seen.add(m.email);
        members.push(m);
      }
    }

    const lastIndex = await page.evaluate(() => {
      const rows = document.querySelectorAll("[data-index]");
      if (!rows.length) return null;
      return rows[rows.length - 1].getAttribute("data-index");
    });

    if (lastIndex !== null) {
      await page.locator(`[data-index="${lastIndex}"]`).scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (prev) => {
          const rows = document.querySelectorAll("[data-index]");
          return rows.length > 0 && rows[rows.length - 1].getAttribute("data-index") !== prev;
        },
        lastIndex,
        { timeout: 2000 }
      ).catch(() => {});
    }
  }

  return members;
}

async function main() {
  const email = process.env.GOOGLE_EMAIL;
  const password = process.env.GOOGLE_PASSWORD;
  // const totpSecret = process.env.TOTP_SECRET || undefined;
  if (!email || !password) {
    console.error("GOOGLE_EMAIL and GOOGLE_PASSWORD are required.");
    process.exit(1);
  }

  for (const dir of [SESSION_DIR, SCREENSHOTS_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  }

  const context: BrowserContext = await chromium.launchPersistentContext(SESSION_DIR, {
    headless: false,
    channel: "chrome",
    args: ["--disable-blink-features=AutomationControlled"],
    viewport: { width: 1280, height: 800 },
  });

  const page = await context.newPage();

  try {
    const loggedIn = await isLoggedIn(page);

    if (!loggedIn) {
      console.log("No session found. Signing in via Google...");
      await loginWithGoogle(page, email, password /*, totpSecret */);

      console.log("Signed in. Session saved for future runs.");
    } else {
      console.log("Session found. Skipping login.");
    }

    console.log("Opening members panel...");
    await openMembersPanel(page);

    const members = await scrapeMembers(page);

    if (members.length === 0) {
      throw new Error("No members scraped — selector may have drifted. Check the DOM.");
    }

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "members.png"), fullPage: true });
    console.log("Screenshot saved to screenshots/members.png");

    console.log("\nMembers:");
    console.log(JSON.stringify(members, null, 2));

    fs.writeFileSync(path.join(process.cwd(), "members.json"), JSON.stringify(members, null, 2));
    console.log("\nOutput saved to members.json");
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
