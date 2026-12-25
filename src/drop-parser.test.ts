import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDrop } from "./drop-parser.js";

test("recognizes mixed Cyrillic Shuffle labels and preserves the exact ASCII code", () => {
  const parsed = parseDrop("Shuffle VIP\nC\u043ed\u0435: TestA123\nValu\u0435: $15.00\nRequir\u0435ment: $50,000\nClaim Limit: 200 users", "SHUFFLE");
  assert.deepEqual(parsed, {code: "TestA123", value: "$15.00", requirement: "$50,000", claimLimit: "200"});
});

test("recognizes normal labels and optional literal backticks", () => {
  assert.deepEqual(parseDrop("Code: `TEST123`\nValue: $2.50\nRequirements: $7,500 wagered\nClaim Limit: 2,000 users", "SHUFFLE"), {
    code: "TEST123", value: "$2.50", requirement: "$7,500", claimLimit: "2,000"
  });
});

test("rejects invalid, lookalike, overlong and unrelated code text", () => {
  for (const text of ["Code: TEST\u043e123", "Code: " + "A".repeat(33), "Not a code: TEST1234", "Code: TEST 1234", "No drop here"]) {
    assert.equal(parseDrop(text, "SHUFFLE"), undefined);
  }
});

test("preserves the established Thrill extraction", () => {
  assert.deepEqual(parseDrop("Code: THRILL01\nValue: $5.00\n7-Day Wager: $500\n7-Day Loss: $50\nClaims: 200", "THRILL"), {
    code: "THRILL01", value: "$5.00", wager: "$500", loss: "$50", claims: "200"
  });
  assert.equal(parseDrop("C\u043ed\u0435: TEST1234", "THRILL"), undefined);
});
