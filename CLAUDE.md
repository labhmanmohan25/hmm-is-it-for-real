@AGENTS.md

## RSVP form ⇄ Google Sheet (mandatory)

Any change to the RSVP form (`app/components/Rsvp.tsx`) must also update `app/api/rsvp/route.ts`, `scripts/rsvp/Code.gs` (`FIELDS` + `SCRIPT_VERSION`), and the live Apps Script deployment, then pass `node scripts/rsvp/test.mjs` and `node scripts/rsvp/check-live.mjs`. Never leave `INTEGRATION TEST` rows in the Sheet. Full steps: `scripts/rsvp/README.md`.
