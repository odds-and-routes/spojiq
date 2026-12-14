(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SpojIQCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WALK_MODES = new Set(['WALK', 'FOOT', 'BIKE', 'CAR', 'BICYCLE', 'HGV', 'BIKE_SHARING', 'SCOOTER']);
  const MODE_INFO = {
    BUS: ['BUS', 'Autobus'],
    COACH: ['COACH', 'Dálkový autobus'],
    TRAM: ['TRAM', 'Tramvaj'],
    SUBWAY: ['METRO', 'Metro'],
    SUBURBAN: ['VLAK', 'Příměstský vlak'],
    RAIL: ['VLAK', 'Vlak'],
    REGIONAL_FAST_RAIL: ['VLAK', 'Rychlý regionální vlak'],
    FERRY: ['LOĎ', 'Loď'],
    TROLLEYBUS: ['TROLEJBUS', 'Trolejbus'],
    AERIAL_LIFT: ['LANOVKA', 'Lanovka'],
    WALK: ['PĚŠKY', 'Pěšky'],
    FOOT: ['PĚŠKY', 'Pěšky'],
    BIKE: ['KOLO', 'Kolo'],
    CAR: ['AUTO', 'Auto']
  };

  function asDate(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return new Date(value < 100000000000 ? value * 1000 : value);
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function minutesBetween(a, b) {
    const da = asDate(a), db = asDate(b);
    if (!da || !db) return null;
    return Math.round((db.getTime() - da.getTime()) / 60000);
  }

  function formatTime(value) {
    const d = asDate(value);
    if (!d) return '—';
    return new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(d);
  }

  function formatDateTime(value) {
    const d = asDate(value);
    if (!d) return '—';
    return new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  function seasonForMonth(month) {
    const value = Number(month);
    if (!Number.isInteger(value) || value < 0 || value > 11) return 'winter';
    if (value >= 2 && value <= 4) return 'spring';
    if (value >= 5 && value <= 7) return 'summer';
    if (value >= 8 && value <= 10) return 'autumn';
    return 'winter';
  }

  function departureCountdown(value, now = Date.now()) {
    const departure = asDate(value), current = asDate(now);
    if (!departure || !current) return null;
    const minutes = Math.ceil((departure.getTime() - current.getTime()) / 60000);
    if (!Number.isFinite(minutes) || minutes > 180 || minutes < -10) return null;
    const label = minutes > 1 ? `za ${minutes} min`
      : minutes === 1 ? 'za 1 min'
      : minutes === 0 ? 'právě teď'
      : `před ${Math.abs(minutes)} min`;
    return { minutes, label, timestamp: departure.getTime() };
  }

  function durationLabel(seconds) {
    const mins = Math.max(0, Math.round((Number(seconds) || 0) / 60));
    const h = Math.floor(mins / 60), m = mins % 60;
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  }

  function modeMeta(mode) {
    const key = String(mode || '').toUpperCase();
    return MODE_INFO[key] || ['DOPRAVA', key ? key.replaceAll('_', ' ').toLowerCase() : 'Veřejná doprava'];
  }

  function isTransitLeg(leg) {
    if (!leg) return false;
    const mode = String(leg.mode || '').toUpperCase();
    if (!mode) return Boolean(leg.routeShortName || leg.agencyName || leg.tripShortName);
    return !WALK_MODES.has(mode) && mode !== 'TRANSFER' && mode !== 'STREET';
  }

  function placeName(place) {
    if (!place) return 'Neznámá zastávka';
    return place.name || place.stopName || place.id || 'Neznámá zastávka';
  }

  function actualOrScheduled(place, type) {
    if (!place) return null;
    const actualKey = type === 'arrival' ? 'arrival' : 'departure';
    const scheduledKey = type === 'arrival' ? 'scheduledArrival' : 'scheduledDeparture';
    return place[actualKey] || place[scheduledKey] || null;
  }

  function delayMinutes(place, type) {
    if (!place) return null;
    const actual = place[type === 'arrival' ? 'arrival' : 'departure'];
    const scheduled = place[type === 'arrival' ? 'scheduledArrival' : 'scheduledDeparture'];
    if (!actual || !scheduled) return null;
    const mins = minutesBetween(scheduled, actual);
    return mins === null ? null : mins;
  }

  function delayText(place, type) {
    const mins = delayMinutes(place, type);
    if (mins === null) return '';
    if (mins > 0) return `+${mins} min`;
    if (mins < 0) return `${mins} min`;
    return 'včas';
  }

  function timestampReasonText(reason) {
    const map = {
      OBSERVED: 'skutečně zaznamenaný čas',
      PROPAGATED: 'převzaté zpoždění z předchozí zastávky',
      PREDICTED: 'předpovězený čas',
      NO_RT_DATA: 'bez živých dat',
      INCONSISTENT_RT: 'neúplná nebo rozporná živá data'
    };
    return map[reason] || '';
  }

  function getStopsForLeg(leg) {
    const list = [];
    if (leg && leg.from) list.push({ ...leg.from, _stopType: 'from' });
    if (Array.isArray(leg && leg.intermediateStops)) {
      for (const stop of leg.intermediateStops) list.push({ ...stop, _stopType: 'middle' });
    }
    if (leg && leg.to) list.push({ ...leg.to, _stopType: 'to' });
    return list;
  }

  function analyzeTransfers(legs, minTransferMinutes = 6) {
    const arr = Array.isArray(legs) ? legs : [];
    const transitIndexes = [];
    arr.forEach((leg, index) => { if (isTransitLeg(leg)) transitIndexes.push(index); });
    const transfers = [];
    for (let i = 1; i < transitIndexes.length; i++) {
      const previousIndex = transitIndexes[i - 1];
      const nextIndex = transitIndexes[i];
      const previous = arr[previousIndex];
      const next = arr[nextIndex];
      if (next.interlineWithPreviousLeg === true) {
        transfers.push({ interline: true, previous, next, previousIndex, nextIndex });
        continue;
      }
      const end = previous.endTime || (previous.to && (previous.to.arrival || previous.to.scheduledArrival));
      const start = next.startTime || (next.from && (next.from.departure || next.from.scheduledDeparture));
      const gap = minutesBetween(end, start);
      let walk = 0;
      let walkDistanceMeters = 0;
      let hasWalkDistance = false;
      for (let j = previousIndex + 1; j < nextIndex; j++) {
        const leg = arr[j];
        const mode = String(leg.mode || '').toUpperCase();
        if (mode === 'WALK' || mode === 'FOOT' || mode === 'TRANSFER') {
          walk += Math.max(0, Math.round((Number(leg.duration) || 0) / 60));
          const distance = Number(leg.distanceMeters ?? leg.distance);
          if (Number.isFinite(distance) && distance > 0) {
            walkDistanceMeters += distance;
            hasWalkDistance = true;
          }
        }
      }
      const buffer = gap === null ? null : Math.max(-999, gap - walk);
      let level = 'unknown';
      if (buffer !== null) {
        if (buffer < minTransferMinutes) level = 'tight';
        else if (buffer < minTransferMinutes + 5) level = 'medium';
        else level = 'comfortable';
      }
      transfers.push({
        interline: false,
        previous,
        next,
        previousIndex,
        nextIndex,
        gapMinutes: gap,
        walkMinutes: walk,
        walkDistanceMeters: hasWalkDistance ? walkDistanceMeters : null,
        bufferMinutes: buffer,
        minTransferMinutes,
        longWait: gap !== null && gap > 30,
        level,
        at: placeName(previous.to) === placeName(next.from) ? placeName(previous.to) : `${placeName(previous.to)} → ${placeName(next.from)}`
      });
    }
    return transfers;
  }

  function itineraryTimes(itinerary) {
    const legs = Array.isArray(itinerary && itinerary.legs) ? itinerary.legs : [];
    const first = legs[0] || {};
    const last = legs[legs.length - 1] || {};
    return {
      start: itinerary.startTime || first.startTime || (first.from && (first.from.departure || first.from.scheduledDeparture)),
      end: itinerary.endTime || last.endTime || (last.to && (last.to.arrival || last.to.scheduledArrival))
    };
  }

  function isCancelledRecord(value) {
    if (!value || typeof value !== 'object') return false;
    const status = String(value.status || value.tripStatus || value.alert?.effect || '').toUpperCase();
    return value.cancelled === true ||
      value.isCancelled === true ||
      value.tripCancelled === true ||
      ['CANCELLED', 'CANCELED', 'CANCELLED_TRIP', 'TRIP_CANCELLED', 'ZRUŠENO', 'ZRUSENO'].includes(status);
  }

  function transportCategory(modeOrLeg) {
    const mode = String(typeof modeOrLeg === 'string' ? modeOrLeg : modeOrLeg?.mode || '').toUpperCase();
    if (['RAIL', 'REGIONAL_RAIL', 'REGIONAL_FAST_RAIL', 'SUBURBAN', 'LONG_DISTANCE', 'HIGHSPEED_RAIL', 'FUNICULAR', 'AERIAL_LIFT', 'GONDOLA'].includes(mode)) return 'train';
    if (['BUS', 'COACH', 'TROLLEYBUS'].includes(mode)) return 'bus';
    return 'city';
  }

  function assessItinerary(itinerary, minTransferMinutes = 6) {
    const legs = Array.isArray(itinerary && itinerary.legs) ? itinerary.legs : [];
    const transfers = analyzeTransfers(legs, minTransferMinutes);
    const trueTransfers = transfers.filter(t => !t.interline);
    const tight = trueTransfers.filter(t => t.level === 'tight').length;
    const medium = trueTransfers.filter(t => t.level === 'medium').length;
    const cancelled = isCancelledRecord(itinerary) || legs.some(leg =>
      isCancelledRecord(leg) || isCancelledRecord(leg.trip) ||
      isCancelledRecord(leg.from) || isCancelledRecord(leg.to)
    );
    const rtPlaces = legs.flatMap(l => [l.from, l.to, ...(l.intermediateStops || [])].filter(Boolean));
    const realtime = legs.some(leg => leg.realTime === true) || rtPlaces.some(p => p.arrivalTimestampReason === 'OBSERVED' || p.departureTimestampReason === 'OBSERVED' || p.arrivalTimestampReason === 'PREDICTED' || p.departureTimestampReason === 'PREDICTED' || p.arrivalTimestampReason === 'PROPAGATED' || p.departureTimestampReason === 'PROPAGATED');
    const delayValues = rtPlaces.flatMap(p => [delayMinutes(p, 'arrival'), delayMinutes(p, 'departure')]).filter(v => v !== null);
    const maxDelay = delayValues.length ? Math.max(...delayValues) : null;
    return { transfers, trueTransfers, tight, medium, cancelled, realtime, maxDelay };
  }

  function sortItineraries(items, sortBy, minTransferMinutes) {
    const list = [...(items || [])];
    const metric = item => {
      const times = itineraryTimes(item);
      const assessment = assessItinerary(item, minTransferMinutes);
      const departure = asDate(times.start)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const arrival = asDate(times.end)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const transfers = Number.isFinite(item.transfers) ? item.transfers : assessment.trueTransfers.length;
      const risk = assessment.tight * 100 + assessment.medium * 20 + (assessment.cancelled ? 10000 : 0) + (assessment.maxDelay && assessment.maxDelay > 10 ? assessment.maxDelay : 0);
      const duration = Number(item.duration) || (arrival - departure) / 1000;
      return { departure, arrival, transfers, risk, duration };
    };
    list.sort((a, b) => {
      const A = metric(a), B = metric(b);
      if (sortBy === 'departure') return B.departure - A.departure || A.arrival - B.arrival;
      if (sortBy === 'transfers') return A.transfers - B.transfers || A.arrival - B.arrival;
      if (sortBy === 'reliable') return A.risk - B.risk || A.arrival - B.arrival;
      return A.arrival - B.arrival || A.duration - B.duration;
    });
    return list;
  }

  function normalizeSearchText(value) {
    return String(value || '').trim().toLocaleLowerCase('cs-CZ')
      .normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function editDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      let diagonal = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const previous = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
        diagonal = previous;
      }
    }
    return row[b.length];
  }

  function placeMatchScore(place, query) {
    const q = normalizeSearchText(query);
    if (!q) return 0;
    const name = normalizeSearchText(place?.name);
    const city = normalizeSearchText(place?.city);
    const combined = (name + ' ' + city + ' ' + normalizeSearchText(place?.district)).trim();
    if (name === q) return 0;
    if (city === q) return 1;
    if (name.startsWith(q)) return 2;
    if (city.startsWith(q)) return 3;
    if (name.includes(q)) return 4;
    if (city.includes(q) || combined.includes(q)) return 5;
    const tokens = q.split(' ').filter(Boolean);
    if (tokens.length > 1 && tokens.every(token => combined.includes(token))) return 6;
    const distance = Math.min(editDistance(q, name), editDistance(q, combined));
    const tolerance = q.length >= 5 ? 1 : 0;
    return distance <= tolerance ? 10 + distance : 100;
  }

  function distanceMeters(a, b) {
    const lat1 = Number(a?.lat), lon1 = Number(a?.lon);
    const lat2 = Number(b?.lat), lon2 = Number(b?.lon);
    if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return Infinity;
    const radians = value => value * Math.PI / 180;
    const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function placeParameter(place) {
    if (!place || typeof place !== 'object') return '';
    if (place.stopId) return String(place.stopId);
    const lat = Number(place.lat), lon = Number(place.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    const hasLevel = place.level !== null && place.level !== undefined && place.level !== '' && Number.isFinite(Number(place.level));
    return hasLevel ? `${lat},${lon},${Number(place.level)}` : `${lat},${lon}`;
  }

  function formatPlatform(place) {
    if (!place) return '';
    const platform = place.track || place.scheduledTrack || place.platform || place.platformCode;
    return platform ? `Nástupiště ${platform}` : '';
  }

  function placeLiveStatus(place) {
    if (!place) return 'Bez údajů';
    const reasons = [place.arrivalTimestampReason, place.departureTimestampReason].filter(Boolean);
    if (reasons.includes('OBSERVED')) return 'Zaznamenaný reálný čas';
    if (reasons.includes('PREDICTED')) return 'Odhadovaný reálný čas';
    if (reasons.includes('PROPAGATED')) return 'Převzaté zpoždění';
    if (reasons.includes('NO_RT_DATA')) return 'Bez živých dat';
    if (place.arrival || place.departure) return 'Čas z datového zdroje';
    return 'Pouze jízdní řád';
  }

  return {
    asDate, minutesBetween, formatTime, formatDateTime, departureCountdown, seasonForMonth, durationLabel, modeMeta,
    isTransitLeg, placeName, actualOrScheduled, delayMinutes, delayText,
    timestampReasonText, getStopsForLeg, analyzeTransfers, itineraryTimes,
    placeMatchScore, distanceMeters, normalizeSearchText,
    placeParameter, isCancelledRecord, transportCategory, assessItinerary, sortItineraries,
    formatPlatform, placeLiveStatus
  };
});
