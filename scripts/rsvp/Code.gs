// Deploy as a web app executing as you. Keep the response spreadsheet private.
//
// KEEP IN SYNC WITH THE WEBSITE FORM (app/components/Rsvp.tsx).
// Every key the website sends must have an entry in FIELDS below. After any change:
//   1. bump SCRIPT_VERSION,
//   2. paste this file into the Apps Script project, run `setup`, and deploy a New version
//      of the existing deployment (Deploy → Manage deployments → edit → New version),
//   3. run `node scripts/rsvp/check-live.mjs` — it fails if the live script is stale or any
//      field fails to reach the Sheet, and leaves no rows behind.
// `node scripts/rsvp/test.mjs` fails if the form sends a key that FIELDS does not cover.
// Safety net: an unknown key is still saved, in a column named after the key.
const SCRIPT_VERSION = 4;

// Payload key → [Sheet column title, formatter]. Order is the column order for new Forms.
const FIELDS = {
  name: ['Name', function(v) { return v; }],
  guests: ['Guests', function(v) { return String(v); }],
  side: ['Side', function(v) { return v; }],
  events: ['Events', function(v) { return v.join(', '); }],
  'food.day1': ['Food — 17 Jan', function(v) { return v; }],
  'food.day2': ['Food — 18 Jan', function(v) { return v; }],
  note: ['Note', function(v) { return v; }],
  submissionId: ['Submission ID', function(v) { return v; }],
  stay: ['Stay', function(v) { return v === 'own' ? 'Booking own stay' : 'Friends Only bungalow — check-in 17 Jan 2027, checkout 19 Jan 2027'; }],
  dance: ['Stage dance (18 Jan, after varmala)', function(v) { return v === 'yes' ? 'Yes — preparing a dance' : 'No — shy'; }],
  // Travel dates (v4). Written as "Sun 17 Jan 2027 (2027-01-17)" so Sheets never re-reads them as a date
  // in some other locale; the wedding app reads the ISO part in brackets.
  arrive: ['Arriving', travelDate],
  leave: ['Leaving', travelDate]
};
function travelDate(v) {
  if (!v) return 'Not given';
  const d = new Date(v + 'T12:00:00Z');
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' +
    ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' (' + v + ')';
}
const IGNORED_KEYS = ['secret', 'action'];
const TEST_NAME_PREFIX = 'INTEGRATION TEST';

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FORM_ID')) {
    ensureFields(FormApp.openById(props.getProperty('FORM_ID')), []);
    return;
  }
  const form = FormApp.create('Apurva & Manmohan — Wedding RSVPs');
  const sheet = SpreadsheetApp.create('Apurva & Manmohan — RSVP Responses');
  ensureFields(form, []);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());
  props.setProperties({ FORM_ID: form.getId(), SHEET_ID: sheet.getId(), SECRET: Utilities.getUuid() + Utilities.getUuid() });
  console.log('Responses: ' + sheet.getUrl());
  console.log('Form: ' + form.getEditUrl());
  console.log('RSVP_SCRIPT_SECRET=' + props.getProperty('SECRET'));
}

// Public, harmless: lets check-live.mjs confirm the deployed version matches the repo.
function doGet() {
  return json({ok:true, version:SCRIPT_VERSION, fields:Object.keys(FIELDS)});
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const data = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty('SECRET') || data.secret !== props.getProperty('SECRET')) throw new Error('Unauthorized');
    if (!data.name || !Number.isInteger(data.guests) || data.guests < 1 || data.guests > 20 || !data.events.length) throw new Error('Invalid RSVP');
    if (!['own', 'friends-bungalow'].includes(data.stay)) throw new Error('Please choose your stay');
    if (!['yes', 'no'].includes(data.dance)) throw new Error('Please answer the dance question');
    lock.waitLock(20000);
    const form = FormApp.openById(props.getProperty('FORM_ID'));
    // Inspect saved responses, rather than a cache, so retries cannot lose their receipt.
    const previous = findBySubmissionId(form, data.submissionId);
    if (previous && data.action !== 'selftest') return json({ok:true, receipt:previous.getId()});
    const values = toValues(data);
    ensureFields(form, Object.keys(values));
    let response = form.createResponse();
    form.getItems(FormApp.ItemType.TEXT).forEach(function(item) {
      response.withItemResponse(item.asTextItem().createResponse(String(values[item.getTitle()] || '')));
    });
    response = response.submit();
    if (data.action !== 'selftest') return json({ok:true, receipt:response.getId()});
    // Self-test: report what was saved, then remove it from both the Form and the Sheet.
    if (String(data.name).indexOf(TEST_NAME_PREFIX) !== 0) throw new Error('Self-test name must start with ' + TEST_NAME_PREFIX);
    const saved = {};
    response.getItemResponses().forEach(function(item) { saved[item.getItem().getTitle()] = item.getResponse(); });
    SpreadsheetApp.flush();
    const removed = deleteTestResponses();
    return json({ok:true, version:SCRIPT_VERSION, saved:saved, removed:removed});
  } catch (error) {
    return json({ok:false, error:'Could not save RSVP'});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

// Column title → text for every key in the payload. Unknown keys are kept, never dropped.
function toValues(data) {
  const values = {};
  flatten(data, '').forEach(function(pair) {
    const key = pair[0];
    if (IGNORED_KEYS.indexOf(key) !== -1) return;
    const field = FIELDS[key];
    values[field ? field[0] : key] = field ? field[1](pair[1]) : (Array.isArray(pair[1]) ? pair[1].join(', ') : String(pair[1]));
  });
  return values;
}

function flatten(obj, prefix) {
  let pairs = [];
  Object.keys(obj).forEach(function(k) {
    const key = prefix ? prefix + '.' + k : k;
    const v = obj[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) pairs = pairs.concat(flatten(v, key));
    else pairs.push([key, v]);
  });
  return pairs;
}

function findBySubmissionId(form, submissionId) {
  return form.getResponses().find(function(response) {
    return response.getItemResponses().some(function(item) {
      return item.getItem().getTitle() === 'Submission ID' && item.getResponse() === submissionId;
    });
  });
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

// Upgrade the existing Form without changing its IDs or previous responses.
function ensureFields(form, extraTitles) {
  const titles = Object.keys(FIELDS).map(function(k) { return FIELDS[k][0]; }).concat(extraTitles);
  const existing = form.getItems().map(function(item) { return item.getTitle(); });
  titles.forEach(function(title) {
    if (existing.indexOf(title) === -1) {
      form.addTextItem().setTitle(title);
      existing.push(title);
    }
  });
}

// Removes every response whose Name starts with "INTEGRATION TEST" from the Form and its Sheet.
// Safe to run from the editor at any time; real guest rows are never touched.
function deleteTestResponses() {
  const props = PropertiesService.getScriptProperties();
  const form = FormApp.openById(props.getProperty('FORM_ID'));
  let removed = 0;
  form.getResponses().forEach(function(response) {
    const isTest = response.getItemResponses().some(function(item) {
      return item.getItem().getTitle() === 'Name' && String(item.getResponse()).indexOf(TEST_NAME_PREFIX) === 0;
    });
    if (isTest) { form.deleteResponse(response.getId()); removed++; }
  });
  const sheet = SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getSheets().find(function(s) { return s.getFormUrl(); });
  const rows = sheet.getDataRange().getValues();
  const nameCol = rows[0].indexOf('Name');
  for (let r = rows.length - 1; r >= 1; r--) {
    if (String(rows[r][nameCol]).indexOf(TEST_NAME_PREFIX) === 0) sheet.deleteRow(r + 1);
  }
  console.log('Removed ' + removed + ' test responses');
  return removed;
}
