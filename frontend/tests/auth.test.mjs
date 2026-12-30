import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.ts";
import { GroqCooldown } from "../src/rate-limit.ts";

for (const route of ["login", "register", "me"]) {
  test(`${route} times out without replaying the request or locking AI actions`, async () => {
    let calls = 0;
    const cooldown = new GroqCooldown();
    const api = createApi(
      (_url, { signal }) => {
        calls++;
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      },
      cooldown,
      10,
    );
    // AbortSignal's timeout does not keep Node's event loop alive.
    const keepAlive = setTimeout(() => {}, 1000);
    try {
      await assert.rejects(
        api(route, route === "me" ? undefined : {}),
        route === "register"
          ? /Try signing in before submitting again/
          : /connection took too long/,
      );
      assert.equal(calls, 1);
      assert.equal(cooldown.remaining(), 0);
    } finally {
      clearTimeout(keepAlive);
    }
  });
}

test("the sign-in deadline includes reading the response body", async () => {
  const api = createApi(
    async (_url, { signal }) => ({
      json: () =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    }),
    new GroqCooldown(),
    10,
  );
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(api("login", {}), /connection took too long/);
  } finally {
    clearTimeout(keepAlive);
  }
});
