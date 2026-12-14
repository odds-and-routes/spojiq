const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../js/core.js');

test('zrušený úsek označí celé spojení jako nepoužitelné', () => {
  const result = Core.assessItinerary({ legs: [{ mode: 'RAIL', cancelled: true }] });
  assert.equal(result.cancelled, true);
});

test('zrušení ve stavu spoje je rozpoznáno i bez boolean příznaku', () => {
  const result = Core.assessItinerary({ legs: [{ mode: 'BUS', trip: { status: 'CANCELED' } }] });
  assert.equal(result.cancelled, true);
});

test('vlaky, autobusy a MHD se řadí do správných filtrů', () => {
  assert.equal(Core.transportCategory('RAIL'), 'train');
  assert.equal(Core.transportCategory('REGIONAL_FAST_RAIL'), 'train');
  assert.equal(Core.transportCategory('BUS'), 'bus');
  assert.equal(Core.transportCategory('TROLLEYBUS'), 'bus');
  assert.equal(Core.transportCategory('TRAM'), 'city');
});

test('přestup odděluje čekání, pěší přesun a volnou rezervu', () => {
  const transfers = Core.analyzeTransfers([
    { mode: 'RAIL', endTime: '2026-12-14T10:00:00Z', to: { name: 'Stanice A', arrival: '2026-12-14T10:00:00Z' } },
    { mode: 'WALK', duration: 240, distance: 280, from: { name: 'Stanice A' }, to: { name: 'Stanice B' } },
    { mode: 'BUS', startTime: '2026-12-14T11:00:00Z', from: { name: 'Stanice B', departure: '2026-12-14T11:00:00Z' } }
  ]);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].gapMinutes, 60);
  assert.equal(transfers[0].walkMinutes, 4);
  assert.equal(transfers[0].walkDistanceMeters, 280);
  assert.equal(transfers[0].bufferMinutes, 56);
  assert.equal(transfers[0].longWait, true);
});

test('konkrétní zastávka se předává plánovači přímo přes její ID', () => {
  assert.equal(Core.placeParameter({ stopId: 'gtfs:stop:123', lat: 50, lon: 14 }), 'gtfs:stop:123');
});

test('místo nebo GPS souřadnice se předá jako souřadnice', () => {
  assert.equal(Core.placeParameter({ lat: 50.1, lon: 14.4 }), '50.1,14.4');
});

test('mode labels are plain text rather than emoji pictograms', () => {
  assert.equal(Core.modeMeta('RAIL')[0], 'VLAK');
  assert.equal(Core.modeMeta('BUS')[0], 'BUS');
});

test('všechny zastávky úseku zůstanou v pořadí včetně mezilehlých', () => {
  const stops = Core.getStopsForLeg({
    from: { name: 'První' },
    intermediateStops: [{ name: 'Druhá' }, { name: 'Třetí' }],
    to: { name: 'Čtvrtá' }
  });
  assert.deepEqual(stops.map(stop => stop.name), ['První', 'Druhá', 'Třetí', 'Čtvrtá']);
});

test('přesný název Letohradu má přednost před podobně začínajícími Letovicemi', () => {
  const letohrad = Core.placeMatchScore({ name: 'Letohrad', city: 'Pardubický kraj' }, 'Letohrad');
  const letovice = Core.placeMatchScore({ name: 'Letovice', city: 'Jihomoravský kraj' }, 'Letohrad');
  assert.ok(letohrad < letovice);
  assert.ok(letovice >= 100);
});

test('přesná shoda se najde i v názvu konkrétní zastávky', () => {
  assert.ok(Core.placeMatchScore({ name: 'Letohrad, autobusové stanoviště' }, 'Letohrad') < 10);
});

test('vyhledávání ignoruje diakritiku', () => {
  assert.equal(Core.placeMatchScore({ name: 'České Budějovice' }, 'Ceske Budejovice'), 0);
});

test('vzdálenost mezi GPS souřadnicemi se počítá v metrech', () => {
  const distance = Core.distanceMeters({ lat: 50, lon: 14 }, { lat: 50, lon: 14.01 });
  assert.ok(distance > 700 && distance < 730);
});


test('odpočet do prvního odjezdu vrací čitelný počet minut', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  const result = Core.departureCountdown('2026-12-14T10:07:00Z', now);
  assert.deepEqual(result, {
    minutes: 7,
    label: 'za 7 min',
    timestamp: Date.parse('2026-12-14T10:07:00Z')
  });
});

test('odpočet správně označí okamžitý a právě minulý odjezd', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(Core.departureCountdown(now, now).label, 'právě teď');
  assert.equal(Core.departureCountdown(now - 180000, now).label, 'před 3 min');
});

test('odpočet se nezobrazuje pro vzdálené nebo dávno minulé spoje', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(Core.departureCountdown(now + 4 * 60 * 60 * 1000, now), null);
  assert.equal(Core.departureCountdown(now - 11 * 60 * 1000, now), null);
});


test('sezónní motiv odpovídá kalendářním měsícům v Česku', () => {
  assert.equal(Core.seasonForMonth(0), 'winter');
  assert.equal(Core.seasonForMonth(1), 'winter');
  assert.equal(Core.seasonForMonth(2), 'spring');
  assert.equal(Core.seasonForMonth(4), 'spring');
  assert.equal(Core.seasonForMonth(5), 'summer');
  assert.equal(Core.seasonForMonth(7), 'summer');
  assert.equal(Core.seasonForMonth(8), 'autumn');
  assert.equal(Core.seasonForMonth(10), 'autumn');
  assert.equal(Core.seasonForMonth(11), 'winter');
});
