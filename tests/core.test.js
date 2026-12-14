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
