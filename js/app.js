(() => {
  'use strict';

  const Core = window.SpojIQCore;
  const $ = (id) => document.getElementById(id);
  const state = {
    places: { from: null, to: null },
    suggestions: { from: [], to: [] },
    activeSuggestion: { from: -1, to: -1 },
    debounce: { from: null, to: null },
    controllers: { from: null, to: null },
    planController: null,
    results: [],
    lastParams: null,
    expanded: new Set(),
    scheduleStatus: null
  };

  const PHOTON_URL = 'https://photon.komoot.io/api/';
  const PLAN_URL = 'https://api.transitous.org/api/v6/plan';
  const GEOCODE_CACHE_KEY = 'spojiq-photon-cache-v2';
  const DELAY_HISTORY_KEY = 'spojiq-delay-history-v1';
  const MAX_HISTORY = 1500;

  const FALLBACK_PLACES = [
    ['Praha', 50.0755, 14.4378], ['Brno', 49.1951, 16.6068], ['Ostrava', 49.8209, 18.2625],
    ['Plzeň', 49.7384, 13.3736], ['Pardubice', 50.0343, 15.7812], ['Hradec Králové', 50.2104, 15.8252],
    ['Olomouc', 49.5938, 17.2509], ['Liberec', 50.7663, 15.0543], ['České Budějovice', 48.9747, 14.4743],
    ['Zlín', 49.2244, 17.6628], ['Jihlava', 49.3961, 15.5912], ['Ústí nad Labem', 50.6607, 14.0323],
    ['Mladá Boleslav', 50.4114, 14.9032], ['Kladno', 50.1473, 14.1029], ['Tábor', 49.4144, 14.6578],
    ['Česká Třebová', 49.9019, 16.4479], ['Ústí nad Orlicí', 49.9739, 16.3936], ['Lanškroun', 49.9122, 16.6119],
    ['Letohrad', 50.0351, 16.4988], ['Žamberk', 50.0872, 16.4676], ['Králíky', 50.0839, 16.7605],
    ['Choceň', 50.0015, 16.2231], ['Vysoké Mýto', 49.9532, 16.1617], ['Horky nad Jizerou', 50.3572, 14.7951]
  ].map(([name, lat, lon]) => ({ name, lat, lon, city: name, state: 'Česká republika', country: 'Česko', source: 'local' }));

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function localDateTimeValue(date) {
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  }

  function defaultDateTime() {
    const now = new Date();
    now.setMinutes(Math.ceil((now.getMinutes() + 2) / 5) * 5, 0, 0);
    return localDateTimeValue(now);
  }

  function showToast(message, type = '') {
    const toast = $('toast');
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { toast.className = 'toast'; }, 3300);
  }

  function setApiStatus(text, online = true) {
    $('apiStatus').textContent = text;
    $('apiDot').classList.toggle('offline', !online);
  }

  function buildPlaceFromPhoton(feature) {
    const props = feature?.properties || {};
    const coords = feature?.geometry?.coordinates || [];
    const lon = Number(coords[0]), lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const name = props.name || props.city || props.town || props.village || props.hamlet || props.locality;
    if (!name) return null;
    const country = props.country || '';
    return {
      name,
      lat,
      lon,
      city: props.city || props.town || props.village || props.hamlet || props.locality || '',
      district: props.district || props.county || '',
      state: props.state || '',
      country,
      osmKey: props.osm_key || '',
      osmValue: props.osm_value || '',
      osmId: props.osm_id || '',
      featureType: props.type || '',
      source: 'photon'
    };
  }

  function placePriority(place, query) {
    const q = cacheKey(query);
    const exactName = cacheKey(place.name) === q;
    const exactCity = cacheKey(place.city || '') === q;
    const settlementValues = new Set(['city', 'town', 'village', 'municipality', 'hamlet', 'locality', 'borough', 'suburb', 'quarter']);
    const isSettlement = place.osmKey === 'place' && settlementValues.has(String(place.osmValue || '').toLowerCase());
    const isCityName = Boolean(place.city && cacheKey(place.city) === cacheKey(place.name));
    // Exact locality names first, then OSM place features; POIs and addresses remain available below.
    return (exactName ? 0 : exactCity ? 2 : 8) + (isSettlement ? 0 : isCityName ? 2 : 5);
  }

  function isLikelyCzech(place) {
    const country = String(place.country || '').toLocaleLowerCase('cs-CZ');
    const czechCountry = !country || country.includes('čes') || country.includes('czech') || country.includes('tschech');
    const inBounds = place.lat >= 48.3 && place.lat <= 51.2 && place.lon >= 11.8 && place.lon <= 19.1;
    return czechCountry && inBounds;
  }

  function getGeocodeCache() {
    try { return JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY) || '{}'); } catch { return {}; }
  }

  function setGeocodeCache(cache) {
    try { localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache)); } catch { /* private browsing / quota */ }
  }

  function cacheKey(query) {
    return query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('cs-CZ');
  }

  function featureDescription(place) {
    return [place.city && place.city !== place.name ? place.city : '', place.district, place.state, place.country || 'Česko']
      .filter(Boolean).filter((value, index, arr) => arr.indexOf(value) === index).join(' · ');
  }

  function fallbackMatches(query) {
    const q = cacheKey(query);
    return FALLBACK_PLACES.filter(p => cacheKey(p.name).includes(q) || cacheKey(p.city).includes(q)).slice(0, 7);
  }

  function placeLabel(place) {
    return `${place.name}${place.city && place.city !== place.name ? `, ${place.city}` : ''}`;
  }

  function positionSuggestions(which) {
    const input = $(`${which}Input`);
    const panel = $(`${which}Suggestions`);
    if (panel.hidden) return;
    const r = input.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportHeight = viewport?.height || window.innerHeight;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportBottom = viewportTop + viewportHeight;
    const maxW = Math.min(480, window.innerWidth - 24);
    const width = Math.min(Math.max(r.width, 290), maxW);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    let top = r.bottom + 7;
    const availableBelow = viewportBottom - top - 12;
    const estimatedHeight = Math.min(300, panel.scrollHeight || 230);
    if (availableBelow < Math.min(150, estimatedHeight) && r.top - viewportTop > estimatedHeight + 20) {
      top = Math.max(viewportTop + 8, r.top - estimatedHeight - 7);
    }
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${width}px`;
    panel.style.maxHeight = `${Math.max(125, Math.min(300, viewportBottom - top - 12))}px`;
  }

  function setSuggestions(which, list, status = '') {
    state.suggestions[which] = list;
    state.activeSuggestion[which] = -1;
    const panel = $(`${which}Suggestions`);
    const input = $(`${which}Input`);
    if (!list.length) {
      panel.innerHTML = status ? `<div class="suggestion-state">${esc(status)}</div>` : '';
      panel.hidden = !status;
      input.setAttribute('aria-expanded', String(Boolean(status)));
      if (!panel.hidden) positionSuggestions(which);
      return;
    }
    panel.innerHTML = list.map((place, index) => `
      <button type="button" class="suggestion" role="option" id="${which}-option-${index}" data-suggestion-index="${index}" aria-selected="false">
        <span class="suggestion-marker">⌖</span>
        <span class="suggestion-main"><span class="suggestion-name">${esc(placeLabel(place))}</span><span class="suggestion-detail">${esc(featureDescription(place) || 'Česká republika')}</span></span>
      </button>`).join('');
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    positionSuggestions(which);
  }

  function hideSuggestions(which) {
    const panel = $(`${which}Suggestions`);
    panel.hidden = true;
    panel.innerHTML = '';
    $(`${which}Input`).setAttribute('aria-expanded', 'false');
    state.activeSuggestion[which] = -1;
  }

  function choosePlace(which, place) {
    state.places[which] = place;
    $(`${which}Input`).value = placeLabel(place);
    $(`${which}Selected`).textContent = `${Number(place.lat).toFixed(4)}, ${Number(place.lon).toFixed(4)} · ${featureDescription(place) || 'Vybrané místo'}`;
    hideSuggestions(which);
    $(`${which}Input`).classList.remove('invalid');
  }

  function buildPlaceFromOpenMeteo(item) {
    if (String(item?.country_code || '').toUpperCase() !== 'CZ') return null;
    const lat = Number(item.latitude), lon = Number(item.longitude);
    const name = String(item.name || '').trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
      name,
      lat,
      lon,
      city: name,
      district: item.admin2 || item.admin3 || '',
      state: item.admin1 || '',
      country: item.country || 'Česko',
      osmKey: 'place',
      osmValue: 'village',
      featureType: item.feature_code || '',
      source: 'open-meteo'
    };
  }

  function dedupeAndRankPlaces(places, query) {
    const deduped = [];
    const seen = new Set();
    for (const place of places) {
      if (!place) continue;
      const signature = `${cacheKey(place.name)}|${Number(place.lat).toFixed(3)}|${Number(place.lon).toFixed(3)}`;
      if (!seen.has(signature)) {
        seen.add(signature);
        deduped.push(place);
      }
    }
    deduped.sort((a, b) => placePriority(a, query) - placePriority(b, query));
    return deduped.slice(0, 8);
  }

  async function fetchJsonWithTimeout(url, parentSignal, timeoutMs = 4500) {
    const requestController = new AbortController();
    const abortFromParent = () => requestController.abort();
    if (parentSignal?.aborted) requestController.abort();
    else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      requestController.abort();
    }, timeoutMs);
    try {
      const response = await fetch(url, {
        signal: requestController.signal,
        headers: { Accept: 'application/geo+json, application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`Vyhledávání míst vrátilo HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (timedOut && !parentSignal?.aborted) {
        const timeoutError = new Error('Vyhledávání míst trvalo příliš dlouho.');
        timeoutError.code = 'GEOCODE_TIMEOUT';
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  }

  async function geocode(which, rawQuery) {
    const query = rawQuery.trim();
    const input = $(`${which}Input`);
    if (query.length < 2) { hideSuggestions(which); return; }

    if (state.controllers[which]) state.controllers[which].abort();
    const controller = new AbortController();
    state.controllers[which] = controller;
    const isCurrentRequest = () =>
      state.controllers[which] === controller &&
      cacheKey(input.value) === cacheKey(query);

    const cached = getGeocodeCache();
    const key = cacheKey(query);
    const cacheEntry = cached[key];
    const now = Date.now();
    const hasFreshCache = Boolean(
      cacheEntry &&
      now - cacheEntry.savedAt < 14 * 86400000 &&
      Array.isArray(cacheEntry.items) &&
      cacheEntry.items.length
    );

    if (hasFreshCache) {
      setSuggestions(which, cacheEntry.items.map(p => ({ ...p, source: 'cache' })).slice(0, 8));
    } else {
      setSuggestions(which, [], 'Hledám město nebo obec…');
    }

    const photonUrl = new URL(PHOTON_URL);
    photonUrl.searchParams.set('q', query);
    photonUrl.searchParams.set('limit', '10');
    photonUrl.searchParams.set('lang', 'cs');
    photonUrl.searchParams.set('lat', '49.8');
    photonUrl.searchParams.set('lon', '15.5');
    photonUrl.searchParams.set('zoom', '6');

    const meteoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    meteoUrl.searchParams.set('name', query);
    meteoUrl.searchParams.set('count', '15');
    meteoUrl.searchParams.set('language', 'cs');
    meteoUrl.searchParams.set('format', 'json');

    // On Cloudflare Pages, prefer the same-origin proxy. It avoids browser-side
    // cross-origin failures and lets Cloudflare cache popular place searches.
    const providers = [];
    if (location.protocol === 'https:' && location.hostname.endsWith('.pages.dev')) {
      const proxyUrl = new URL('/api/geocode', location.origin);
      proxyUrl.searchParams.set('q', query);
      proxyUrl.searchParams.set('limit', '10');
      proxyUrl.searchParams.set('lang', 'cs');
      providers.push({
        name: 'Cloudflare',
        url: proxyUrl,
        map: data => (data.features || []).map(buildPlaceFromPhoton).filter(Boolean).filter(isLikelyCzech)
      });
    }
    providers.push({
      name: 'Photon',
      url: photonUrl,
      map: data => (data.features || []).map(buildPlaceFromPhoton).filter(Boolean).filter(isLikelyCzech)
    });
    providers.push({
      name: 'Open-Meteo',
      url: meteoUrl,
      map: data => (data.results || []).map(buildPlaceFromOpenMeteo).filter(Boolean)
    });

    let providerResponded = false;
    let lastError = null;
    for (const provider of providers) {
      if (!isCurrentRequest() || controller.signal.aborted) return;
      try {
        const data = await fetchJsonWithTimeout(provider.url.toString(), controller.signal, 4500);
        if (!isCurrentRequest() || controller.signal.aborted) return;
        providerResponded = true;
        const places = dedupeAndRankPlaces(provider.map(data), query);
        if (!places.length) continue;

        cached[key] = { savedAt: Date.now(), items: places };
        setGeocodeCache(cached);
        setSuggestions(which, places);
        setApiStatus('Našeptávač online', true);
        return;
      } catch (error) {
        if (controller.signal.aborted || error.name === 'AbortError') return;
        lastError = error;
      }
    }

    if (!isCurrentRequest() || controller.signal.aborted) return;

    const localFallback = fallbackMatches(query);
    if (localFallback.length) {
      setSuggestions(which, localFallback);
      setApiStatus('Offline · místní návrhy', false);
      return;
    }

    if (hasFreshCache) {
      setSuggestions(which, cacheEntry.items.map(p => ({ ...p, source: 'cache' })).slice(0, 8));
      setApiStatus('Používám uložená místa', false);
      return;
    }

    if (providerResponded) {
      setSuggestions(which, [], 'Takové místo jsem v Česku nenašel. Zkus celý název obce.');
      setApiStatus('Našeptávač online', true);
    } else {
      const detail = lastError?.code === 'GEOCODE_TIMEOUT'
        ? 'Vyhledávání míst neodpovědělo včas.'
        : 'Nepodařilo se připojit ke zdrojům míst.';
      setSuggestions(which, [], `${detail} Zkus to znovu za chvíli.`);
      setApiStatus('Našeptávač offline', false);
    }
  }

  function updateActiveSuggestion(which, index) {
    const panel = $(`${which}Suggestions`);
    const buttons = [...panel.querySelectorAll('.suggestion')];
    if (!buttons.length) return;
    const clamped = Math.max(0, Math.min(index, buttons.length - 1));
    state.activeSuggestion[which] = clamped;
    buttons.forEach((button, i) => {
      button.classList.toggle('active', i === clamped);
      button.setAttribute('aria-selected', String(i === clamped));
    });
    $(`${which}Input`).setAttribute('aria-activedescendant', `${which}-option-${clamped}`);
    buttons[clamped].scrollIntoView({ block: 'nearest' });
  }

  function wireAutocomplete(which) {
    const input = $(`${which}Input`);
    const panel = $(`${which}Suggestions`);
    input.addEventListener('input', () => {
      state.places[which] = null;
      $(`${which}Selected`).textContent = '';
      input.closest('.place-input-wrap').classList.toggle('has-value', input.value.length > 0);
      clearTimeout(state.debounce[which]);
      // Cancel the previous query immediately. Otherwise a late error from an
      // older keystroke can mark the whole autocomplete as offline.
      if (state.controllers[which]) state.controllers[which].abort();
      state.controllers[which] = null;
      const raw = input.value;
      if (raw.trim().length < 2) {
        hideSuggestions(which);
        return;
      }
      state.debounce[which] = setTimeout(() => geocode(which, raw), 260);
    });
    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2 && !state.places[which]) geocode(which, input.value);
    });
    input.addEventListener('keydown', event => {
      const visible = !panel.hidden;
      const list = state.suggestions[which];
      if (event.key === 'ArrowDown' && visible && list.length) { event.preventDefault(); updateActiveSuggestion(which, state.activeSuggestion[which] + 1); }
      else if (event.key === 'ArrowUp' && visible && list.length) { event.preventDefault(); updateActiveSuggestion(which, state.activeSuggestion[which] <= 0 ? 0 : state.activeSuggestion[which] - 1); }
      else if (event.key === 'Enter' && visible && list.length && state.activeSuggestion[which] >= 0) {
        event.preventDefault(); choosePlace(which, list[state.activeSuggestion[which]]);
      } else if (event.key === 'Escape') hideSuggestions(which);
    });
    panel.addEventListener('click', event => {
      const button = event.target.closest('[data-suggestion-index]');
      if (!button) return;
      const item = state.suggestions[which][Number(button.dataset.suggestionIndex)];
      if (item) choosePlace(which, item);
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (!panel.contains(document.activeElement)) hideSuggestions(which);
    }, 350));
    document.querySelector(`[data-clear="${which}"]`).addEventListener('click', () => {
      input.value = '';
      state.places[which] = null;
      $(`${which}Selected`).textContent = '';
      input.closest('.place-input-wrap').classList.remove('has-value');
      input.focus();
      hideSuggestions(which);
    });
    const reposition = () => positionSuggestions(which);
    window.addEventListener('resize', reposition, { passive: true });
    window.addEventListener('scroll', reposition, { passive: true, capture: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', reposition, { passive: true });
      window.visualViewport.addEventListener('scroll', reposition, { passive: true });
    }
  }

  function swapPlaces() {
    const from = state.places.from, to = state.places.to;
    if (to) choosePlace('from', to); else { $('fromInput').value = ''; state.places.from = null; $('fromSelected').textContent = ''; }
    if (from) choosePlace('to', from); else { $('toInput').value = ''; state.places.to = null; $('toSelected').textContent = ''; }
    $('fromInput').closest('.place-input-wrap').classList.toggle('has-value', Boolean(to));
    $('toInput').closest('.place-input-wrap').classList.toggle('has-value', Boolean(from));
  }

  function buildPlanUrl(from, to, opts = {}) {
    const params = new URLSearchParams();
    params.set('fromPlace', `${from.lat},${from.lon}`);
    params.set('toPlace', `${to.lat},${to.lon}`);
    params.set('time', opts.time);
    params.set('arriveBy', String(opts.arriveBy));
    params.set('timetableView', 'true');
    params.set('searchWindow', String(opts.searchWindow));
    params.set('maxTransfers', String(opts.maxTransfers));
    params.set('minTransferTime', String(opts.minTransferTime));
    params.set('additionalTransferTime', '1');
    params.set('transferTimeFactor', '1.15');
    params.set('radius', String(opts.radius));
    params.set('numItineraries', '8');
    params.set('maxItineraries', '16');
    params.set('joinInterlinedLegs', 'false');
    params.set('detailedLegs', 'true');
    params.set('detailedTransfers', 'true');
    params.set('useRoutedTransfers', 'true');
    params.set('realtimeMode', 'REALTIME');
    params.set('language', 'cs');
    params.set('withScheduledSkippedStops', 'true');
    params.set('pedestrianProfile', 'FOOT');
    const maxAccessWalkSeconds = opts.limitWalk ? 300 : Math.min(3600, Math.ceil(opts.radius / 1.5) + 120);
    params.set('maxPreTransitTime', String(maxAccessWalkSeconds));
    params.set('maxPostTransitTime', String(maxAccessWalkSeconds));
    return `${PLAN_URL}?${params.toString()}`;
  }

  async function requestPlan(from, to, opts, signal) {
    const url = buildPlanUrl(from, to, opts);
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch { throw new Error(`Plánovač vrátil nečitelnou odpověď (HTTP ${response.status}).`); }
    if (!response.ok) {
      const message = json?.error?.message || json?.message || json?.error || `HTTP ${response.status}`;
      throw new Error(`Plánování selhalo: ${message}`);
    }
    if (!Array.isArray(json.itineraries)) throw new Error('Odpověď plánovače neobsahuje seznam spojení.');
    return json;
  }

  function makeRequestOptions() {
    const input = $('dateTime').value;
    const localDate = new Date(input);
    if (!input || Number.isNaN(localDate.getTime())) throw new Error('Vyber platné datum a čas.');
    if (localDate.getTime() < Date.now() - 60000) throw new Error('Zadaný čas už uplynul. Vyber prosím budoucí čas.');
    return {
      time: localDate.toISOString(),
      arriveBy: $('timeMode').value === 'arrive',
      searchWindow: Number($('searchWindow').value),
      maxTransfers: Number($('maxTransfers').value),
      minTransferTime: Number($('minTransfer').value),
      radius: Number($('walkRadius').value),
      limitWalk: $('noWalk').checked
    };
  }

  async function handleSearch(event) {
    event.preventDefault();
    if (!state.places.from || !state.places.to) {
      const missing = !state.places.from ? 'from' : 'to';
      $(`${missing}Input`).classList.add('invalid');
      showToast(`Vyber ${missing === 'from' ? 'výchozí' : 'cílové'} město nebo obec z našeptávače.`, 'error');
      $(`${missing}Input`).focus();
      return;
    }
    if (Math.abs(state.places.from.lat - state.places.to.lat) < 0.00001 && Math.abs(state.places.from.lon - state.places.to.lon) < 0.00001) {
      showToast('Začátek a cíl cesty jsou stejné.', 'error'); return;
    }
    let opts;
    try { opts = makeRequestOptions(); } catch (error) { showToast(error.message, 'error'); return; }
    if (state.planController) state.planController.abort();
    const controller = new AbortController();
    state.planController = controller;
    const timeout = setTimeout(() => controller.abort(new Error('timeout')), 50000);
    $('searchButton').disabled = true;
    $('searchButton').querySelector('span:last-child').textContent = 'Vyhledávám…';
    $('resultsTitle').textContent = 'Hledám nejlepší možnosti…';
    $('resultsSubtitle').textContent = `${state.places.from.name} → ${state.places.to.name}`;
    $('resultMeta').textContent = 'Dotaz na plánovač Transitous';
    $('resultsNotice').hidden = true;
    $('resultsList').innerHTML = `<div class="empty-state"><div class="empty-illustration">◌</div><h3>Prohledávám spojení</h3><p>Ověřuji odjezdy, návaznosti a dostupná živá data. Může to chvíli trvat.</p></div>`;
    setApiStatus('Vyhledávám', true);
    try {
      let data = await requestPlan(state.places.from, state.places.to, opts, controller.signal);
      let usedFallback = false;
      if (!data.itineraries.length) {
        // Controlled second pass: widen radius and time window once, without an unbounded retry loop.
        const fallbackOpts = {
          ...opts,
          radius: Math.min(3500, Math.max(opts.radius * 2, 2500)),
          searchWindow: Math.min(14400, opts.searchWindow * 2),
          maxTransfers: opts.maxTransfers,
          minTransferTime: opts.minTransferTime
        };
        data = await requestPlan(state.places.from, state.places.to, fallbackOpts, controller.signal);
        usedFallback = true;
      }
      state.lastParams = opts;
      state.results = Core.sortItineraries(data.itineraries || [], $('avoidRisk').checked ? 'reliable' : $('sortBy').value, opts.minTransferTime);
      state.expanded.clear();
      renderResults(state.results, usedFallback, data);
      setApiStatus('Plánovač online', true);
    } catch (error) {
      if (error.name === 'AbortError') {
        if (controller.signal.reason?.message === 'timeout') renderError('Plánovač neodpověděl do 50 sekund. Zkus menší okruh, kratší časové okno nebo hledání později.');
        else return;
      } else {
        renderError(error.message || 'Nepodařilo se spojit s plánovačem.');
      }
      setApiStatus('Plánovač nedostupný', false);
    } finally {
      clearTimeout(timeout);
      $('searchButton').disabled = false;
      $('searchButton').querySelector('span:last-child').textContent = 'Vyhledat spojení';
    }
  }

  function renderError(message) {
    $('resultsTitle').textContent = 'Vyhledávání se nepodařilo';
    $('resultsSubtitle').textContent = `${state.places.from?.name || ''} → ${state.places.to?.name || ''}`;
    $('resultMeta').textContent = '';
    $('resultsNotice').className = 'notice error';
    $('resultsNotice').textContent = `${message} Zkus to znovu za chvíli. SpojIQ používá veřejný komunitní plánovač, který nemusí být dostupný nepřetržitě.`;
    $('resultsNotice').hidden = false;
    $('resultsList').innerHTML = `<div class="empty-state"><div class="empty-illustration">!</div><h3>Spojení se nepodařilo načíst</h3><p>Jízdní řády nejsou z této chyby vyvozeny ani nahrazeny vymyšlenými daty.</p></div>`;
  }

  function formatItineraryDuration(itinerary) {
    if (Number.isFinite(Number(itinerary.duration))) return Core.durationLabel(Number(itinerary.duration));
    const t = Core.itineraryTimes(itinerary);
    const mins = Core.minutesBetween(t.start, t.end);
    return mins === null ? '—' : Core.durationLabel(mins * 60);
  }

  function firstTransitLeg(legs) { return (legs || []).find(Core.isTransitLeg); }
  function lastTransitLeg(legs) { return [...(legs || [])].reverse().find(Core.isTransitLeg); }

  function itineraryTimes(itinerary) {
    const t = Core.itineraryTimes(itinerary);
    return { start: t.start, end: t.end };
  }

  function getDelaySummary(itinerary) {
    const assessment = Core.assessItinerary(itinerary, state.lastParams?.minTransferTime || 6);
    if (assessment.cancelled) return '<span class="tag risk-bad">Zrušený úsek</span>';
    if (assessment.realtime) {
      if (assessment.maxDelay !== null && assessment.maxDelay > 0) return `<span class="tag delay">Zpoždění až +${assessment.maxDelay} min</span>`;
      return '<span class="tag live">Živá data</span>';
    }
    return '<span class="tag">Bez živých dat</span>';
  }

  function transferTag(assessment) {
    if (!assessment.trueTransfers.length) return '<span class="tag risk-good">Bez přestupu</span>';
    if (assessment.tight) return `<span class="tag risk-bad">${assessment.tight} napjatý přestup</span>`;
    if (assessment.medium) return `<span class="tag risk-warn">${assessment.medium} kratší rezerva</span>`;
    return '<span class="tag risk-good">Rezervy vycházejí</span>';
  }

  function stopTimeFor(stop, leg, isFirst) {
    const value = isFirst ? (stop.departure || stop.scheduledDeparture || leg.startTime) : (stop.arrival || stop.scheduledArrival || leg.endTime);
    const planned = isFirst ? stop.scheduledDeparture : stop.scheduledArrival;
    const reason = isFirst ? stop.departureTimestampReason : stop.arrivalTimestampReason;
    const delay = Core.delayMinutes(stop, isFirst ? 'departure' : 'arrival');
    let suffix = '';
    if (delay !== null && delay > 0) suffix = ` <small>+${delay} min</small>`;
    else if (reason === 'OBSERVED') suffix = ' <small>skutečnost</small>';
    return `${Core.formatTime(value)}${suffix}`;
  }

  function renderLegSummary(leg) {
    const [icon, modeName] = Core.modeMeta(leg.mode);
    if (!Core.isTransitLeg(leg)) {
      if (['WALK', 'FOOT', 'TRANSFER'].includes(String(leg.mode || '').toUpperCase())) {
        return `<div class="leg-summary"><span class="leg-icon">🚶</span><span class="leg-route">Pěší přesun · ${esc(Core.durationLabel(leg.duration))}</span><span class="leg-agency">${esc(Core.placeName(leg.from))} → ${esc(Core.placeName(leg.to))}</span></div>`;
      }
      return '';
    }
    const route = leg.routeShortName || leg.displayName || leg.tripShortName || modeName;
    const agency = leg.agencyName || 'Dopravce neuveden';
    const headsign = leg.headsign || leg.to?.name || '';
    return `<div class="leg-summary"><span class="leg-icon">${icon}</span><span class="leg-route">${esc(route)} · ${esc(modeName)}</span><span class="leg-agency">${esc(agency)}</span><span class="leg-direction">${esc(headsign)}</span></div>`;
  }

  function renderMainStops(legs) {
    const transit = (legs || []).filter(Core.isTransitLeg);
    const stops = [];
    for (const leg of transit) {
      stops.push({ name: Core.placeName(leg.from), time: stopTimeFor(leg.from, leg, true), sub: leg.routeShortName || leg.agencyName || '' });
      stops.push({ name: Core.placeName(leg.to), time: stopTimeFor(leg.to, leg, false), sub: leg.intermediateStops?.length ? `${leg.intermediateStops.length} mezilehlých zastávek` : '' });
    }
    const deduped = stops.filter((stop, index) => index === 0 || stop.name !== stops[index - 1].name || stop.time !== stops[index - 1].time);
    const visible = deduped.length > 4 ? [deduped[0], { name: `… ${deduped.length - 2} dalších bodů cesty`, time: '', sub: '' }, deduped[deduped.length - 1]] : deduped;
    return visible.map((stop, index) => `<div class="stop-marker-col ${index === visible.length - 1 ? 'last' : ''}"><span class="stop-marker"></span></div><div class="stop-row"><div class="stop-text"><div class="stop-name">${esc(stop.name)}</div><div class="stop-sub">${esc(stop.sub)}</div></div><div class="stop-time">${stop.time}</div></div>`).join('');
  }

  function renderTransferNotes(assessment) {
    if (!assessment.transfers.length) return '';
    return assessment.transfers.map(transfer => {
      if (transfer.interline) return `<div class="interline-note">↪ Pokračuješ stejným vozidlem – zůstaň uvnitř, nejde o přestup.</div>`;
      const mins = transfer.bufferMinutes;
      if (mins === null) return `<div class="transfer-note">Přestup: ${esc(transfer.at)} · časovou rezervu nelze z údajů přesně určit.</div>`;
      const stateLabel = transfer.level === 'tight' ? 'napjatá rezerva' : transfer.level === 'medium' ? 'kratší rezerva' : 'pohodlná rezerva';
      return `<div class="transfer-note">⇄ Přestup ${esc(transfer.at)} · přibližně ${mins} min čisté rezervy${transfer.walkMinutes ? ` (pěší přesun ${transfer.walkMinutes} min)` : ''} · ${stateLabel}.</div>`;
    }).join('');
  }

  function renderDetailStop(stop, index, total) {
    const arrival = stop.arrival || stop.scheduledArrival;
    const departure = stop.departure || stop.scheduledDeparture;
    const times = [];
    if (arrival) times.push(`příj. ${Core.formatTime(arrival)}`);
    if (departure) times.push(`odj. ${Core.formatTime(departure)}`);
    const platform = Core.formatPlatform(stop);
    const delay = Core.delayMinutes(stop, arrival ? 'arrival' : 'departure');
    const reason = stop.arrivalTimestampReason || stop.departureTimestampReason;
    const live = Core.timestampReasonText(reason);
    const sub = [platform, live, delay !== null && delay > 0 ? `zpoždění +${delay} min` : ''].filter(Boolean).join(' · ');
    return `<div class="detail-stop"><div class="detail-stop-time">${esc(times.join(' / ') || '—')}</div><div class="detail-stop-name">${esc(Core.placeName(stop))}${sub ? `<small>${esc(sub)}</small>` : ''}</div><div class="detail-stop-platform">${index === 0 ? 'Nástup' : index === total - 1 ? 'Výstup' : 'Zastávka'}</div></div>`;
  }

  function renderLegDetail(leg, index, total) {
    const transit = Core.isTransitLeg(leg);
    const [icon, modeName] = Core.modeMeta(leg.mode);
    const title = transit ? `${icon} ${leg.routeShortName || leg.displayName || modeName} · ${modeName}` : `${icon} ${modeName}`;
    const stops = transit ? Core.getStopsForLeg(leg) : [leg.from, leg.to].filter(Boolean);
    const agency = leg.agencyName ? ` · ${esc(leg.agencyName)}` : '';
    const cancelled = leg.cancelled || leg.from?.cancelled || leg.to?.cancelled;
    const live = [leg.from, leg.to].filter(Boolean).some(p => Core.placeLiveStatus(p).includes('reálný') || Core.placeLiveStatus(p).includes('zaznamenaný'));
    const alerts = [];
    if (cancelled) alerts.push('<div class="detail-alert cancelled">Tento úsek je podle datového zdroje zrušen.</div>');
    if (leg.interlineWithPreviousLeg) alerts.push('<div class="detail-alert good">Pokračování stejným vozidlem. Zůstaň na palubě.</div>');
    if (live) alerts.push('<div class="detail-alert good">U části zastávek jsou dostupné živé provozní časy.</div>');
    if (transit && leg.agencyUrl) alerts.push(`<div class="detail-alert">Dopravce: <a href="${esc(leg.agencyUrl)}" target="_blank" rel="noopener">${agency.replace(/^ · /, '')}</a></div>`);
    return `<div class="detail-leg"><div class="detail-leg-head"><strong>${esc(title)}</strong><span>${esc(Core.durationLabel(leg.duration))}</span></div>${transit && (leg.headsign || leg.routeLongName) ? `<div class="stop-sub" style="margin-bottom:8px">Směr: ${esc(leg.headsign || leg.routeLongName)}</div>` : ''}${alerts.join('')}<div class="detail-stops">${stops.map((stop, i) => renderDetailStop(stop, i, stops.length)).join('')}</div></div>`;
  }

  function hasRealtimeObservation(itinerary) {
    return (itinerary.legs || []).some(leg => [leg.from, leg.to, ...(leg.intermediateStops || [])].filter(Boolean).some(place => {
      const reasons = [place.arrivalTimestampReason, place.departureTimestampReason];
      return reasons.some(r => ['OBSERVED', 'PREDICTED', 'PROPAGATED'].includes(r)) || Core.delayMinutes(place, 'arrival') !== null || Core.delayMinutes(place, 'departure') !== null;
    }));
  }

  function renderJourneyCard(itinerary, index) {
    const legs = Array.isArray(itinerary.legs) ? itinerary.legs : [];
    const times = itineraryTimes(itinerary);
    const assessment = Core.assessItinerary(itinerary, state.lastParams?.minTransferTime || 6);
    const transfersCount = Number.isFinite(Number(itinerary.transfers)) ? Number(itinerary.transfers) : assessment.trueTransfers.length;
    const expanded = state.expanded.has(index);
    const liveTag = getDelaySummary(itinerary);
    const duration = formatItineraryDuration(itinerary);
    const detail = legs.map((leg, i) => renderLegDetail(leg, i, legs.length)).join('');
    const summaries = legs.map(renderLegSummary).join('');
    const saveButton = hasRealtimeObservation(itinerary) ? `<button type="button" class="text-button" data-save-delay="${index}">＋ Uložit pozorování</button>` : '';
    return `<article class="journey-card" data-itinerary="${index}">
      <div class="journey-top">
        <div class="journey-times">
          <div class="time-block"><strong>${Core.formatTime(times.start)}</strong><span>${esc(Core.placeName(firstTransitLeg(legs)?.from || legs[0]?.from))}</span></div>
          <div class="journey-middle"><div class="journey-line"></div><small>${esc(duration)} · ${transfersCount} ${transfersCount === 1 ? 'přestup' : transfersCount >= 2 && transfersCount <= 4 ? 'přestupy' : 'přestupů'}</small></div>
          <div class="time-block"><strong>${Core.formatTime(times.end)}</strong><span>${esc(Core.placeName(lastTransitLeg(legs)?.to || legs[legs.length - 1]?.to))}</span></div>
        </div>
        <div class="journey-tags">${liveTag}${transferTag(assessment)}${assessment.cancelled ? '<span class="tag risk-bad">Zrušení</span>' : ''}</div>
      </div>
      <div class="journey-body">
        <div class="journey-stops">${renderMainStops(legs)}</div>
        ${summaries}
        ${renderTransferNotes(assessment)}
      </div>
      <div class="journey-actions"><div class="action-left"><button type="button" class="text-button" data-toggle-detail="${index}">${expanded ? 'Skrýt detail ↑' : 'Detail všech zastávek ↓'}</button>${saveButton}<button type="button" class="text-button" data-export-ics="${index}">Kalendář ↗</button></div><span class="stop-sub">${assessment.realtime ? 'Obsahuje aktuální provozní časy' : 'Plánovaný jízdní řád'}</span></div>
      <div class="journey-detail" ${expanded ? '' : 'hidden'}><h3 class="detail-title">Podrobný průběh cesty</h3>${detail}</div>
    </article>`;
  }

  function renderResults(items, broadened, rawData) {
    const resultHeading = items.length === 1 ? '1 nalezené spojení' : items.length >= 2 && items.length <= 4 ? `${items.length} možnosti spojení` : `${items.length} možností spojení`;
    $('resultsTitle').textContent = items.length ? resultHeading : 'Žádné vhodné spojení';
    $('resultsSubtitle').textContent = `${state.places.from.name} → ${state.places.to.name} · ${new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium' }).format(new Date($('dateTime').value))}`;
    $('resultMeta').textContent = items.length ? `${rawData.debugOutput ? 'Plánovací engine' : 'Transitous'} · živý režim` : 'Zkus změnit čas nebo okruh docházky';
    if (broadened && items.length) {
      $('resultsNotice').className = 'notice warning';
      $('resultsNotice').textContent = 'Při prvním hledání se nenašla cesta. Automaticky jsem jednou rozšířil časové okno a okruh okolních zastávek; nastavený limit přestupů a minimální rezervu jsem zachoval.';
      $('resultsNotice').hidden = false;
    } else if (!items.length) {
      $('resultsNotice').className = 'notice';
      $('resultsNotice').textContent = 'Plánovač v tomto časovém okně nenašel veřejnou dopravu. Zkontroluj datum, zkus větší okruh docházky nebo jiný čas. Výsledek nemusí znamenat, že mezi obcemi žádné spojení neexistuje.';
      $('resultsNotice').hidden = false;
      $('resultsList').innerHTML = `<div class="empty-state"><div class="empty-illustration">⌕</div><h3>Nenašel jsem vhodné spojení</h3><p>Zkus pozdější nebo dřívější čas, větší okruh docházky nebo více povolených přestupů. Menší obce mohou být obslouženy jen v některých časech.</p></div>`;
      return;
    } else $('resultsNotice').hidden = true;
    $('resultsList').innerHTML = items.map(renderJourneyCard).join('');
  }

  function getHistory() {
    try { return JSON.parse(localStorage.getItem(DELAY_HISTORY_KEY) || '[]'); } catch { return []; }
  }
  function putHistory(rows) {
    try { localStorage.setItem(DELAY_HISTORY_KEY, JSON.stringify(rows.slice(-MAX_HISTORY))); } catch { showToast('Historii nelze uložit – úložiště prohlížeče je plné.', 'error'); }
  }

  function saveObservation(index) {
    const itinerary = state.results[index];
    if (!itinerary) return;
    const rows = getHistory();
    const createdAt = new Date().toISOString();
    let count = 0;
    for (const leg of itinerary.legs || []) {
      if (!Core.isTransitLeg(leg)) continue;
      const to = leg.to || {};
      const from = leg.from || {};
      const delay = Core.delayMinutes(to, 'arrival') ?? Core.delayMinutes(to, 'departure');
      const reason = to.arrivalTimestampReason || to.departureTimestampReason || from.departureTimestampReason;
      if (delay === null && !['OBSERVED', 'PREDICTED', 'PROPAGATED'].includes(reason)) continue;
      rows.push({
        observedAt: createdAt,
        agency: leg.agencyName || 'Neuvedený dopravce',
        route: leg.routeShortName || leg.displayName || leg.mode || 'Spoj',
        mode: leg.mode || '',
        from: Core.placeName(from),
        to: Core.placeName(to),
        delayMinutes: delay,
        quality: reason || 'Čas z datového zdroje',
        busline: /busline/i.test(leg.agencyName || '')
      });
      count++;
    }
    if (!count) { showToast('Toto spojení neobsahuje ověřitelný údaj o živém čase.', 'error'); return; }
    putHistory(rows);
    renderHistory();
    showToast(`Uloženo ${count} provozních pozorování do tohoto prohlížeče.`);
  }

  function renderHistory() {
    const rows = getHistory();
    const delays = rows.map(r => r.delayMinutes).filter(v => Number.isFinite(v));
    const mean = delays.length ? `${Math.round(delays.reduce((a, b) => a + b, 0) / delays.length)} min` : '—';
    const agencies = {};
    rows.forEach(r => { agencies[r.agency] = (agencies[r.agency] || 0) + 1; });
    const most = Object.entries(agencies).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
    const busLineCount = rows.filter(r => r.busline || /busline/i.test(r.agency || '')).length;
    $('historyStats').innerHTML = `<div><strong>${rows.length}</strong><span>uložených pozorování</span></div><div><strong>${mean}</strong><span>průměrné zpoždění (všechny záznamy s číslem)</span></div><div><strong>${esc(most)}</strong><span>nejčastější dopravce</span></div><div><strong>${busLineCount}</strong><span>záznamů BusLine</span></div>`;
  }

  function exportHistoryCsv() {
    const rows = getHistory();
    if (!rows.length) { showToast('Zatím nemáš uložená žádná pozorování.'); return; }
    const columns = ['observedAt', 'agency', 'route', 'mode', 'from', 'to', 'delayMinutes', 'quality', 'busline'];
    const csv = [columns.join(';'), ...rows.map(row => columns.map(col => `"${String(row[col] ?? '').replaceAll('"', '""')}"`).join(';'))].join('\r\n');
    downloadBlob(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }), 'spojiq-historie-zpozdeni.csv');
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCalendar(index) {
    const item = state.results[index];
    if (!item) return;
    const times = itineraryTimes(item);
    const start = Core.asDate(times.start), end = Core.asDate(times.end);
    if (!start || !end) { showToast('U tohoto spojení chybí čas pro export.'); return; }
    const icsDate = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const summary = `${state.places.from.name} → ${state.places.to.name}`;
    const description = (item.legs || []).map(leg => `${leg.routeShortName || leg.mode || 'Pěšky'}: ${Core.placeName(leg.from)} – ${Core.placeName(leg.to)} (${leg.agencyName || ''})`).join('\\n');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SpojIQ//CZ', 'BEGIN:VEVENT', `UID:spojiq-${Date.now()}@spojiq`, `DTSTAMP:${icsDate(new Date())}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`, `SUMMARY:${summary.replaceAll(',', '\\,')}`, `DESCRIPTION:${description}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    downloadBlob(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), 'spojIQ-cesta.ics');
  }

  function wireResultsActions() {
    $('resultsList').addEventListener('click', event => {
      const detailButton = event.target.closest('[data-toggle-detail]');
      if (detailButton) {
        const index = Number(detailButton.dataset.toggleDetail);
        if (state.expanded.has(index)) state.expanded.delete(index); else state.expanded.add(index);
        renderResults(state.results, false, {});
        return;
      }
      const saveButton = event.target.closest('[data-save-delay]');
      if (saveButton) { saveObservation(Number(saveButton.dataset.saveDelay)); return; }
      const icsButton = event.target.closest('[data-export-ics]');
      if (icsButton) { exportCalendar(Number(icsButton.dataset.exportIcs)); }
    });
  }

  async function loadScheduleStatus() {
    try {
      const response = await fetch(`data/schedule-status.json?v=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('metadata není dostupná');
      const data = await response.json();
      state.scheduleStatus = data;
      const title = $('scheduleTitle'), desc = $('scheduleDescription'), banner = $('scheduleBanner');
      if (data.cacheReleaseUrl) {
        $('scheduleBanner').querySelector('.banner-link').href = data.cacheReleaseUrl;
        $('scheduleBanner').querySelector('.banner-link').textContent = 'Archiv SpojIQ ↗';
      }
      if (data.cachedReleaseTag) {
        const pub = data.sourcePublishedAt ? new Date(data.sourcePublishedAt) : null;
        const pubText = pub && !Number.isNaN(pub.getTime()) ? new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium' }).format(pub) : data.sourceRelease || 'poslední vydání';
        const checked = data.lastCheckedAt ? new Date(data.lastCheckedAt) : null;
        const checkedText = checked && !Number.isNaN(checked.getTime()) ? new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'short', timeStyle: 'short' }).format(checked) : 'neznámý čas';
        const coverageWarning = data.formalValidThrough && data.formalValidThrough < new Date().toISOString().slice(0, 10);
        const daysLeft = data.formalValidThrough ? Math.ceil((new Date(`${data.formalValidThrough}T23:59:59Z`).getTime() - Date.now()) / 86400000) : null;
        const expiringSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 30;
        title.textContent = coverageWarning ? 'Pozor: kalendářní rozsah dat už skončil' : expiringSoon ? `Pozor: konec rozsahu kalendáře za ${daysLeft} dní` : `Archiv jízdních řádů uložen – vydání ${pubText}`;
        const windowCheck = data.serviceWindowCheckedAt ? ` Kontrola aktivních jízd při aktualizaci: ${new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'short' }).format(new Date(data.serviceWindowCheckedAt))}.` : '';
        desc.textContent = `Kontrola zdroje: ${checkedText}. ${data.stops ? Number(data.stops).toLocaleString('cs-CZ') + ' zastávek' : ''} ${data.trips ? '· ' + Number(data.trips).toLocaleString('cs-CZ') + ' jízd' : ''} ${data.formalValidThrough ? '· nejzazší konec kalendáře ' + data.formalValidThrough : ''}.${windowCheck} Samotné plánování spojení počítá Transitous.`;
        banner.classList.toggle('warning', Boolean(coverageWarning || expiringSoon || data.warning));
        if (data.warning && !coverageWarning) desc.textContent += ` Upozornění: ${data.warning}`;
        if (data.lastCheckResult === 'error') banner.classList.add('warning');
      } else {
        title.textContent = 'Archiv jízdních řádů čeká na první synchronizaci';
        desc.textContent = 'Po prvním spuštění workflow v GitHub Actions se aktuální veřejné GTFS uloží do GitHub Releases. Vyhledávání spojů funguje nezávisle přes Transitous.';
        banner.classList.add('warning');
      }
    } catch {
      $('scheduleTitle').textContent = 'Stav archivu jízdních řádů se nepodařilo načíst';
      $('scheduleDescription').textContent = 'Vyhledávání může fungovat dál; metadata archivu nejsou k dispozici.';
      $('scheduleBanner').classList.add('warning');
    }
  }

  function init() {
    $('dateTime').value = defaultDateTime();
    wireAutocomplete('from');
    wireAutocomplete('to');
    $('swapButton').addEventListener('click', swapPlaces);
    $('plannerForm').addEventListener('submit', handleSearch);
    const reorderResults = () => {
      if (state.results.length) {
        state.results = Core.sortItineraries(state.results, $('avoidRisk').checked ? 'reliable' : $('sortBy').value, state.lastParams?.minTransferTime || 6);
        state.expanded.clear(); renderResults(state.results, false, {});
      }
    };
    $('sortBy').addEventListener('change', reorderResults);
    $('avoidRisk').addEventListener('change', reorderResults);
    $('exportHistory').addEventListener('click', exportHistoryCsv);
    wireResultsActions();
    renderHistory();
    loadScheduleStatus();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline cache optional */ });
    }
    document.addEventListener('pointerdown', event => {
      for (const which of ['from', 'to']) {
        const field = $(`${which}Field`), panel = $(`${which}Suggestions`);
        if (!field.contains(event.target) && !panel.contains(event.target)) hideSuggestions(which);
      }
    });
    setApiStatus('Připraveno', true);
    window.addEventListener('online', () => {
      setApiStatus('Připojeno', true);
      for (const which of ['from', 'to']) {
        const value = $(`${which}Input`).value.trim();
        if (value.length >= 2 && !state.places[which]) geocode(which, value);
      }
    });
    window.addEventListener('offline', () => setApiStatus('Bez připojení', false));
    if (location.protocol === 'file:') {
      setApiStatus('Otevři přes GitHub Pages', false);
      showToast('Pro spolehlivé vyhledávání otevři veřejnou HTTPS adresu GitHub Pages, ne lokální soubor.', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
