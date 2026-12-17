const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');

function app() {
  const api = {
    A_STATUS: {}, esc: String, db: {auftraege: []}, CURRENT_PROFILE: {rolle: 'admin'},
    ahSyncUsesCloud: () => false, saveDb: () => true
  };
  const source = [
    'mechIstArbeitsauftrag', 'mechHatLaufendeSession', 'mechIstPausiert', 'calAuftragsStand',
    'calStatusBadge', 'calStatusSpalte', 'ahKundenauftrag', 'ahAbholbereit', 'ahKundeBenachrichtigt',
    'ahServiceVermerk', 'ahServiceAktionen'
  ].map(name => {
    const start = html.indexOf('function ' + name + '(');
    assert.ok(start > 0, name);
    return html.slice(start, html.indexOf('\n}', start) + 2);
  });
  vm.runInNewContext(source.join('\n'), api);
  return api;
}

const date = '2026-12-17';
const planned = {datum: date, mechanikerName: 'Test', geplantH: 2};

test('Auftrag und Schnelltermin zeigen je nach Datum und Zuteilung dieselbe Stufe', () => {
  const api = app();
  for (const status of ['offen', 'geplant']) {
    for (const [fields, expected] of [
      [{}, 'Offen'], [{datum: date}, 'Termin'], [{...planned, geplantH: 0}, 'Termin'],
      [{...planned, mechanikerName: ' '}, 'Termin'], [planned, 'Eingeplant'],
      [{...planned, zeiterfassung: [{start: date}]}, 'In Arbeit'],
      [{...planned, zeitPause: {start: date}}, 'In Arbeit']
    ]) {
      const job = Object.freeze({...fields, status});
      assert.equal(api.calStatusBadge(job)[1], expected);
      assert.ok(api.calStatusSpalte(job).includes('aria-current="step">' + expected + '</li>'));
    }
  }
});

test('Pro Karte genau eine aktive Stufe, interne Arbeiten ohne Offerte und Rechnung', () => {
  const api = app();
  const labels = {offerte: 'Offerte', in_arbeit: 'In Arbeit', fertig: 'Zur Abnahme',
    freigegeben: 'Freigegeben', fakturiert: 'Fakturiert', erledigt: 'Erledigt'};
  for (const [status, expected] of Object.entries(labels)) {
    const column = api.calStatusSpalte({...planned, status});
    assert.equal(column.match(/aria-current=/g).length, 1);
    assert.equal(column.match(/<li\b/g).length, 8);
    assert.ok(column.includes('aria-current="step">' + expected + '</li>'));
  }
  const intern = api.calStatusSpalte({auftragstyp: 'intern', status: 'erledigt'});
  assert.doesNotMatch(intern, /Offerte|Fakturiert|Freigegeben/);
  assert.match(intern, /aria-current="step">Erledigt/);
});

test('Planzeiten, Werkstattabschluss und ein geöffneter Entwurf belegen keine Übergabe', () => {
  const api = app();
  const job = {status: 'fertig', ankunft: '07:00', abholung: '11:00'};
  api.db.auftraege.push(job);
  assert.equal(api.ahServiceVermerk(job, 'abgeholtAm', date), false);
  assert.equal(api.ahServiceVermerk(job, 'kundeInformiert', {kanal: 'bereits'}), false);
  assert.equal(api.ahServiceAktionen(job), '');
  for (const kanal of ['whatsapp', 'anruf', 'email']) {
    assert.equal(api.ahKundeBenachrichtigt({kundeInformiert: {kanal}}), false);
    assert.equal(api.ahKundeBenachrichtigt({kundeInformiert: {kanal, bestaetigt: true}}), true);
  }
  assert.ok(api.ahKundeBenachrichtigt({kundeInformiert: {kanal: 'bereits'}}));
  job.status = 'freigegeben';
  assert.ok(api.ahAbholbereit(job));
  assert.equal(api.ahAbholbereit({...job, zeiterfassung: [{start: date}]}), false);
  assert.equal(api.ahAbholbereit({...job, auftragstyp: 'intern'}), false);
  job.status = 'fakturiert';
  assert.ok(api.ahAbholbereit(job));
  assert.ok(api.ahServiceVermerk(job, 'abgeholtAm', date));
  assert.equal(api.ahAbholbereit(job), false);
  assert.equal(job.status, 'fakturiert');
  assert.ok(api.ahServiceVermerk(job, 'abgeholtAm', null));
  assert.ok(api.ahAbholbereit(job));
});

test('Fehlgeschlagenes Speichern und unzulässige Aktionen verändern den Auftrag nicht', () => {
  const api = app();
  const job = {status: 'geplant', updatedAt: date};
  api.db.auftraege.push(job);
  api.CURRENT_PROFILE.rolle = 'mechaniker';
  assert.equal(api.ahServiceVermerk(job, 'eingetroffenAm', date), false);
  api.CURRENT_PROFILE.rolle = 'admin';
  assert.equal(api.ahServiceVermerk(job, 'status', 'freigegeben'), false);
  api.saveDb = () => false;
  assert.equal(api.ahServiceVermerk(job, 'eingetroffenAm', date), false);
  assert.deepEqual(job, {status: 'geplant', updatedAt: date});
  api.saveDb = () => true;
  assert.ok(api.ahServiceVermerk(job, 'eingetroffenAm', date));
  assert.ok(api.ahServiceAktionen(job).includes('aria-pressed="true"'));
});
