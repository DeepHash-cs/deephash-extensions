import test from "node:test";
import assert from "node:assert/strict";
import { DeepHashClient, voicemailForAgent } from "../src/client.mjs";

/** A row as GET /voicemail/list answers it (staging, 12-12). */
const ROW = {
  voicemail_id: 6, owner_user_uuid: "01a255f7-ec4b-76a7-a6e0-6b054d237364", caller_user_uuid: null, caller_display_name: null,
  caller_address: "13235550177", duration_sec: 17,
  wav_url: "https://media.example/vm/124808/202612/53f0.wav?X-Amz-Expires=604800&X-Amz-Signature=18460edc",
  wav_storage_path: "vm/124808/202612/53f0.wav", wav_variant: "narrowband", transcript: "Hi, this is Karen from Test Dental.",
  transcript_lang: "en", transcript_suspect: 0, read_at: null, created_at: "2026-12-12 13:38:43", updated_at: "2026-12-12 13:38:43",
};

// 12-12, a real OpenClaw: it told the person "1:38 PM PST" for a call at 5:38 in the morning (the row's time is UTC).
test("an agent gets the caller, the time where the person is, and the words", () => {
  assert.deepEqual(voicemailForAgent(ROW, "America/Los_Angeles"), {
    id: 6, number: "323-555-0177", received: "Sat, Dec 12, 2026, 5:38 AM PST", seconds: 17, unread: true,
    words: "Hi, this is Karen from Test Dental.", language: "en",
  });
  assert.match(voicemailForAgent(ROW, "Asia/Tokyo").received, /^Sat, Dec 12, 2026, 10:38 PM/);
  const known = voicemailForAgent({ ...ROW, caller_display_name: "Test Dental", read_at: "2026-12-12 14:00:00" }, "UTC");
  assert.deepEqual([known.from, known.unread], ["Test Dental", false]);
  assert.equal(voicemailForAgent({ ...ROW, caller_address: "442071234567" }, "UTC").number, "442071234567", "another country's number as it came");
});

test("nothing that opens the recording or names the account goes to the agent", async () => {
  const sent = JSON.stringify(voicemailForAgent(ROW, "UTC"));
  for (const secret of ["wav", "http", "X-Amz", ROW.owner_user_uuid, "vm/124808"]) assert.ok(!sent.includes(secret), secret);
  const client = new DeepHashClient({ apiKey: `dhk_1247001_${"a".repeat(48)}`, apiBase: "http://x/api/v1",
    fetchImpl: async () => new Response(JSON.stringify({ success: true, voicemails: [ROW, { ...ROW, voicemail_id: 7 }], limit: 10 }), { status: 200 }) });
  const listed = await client.listVoicemails();
  assert.deepEqual(listed.voicemails.map((v) => v.id), [6, 7]);
  assert.ok(!JSON.stringify(listed).includes("wav"));
});

test("without words the agent is told where the person can read or hear it", () => {
  const silent = voicemailForAgent({ ...ROW, transcript: null, transcript_lang: null }, "UTC");
  assert.equal(silent.words, null);
  assert.match(silent.no_words, /DeepHash on the iPhone/);
  assert.equal(silent.language, undefined);
  assert.equal(voicemailForAgent(ROW, "UTC").no_words, undefined);
});
