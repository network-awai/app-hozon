import assert from "node:assert/strict";
import { test } from "node:test";
import { OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA, parseOtegamiAttachmentHandoff } from "../src/osdk/otegamiHandoff.ts";
import { isPrivateOrLoopbackHost } from "../src/osdk/privateHost.ts";
import hosts from "./fixtures/private-hosts.json" with { type: "json" };

/** What the handoff says about an encrypted attachment stored at `https://<host>`. */
const handoff = (host: string) => {
  const result = parseOtegamiAttachmentHandoff({
    schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
    filename: "a.txt",
    mimeType: "text/plain",
    byteSize: 3,
    sha256: "a".repeat(64),
    sourceMessageIdDigest: "b".repeat(64),
    content: {
      kind: "awaifs-ref",
      cid: "bafyreig3usjfxpveg5p6knmvg6m7sug2ulmxp4b2vf2rf5dwqwtbm2tkee",
      origin: `https://${host}`,
      ciphertextSha256: "d".repeat(64),
      ciphertextBytes: 32,
    },
  });
  return result.ok ? "ok" : result.code;
};

for (const host of [...hosts.private, ...hosts.translated]) {
  test(`never goes to ${host}`, () => {
    assert.equal(isPrivateOrLoopbackHost(host), true);
    assert.equal(handoff(host), "unsafe-origin");
  });
}

for (const host of hosts.public) {
  test(`still goes to ${host}`, () => {
    assert.equal(isPrivateOrLoopbackHost(host), false);
    assert.equal(handoff(host), "ok");
  });
}
