import { test } from "node:test";
import assert from "node:assert/strict";
import { SHUFFLE_CHANNEL_ID, getDropPlatform, isConfiguredThrillSource, dropHeading, getDropDestinations } from "./source-channels.js";

test("routes the requested marked channel ID as Shuffle even if also configured as Thrill", () => {
  assert.equal(SHUFFLE_CHANNEL_ID, "-1002185512641");
  assert.equal(getDropPlatform(SHUFFLE_CHANNEL_ID, new Set([SHUFFLE_CHANNEL_ID])), "SHUFFLE");
  assert.equal(dropHeading("SHUFFLE"), "🔥 <b>SHUFFLE DROP</b>");
});

test("preserves configured Thrill identities and ignores unknown chats", () => {
  const thrill = new Set(["-1001234567890"]);
  assert.equal(getDropPlatform("-1001234567890", thrill), "THRILL");
  assert.equal(dropHeading("THRILL"), "🔥 <b>THRILL DROP</b>");
  assert.equal(getDropPlatform("-1009876543210", thrill), undefined);
  assert.equal(getDropPlatform("2185512641", thrill), undefined);
});

test("preserves existing source exclusions and removes redundant Shuffle IDs from Thrill resolution", () => {
  assert.deepEqual(
    ["@thrilldrops", "@Thrillcom", "3085902874", "-1003085902874", "2185512641", SHUFFLE_CHANNEL_ID, "@AnotherSource"].filter(isConfiguredThrillSource),
    ["@thrilldrops", "@Thrillcom", "@AnotherSource"]
  );
});


test("routes Shuffle only to ABCKNOX and leaves all Thrill destinations intact", () => {
  const existing = [-1002312794442, -1003653622779, -1003928018764];
  assert.deepEqual(getDropDestinations("SHUFFLE", existing), [-1003928018764]);
  assert.deepEqual(getDropDestinations("THRILL", existing), existing);
});
