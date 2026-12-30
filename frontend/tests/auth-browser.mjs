// Exercise sign-in failures and recovery without accounts, Python or cloud access.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import { emptyBrand } from "../src/model.ts";

const dist = new URL("../dist/", import.meta.url);
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    const file = path.startsWith("/assets/") ? path.slice(1) : "index.html";
    const body = await readFile(new URL(file, dist));
    response.setHeader(
      "Content-Type",
      file.endsWith(".js")
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : file.endsWith(".html")
            ? "text/html"
            : "application/octet-stream",
    );
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER || "chrome",
    headless: true,
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const profile = { email: "seller@example.test", brand: emptyBrand };
  let me, login;
  let logins = 0;
  let statuses = 0;
  await page.route("**/api/**", (route) => {
    const name = new URL(route.request().url()).pathname.slice(5);
    if (name === "me") {
      me = route;
      return;
    }
    if (name === "login") {
      login = route;
      logins++;
      return;
    }
    if (name === "status") {
      statuses++;
      return;
    }
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected fixture request" },
    });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/sign-in`);
  await page.clock.install();
  await page.getByLabel("Email address").fill(profile.email);
  await page.getByLabel("Password", { exact: true }).fill("FixturePassword42!");
  const requested = page.waitForRequest("**/api/login");
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await submit.click();
  await requested;
  await me.abort("failed");
  await page.clock.fastForward(8001);
  await page
    .getByRole("status")
    .filter({ hasText: "first connection can take up to 90 seconds" })
    .waitFor();
  assert.equal(
    await page.getByRole("alert").count(),
    0,
    "Startup failure must not overwrite sign-in",
  );
  assert.equal(await submit.isDisabled(), true);
  assert.equal(logins, 1, "A slow connection must not replay credentials");

  await login.abort("failed");
  await page.getByRole("alert").filter({ hasText: "unreachable" }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector(".access-form button.primary").disabled,
  );
  assert.equal(await page.getByRole("status").count(), 0);

  const retried = page.waitForRequest("**/api/login");
  await submit.click();
  await retried;
  await login.fulfill({ json: profile });
  await page.waitForURL("**/studio");
  await page
    .getByRole("button", { name: "Generate content", exact: true })
    .waitFor();
  assert.equal(logins, 2);
  assert.equal(
    statuses,
    1,
    "The AI status check runs independently after sign-in",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser passed: slow sign-in feedback, stale startup failure ignored, failure unlocks retry, successful sign-in opens Studio while AI status is stalled.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
