// Verifies the LIVE Google Apps Script deployment against this repo.
// Run after every change to the RSVP form or Code.gs:  node scripts/rsvp/check-live.mjs
// 1. Live SCRIPT_VERSION must equal the one in scripts/rsvp/Code.gs (catches "forgot to redeploy").
// 2. A self-test RSVP containing every field must come back with every Sheet column filled.
//    The script deletes the self-test response from the Form and Sheet before replying.
// Reads RSVP_SCRIPT_URL / RSVP_SCRIPT_SECRET from .env.local; never prints the secret.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const env = { ...process.env };
if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^(RSVP_SCRIPT_(?:URL|SECRET))=(.*)$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
  }
}
assert.ok(env.RSVP_SCRIPT_URL && env.RSVP_SCRIPT_SECRET, 'RSVP_SCRIPT_URL and RSVP_SCRIPT_SECRET must be set');

const code = fs.readFileSync('scripts/rsvp/Code.gs', 'utf8');
const repoVersion = Number(code.match(/const SCRIPT_VERSION = (\d+);/)[1]);
const titles = [...code.matchAll(/^\s+'?[\w.]+'?: \['([^']+)'/gm)].map((m) => m[1]);

const live = await (await fetch(env.RSVP_SCRIPT_URL, { redirect: 'follow' })).json().catch(() => ({}));
assert.equal(live.version, repoVersion,
  `Live Apps Script is version ${live.version ?? '(old, no version)'} but repo Code.gs is ${repoVersion}. ` +
  'Paste Code.gs into the Apps Script project, run setup, and deploy a New version of the existing deployment.');

const payload = {
  action: 'selftest', secret: env.RSVP_SCRIPT_SECRET,
  name: 'INTEGRATION TEST — self-test', guests: 2, side: 'science', events: ['Haldi', 'Mehendi'],
  food: { day1: 'Veg', day2: 'Non-veg' }, stay: 'friends-bungalow', arrive: '2027-01-16', leave: '2027-01-19', dance: 'yes',
  note: 'self-test', submissionId: crypto.randomUUID(),
};
const result = await (await fetch(env.RSVP_SCRIPT_URL, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), redirect: 'follow',
})).json();
assert.equal(result.ok, true, 'Self-test RSVP was rejected by the live script');
const blank = titles.filter((t) => !result.saved?.[t]);
assert.deepEqual(blank, [], `These Sheet columns came back empty: ${blank.join(', ')}`);
assert.ok(result.removed >= 1, 'Self-test row was not cleaned up');
console.log(`Live RSVP script v${live.version} OK: ${titles.length} columns saved (${titles.join(' | ')}); self-test row removed.`);
