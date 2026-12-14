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
    scheduleStatus: null,
    cancelledCount: 0,
    lastSearch: null,
    lastRawData: null,
    lastBroadened: false,
    lastUpdatedAt: null,
    lastRefreshError: null,
    refreshController: null,
    refreshTimer: null,
    refreshing: false,
    timeTouched: false,
    lastAutoTimeValue: '',
    userLocation: null,
    locationBusy: { from: false, to: false },
    activePlaceField: 'from',
    nearbyStops: { from: [], to: [] },
    nearbyControllers: { from: null, to: null },
    vehicleMap: null,
    vehicleLayer: null,
    vehicleFeatures: [],
    vehicleKey: '',
    vehicleRefreshTimer: null,
    vehicleMapBusy: false,
    vehicleMapDidFit: false
  };

  const PHOTON_URL = 'https://photon.komoot.io/api/';
  const PLAN_URL = 'https://api.transitous.org/api/v6/plan';
  const GEOCODE_CACHE_KEY = 'spojiq-transitous-geocode-v3';
  const DELAY_HISTORY_KEY = 'spojiq-delay-history-v1';
  const MAX_HISTORY = 1500;
  const RECENT_PLACES_KEY = 'spojiq-recent-places-v1';
  const VEHICLE_KEY_STORAGE = 'spojiq-golemio-api-key-v1';
  const MAX_RECENT_PLACES = 8;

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

  function updateSuggestedTime(force = false) {
    const input = $('dateTime');
    if (!input) return;
    if (force || (!state.timeTouched && (!state.lastAutoTimeValue || input.value === state.lastAutoTimeValue))) {
      input.value = defaultDateTime();
      state.lastAutoTimeValue = input.value;
    }
    input.min = localDateTimeValue(new Date());
    const hint = $('timeHint');
    if (hint) hint.textContent = state.timeTouched
      ? 'Vlastní čas – automaticky ho nepřepisuji.'
      : 'Výchozí čas se průběžně posouvá podle aktuálního času.';
  }

  function resetToCurrentTime() {
    state.timeTouched = false;
    updateSuggestedTime(true);
    showToast('Čas odjezdu nastaven na nejbližší možný spoj.');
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
    return {
      name,lat,lon,city:props.city || props.town || props.village || props.hamlet || props.locality || '',
      district:props.district || props.county || '',state:props.state || '',country:props.country || '',
      osmKey:props.osm_key || '',osmValue:props.osm_value || '',osmId:props.osm_id || '',
      featureType:props.type || '',type:'PLACE',source:'photon'
    };
  }

  function placePriority(place, query) {
    const relevance = Core.placeMatchScore(place, query);
    const locationBias = state.userLocation
      ? Core.distanceMeters(state.userLocation, place) / 1000000
      : 0;
    const typeBias = place.type === 'STOP' ? 0 : place.type === 'PLACE' ? 0.05 : 0.1;
    return relevance + locationBias + typeBias;
  }

  function isLikelyCzech(place) {
    const country = String(place.country || place.countryCode || '').toLocaleLowerCase('cs-CZ');
    const czechCountry = !country || country === 'cz' || country.includes('čes') || country.includes('czech') || country.includes('tschech');
    const lat = Number(place.lat), lon = Number(place.lon);
    const inBounds = lat >= 48.3 && lat <= 51.2 && lon >= 11.8 && lon <= 19.1;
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
    if (!place) return '';
    const areas = Array.isArray(place.areas) ? place.areas.map(area => area?.name || area?.locality || '').filter(Boolean) : [];
    const street = [place.street, place.houseNumber].filter(Boolean).join(' ');
    return [street, place.city && place.city !== place.name ? place.city : '', place.district, ...areas,
      place.zip, place.state, place.country || (place.countryCode === 'CZ' ? 'Česko' : '')]
      .filter(Boolean).filter((value,index,all)=>all.indexOf(value)===index).join(' · ');
  }

  function fallbackMatches(query) {
    const q = cacheKey(query);
    return FALLBACK_PLACES.filter(p => cacheKey(p.name).includes(q) || cacheKey(p.city).includes(q)).slice(0, 7);
  }

  function placeLabel(place) {
    if (place?.isCurrentLocation) return place.addressLabel ? 'Moje poloha · ' + place.addressLabel : 'Moje poloha';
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
    const typeLabel = place => place.type === 'STOP' ? 'ZASTÁVKA' : place.type === 'ADDRESS' ? 'ADRESA' : 'MÍSTO';
    panel.innerHTML = list.map((place,index) => {
      const modes = (place.modes || []).map(mode => Core.modeMeta(mode)[1]).filter(Boolean);
      const detail = [featureDescription(place), modes.join(', ')].filter(Boolean).join(' · ');
      return '<button type="button" class="suggestion" role="option" id="' + which + '-option-' + index +
        '" data-suggestion-index="' + index + '" aria-selected="false"><span class="suggestion-type">' + typeLabel(place) +
        '</span><span class="suggestion-main"><span class="suggestion-name">' + esc(placeLabel(place)) +
        '</span><span class="suggestion-detail">' + esc(detail || 'Česká republika') + '</span></span></button>';
    }).join('');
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
    state.activePlaceField = which;
    state.places[which] = place;
    $(which + 'Input').value = placeLabel(place);
    const kind = place.isCurrentLocation ? 'GPS POLOHA' : place.type === 'STOP' ? 'ZASTÁVKA' : place.type === 'ADDRESS' ? 'ADRESA' : 'MÍSTO';
    const note = place.stopId
      ? 'Bude použita přesně tato zastávka.'
      : place.isCurrentLocation
        ? 'Trasa začne u aktuální GPS polohy.'
        : 'Vyber si blízkou zastávku, nebo nech plánovač dojít k nejvhodnější.';
    $(which + 'Selected').textContent = [kind, featureDescription(place), note].filter(Boolean).join(' · ');
    $(which + 'Input').classList.remove('invalid');
    hideSuggestions(which);
    rememberRecentPlace(place);
    if (place.stopId) {
      $(which + 'NearbyButton').hidden = true;
      $(which + 'Nearby').hidden = true;
    } else {
      $(which + 'NearbyButton').hidden = false;
      loadNearbyStops(which, place);
    }
    renderRecentPlaces();
  }

  function buildPlaceFromOpenMeteo(item) {
    if (String(item?.country_code || '').toUpperCase() !== 'CZ') return null;
    const lat=Number(item.latitude),lon=Number(item.longitude),name=String(item.name || '').trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {name,lat,lon,city:name,district:item.admin2 || item.admin3 || '',state:item.admin1 || '',
      country:item.country || 'Česko',countryCode:'CZ',type:'PLACE',source:'open-meteo'};
  }

  function buildPlaceFromMotis(match) {
    const lat=Number(match?.lat),lon=Number(match?.lon),name=String(match?.name || '').trim();
    if(!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const areas=Array.isArray(match.areas)?match.areas:[];
    const names=areas.map(area=>area?.name || area?.locality || '').filter(Boolean);
    const type=['STOP','ADDRESS','PLACE'].includes(match.type)?match.type:'PLACE';
    return {id:match.id || '',stopId:type==='STOP'?String(match.id || ''):'',name,lat,lon,
      level:Number.isFinite(Number(match.level))?Number(match.level):null,type,areas,
      city:names[0] || '',district:names[1] || '',state:names[2] || '',
      street:match.street || '',houseNumber:match.houseNumber || '',zip:match.zip || '',
      country:match.country==='CZ'?'Česko':(match.country || ''),countryCode:match.country || '',
      category:match.category || '',modes:Array.isArray(match.modes)?match.modes:[],source:'transitous'};
  }

  function dedupeAndRankPlaces(places, query) {
    const deduped = [];
    const seen = new Set();
    for (const place of places) {
      if (!place) continue;
      const signature = place.stopId
        ? 'STOP|' + place.stopId
        : cacheKey(place.name) + '|' + Number(place.lat).toFixed(4) + '|' + Number(place.lon).toFixed(4);
      if (!seen.has(signature)) {
        seen.add(signature);
        deduped.push(place);
      }
    }
    const relevant = deduped.filter(place => Core.placeMatchScore(place, query) < 100);
    relevant.sort((a,b) => placePriority(a,query) - placePriority(b,query));
    return relevant.slice(0,10);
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
    const query=rawQuery.trim(),input=$(which+'Input');
    if(query.length<2){hideSuggestions(which);return;}
    if(state.controllers[which])state.controllers[which].abort();
    const controller=new AbortController();state.controllers[which]=controller;
    const isCurrent=()=>state.controllers[which]===controller && cacheKey(input.value)===cacheKey(query);
    const cached=getGeocodeCache(),key=cacheKey(query),entry=cached[key],now=Date.now();
    const hasCache=Boolean(entry && now-entry.savedAt<14*86400000 && Array.isArray(entry.items) && entry.items.length);
    if(hasCache)setSuggestions(which,entry.items.slice(0,10));
    else setSuggestions(which,[],'Hledám zastávky, adresy a obce…');
    const bias=state.userLocation || {lat:49.8,lon:15.5};
    const motis=new URL('https://api.transitous.org/api/v1/geocode');
    motis.searchParams.set('text',query);motis.searchParams.set('language','cs');
    motis.searchParams.set('type','ADDRESS,PLACE,STOP');motis.searchParams.set('numResults','10');
    motis.searchParams.set('place',bias.lat+','+bias.lon);
    motis.searchParams.set('placeBias',state.userLocation ? '10' : '2');
    const photon=new URL(PHOTON_URL);photon.searchParams.set('q',query);photon.searchParams.set('limit','10');
    photon.searchParams.set('lang','cs');photon.searchParams.set('lat',String(bias.lat));photon.searchParams.set('lon',String(bias.lon));photon.searchParams.set('zoom','6');
    const meteo=new URL('https://geocoding-api.open-meteo.com/v1/search');
    meteo.searchParams.set('name',query);meteo.searchParams.set('count','15');meteo.searchParams.set('language','cs');meteo.searchParams.set('format','json');
    const providers=[{name:'Transitous',url:motis,map:data=>(Array.isArray(data)?data:[]).map(buildPlaceFromMotis).filter(Boolean).filter(isLikelyCzech)}];
    if(location.protocol==='https:' && location.hostname.endsWith('.pages.dev')){
      const proxy=new URL('/api/geocode',location.origin);proxy.searchParams.set('q',query);proxy.searchParams.set('limit','10');proxy.searchParams.set('lang','cs');
      providers.push({name:'Cloudflare',url:proxy,map:data=>(data.features||[]).map(buildPlaceFromPhoton).filter(Boolean).filter(isLikelyCzech)});
    }
    providers.push(
      {name:'Photon',url:photon,map:data=>(data.features||[]).map(buildPlaceFromPhoton).filter(Boolean).filter(isLikelyCzech)},
      {name:'Open-Meteo',url:meteo,map:data=>(data.results||[]).map(buildPlaceFromOpenMeteo).filter(Boolean).filter(isLikelyCzech)}
    );
    let providerResponded=false,lastError=null;
    for(const provider of providers){
      if(!isCurrent()||controller.signal.aborted)return;
      try{
        const data=await fetchJsonWithTimeout(provider.url.toString(),controller.signal,6500);
        if(!isCurrent()||controller.signal.aborted)return;
        providerResponded=true;
        const places=dedupeAndRankPlaces(provider.map(data),query);
        if(!places.length)continue;
        cached[key]={savedAt:Date.now(),items:places};setGeocodeCache(cached);
        setSuggestions(which,places);setApiStatus(provider.name==='Transitous'?'Zastávky a místa online':'Záložní vyhledávání míst',true);return;
      }catch(error){if(controller.signal.aborted||error.name==='AbortError')return;lastError=error;}
    }
    if(!isCurrent()||controller.signal.aborted)return;
    const fallback=fallbackMatches(query);
    if(fallback.length){setSuggestions(which,fallback);setApiStatus('Offline · uložená místa',false);return;}
    if(hasCache){setSuggestions(which,entry.items.slice(0,10));setApiStatus('Používám uložená místa',false);return;}
    if(providerResponded){setSuggestions(which,[],'Nenašel jsem zastávku, adresu ani obec. Zkus přesnější název.');setApiStatus('Vyhledávání online',true);}
    else{
      const detail=lastError?.code==='GEOCODE_TIMEOUT'?'Vyhledávání míst neodpovědělo včas.':'Nepodařilo se připojit ke zdrojům zastávek.';
      setSuggestions(which,[],detail+' Zkus to znovu za chvíli.');setApiStatus('Vyhledávání offline',false);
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
    const input = $(which + 'Input');
    const panel = $(which + 'Suggestions');
    const nearbyPanel = $(which + 'Nearby');

    input.addEventListener('input', () => {
      state.activePlaceField = which;
      state.places[which] = null;
      $(which + 'Selected').textContent = '';
      $(which + 'NearbyButton').hidden = true;
      nearbyPanel.hidden = true;
      input.closest('.place-input-wrap').classList.toggle('has-value', input.value.length > 0);
      clearTimeout(state.debounce[which]);
      if (state.controllers[which]) state.controllers[which].abort();
      state.controllers[which] = null;
      const raw = input.value;
      if (raw.trim().length < 2) {
        hideSuggestions(which);
        return;
      }
      state.debounce[which] = setTimeout(() => geocode(which,raw),260);
    });

    input.addEventListener('focus', () => {
      state.activePlaceField = which;
      if (input.value.trim().length >= 2 && !state.places[which]) geocode(which,input.value);
      renderRecentPlaces();
    });

    input.addEventListener('keydown', event => {
      const visible = !panel.hidden, list = state.suggestions[which];
      if (event.key === 'ArrowDown' && visible && list.length) {
        event.preventDefault(); updateActiveSuggestion(which,state.activeSuggestion[which]+1);
      } else if (event.key === 'ArrowUp' && visible && list.length) {
        event.preventDefault(); updateActiveSuggestion(which,state.activeSuggestion[which]<=0?0:state.activeSuggestion[which]-1);
      } else if (event.key === 'Enter' && visible && list.length && state.activeSuggestion[which]>=0) {
        event.preventDefault(); choosePlace(which,list[state.activeSuggestion[which]]);
      } else if (event.key === 'Escape') hideSuggestions(which);
    });

    panel.addEventListener('click', event => {
      const button = event.target.closest('[data-suggestion-index]');
      if (!button) return;
      const item = state.suggestions[which][Number(button.dataset.suggestionIndex)];
      if (item) choosePlace(which,item);
    });

    nearbyPanel.addEventListener('click', event => {
      const button = event.target.closest('[data-nearby-index]');
      if (!button) return;
      const item = state.nearbyStops[which][Number(button.dataset.nearbyIndex)];
      if (item) {
        choosePlace(which,item);
        showToast('Vybraná zastávka: '+item.name);
      }
    });

    input.addEventListener('blur', () => setTimeout(() => {
      if (!panel.contains(document.activeElement)) hideSuggestions(which);
    },350));

    document.querySelector('[data-clear="' + which + '"]').addEventListener('click',() => {
      input.value='';
      state.places[which]=null;
      $(which+'Selected').textContent='';
      $(which+'NearbyButton').hidden=true;
      nearbyPanel.hidden=true;
      input.closest('.place-input-wrap').classList.remove('has-value');
      input.focus();
      hideSuggestions(which);
    });

    $(which+'LocationButton').addEventListener('click',()=>useCurrentLocation(which));
    $(which+'NearbyButton').addEventListener('click',()=>loadNearbyStops(which,state.places[which]));

    const reposition=()=>positionSuggestions(which);
    window.addEventListener('resize',reposition,{passive:true});
    window.addEventListener('scroll',reposition,{passive:true,capture:true});
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize',reposition,{passive:true});
      window.visualViewport.addEventListener('scroll',reposition,{passive:true});
    }
  }

  async function useCurrentLocation(which) {
    const button = $(which + 'LocationButton');
    if (!navigator.geolocation) {
      showToast('Tento prohlížeč nepodporuje zjištění polohy.', 'error');
      return;
    }
    if (state.locationBusy[which]) return;
    state.activePlaceField = which;
    state.locationBusy[which] = true;
    button.disabled = true;
    button.textContent = 'Zjišťuji…';
    try {
      const position = await new Promise((resolve,reject) => navigator.geolocation.getCurrentPosition(resolve,reject,{
        enableHighAccuracy:true,timeout:15000,maximumAge:10000
      }));
      const coords = {lat:Number(position.coords.latitude),lon:Number(position.coords.longitude)};
      if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lon)) throw new Error('Telefon vrátil neplatné souřadnice.');
      state.userLocation = coords;
      let address = null;
      try {
        const reverse = new URL('https://api.transitous.org/api/v1/reverse-geocode');
        reverse.searchParams.set('place',coords.lat+','+coords.lon);
        reverse.searchParams.set('type','ADDRESS,PLACE');
        reverse.searchParams.set('numResults','5');
        const matches = await fetchJsonWithTimeout(reverse.toString(),null,7000);
        const items = Array.isArray(matches) ? matches.map(buildPlaceFromMotis).filter(Boolean) : [];
        address = items.find(item=>item.type==='ADDRESS') || items.find(item=>item.type==='PLACE') || null;
      } catch {
        // GPS coordinates remain usable if reverse geocoding is temporarily unavailable.
      }
      const addressLabel = address
        ? [address.name,featureDescription(address)].filter(Boolean).join(', ')
        : 'Adresa se nepodařila určit';
      const place = {
        ...(address || {}),
        name:address?.name || 'Moje poloha',
        lat:coords.lat,lon:coords.lon,stopId:'',
        type:'ADDRESS',source:'gps',isCurrentLocation:true,addressLabel
      };
      choosePlace(which,place);
      if (state.vehicleMap) state.vehicleMap.setView([coords.lat,coords.lon],12);
      showToast(address ? 'Poloha určena: '+addressLabel : 'GPS poloha určena. Hledám zastávky v okolí.');
    } catch (error) {
      const messages = {
        1:'Povol přístup k poloze v nastavení telefonu nebo prohlížeče.',
        2:'Telefon nedokázal určit polohu. Zkus to venku nebo zapni GPS.',
        3:'Určení polohy trvalo příliš dlouho. Zkus to znovu.'
      };
      showToast(messages[error.code] || error.message || 'Poloha se nepodařila zjistit.','error');
    } finally {
      state.locationBusy[which] = false;
      button.disabled = false;
      button.textContent = 'Moje poloha';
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
    const fromParameter=Core.placeParameter(from),toParameter=Core.placeParameter(to);
    if(!fromParameter||!toParameter)throw new Error('Začátek nebo cíl nemá platné souřadnice ani ID zastávky.');
    params.set('fromPlace',fromParameter);
    params.set('toPlace',toParameter);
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
    if (localDate.getTime() < Date.now() - 60000) throw new Error('Vybraný čas už uplynul. Stiskni „Teď“ pro nejbližší odjezd, nebo vyber jiný čas.');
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
      $(missing + 'Input').classList.add('invalid');
      showToast('Vyber ' + (missing === 'from' ? 'výchozí' : 'cílové') + ' město nebo obec z našeptávače.', 'error');
      $(missing + 'Input').focus();
      return;
    }
    if (Math.abs(state.places.from.lat - state.places.to.lat) < 0.00001 && Math.abs(state.places.from.lon - state.places.to.lon) < 0.00001) {
      showToast('Začátek a cíl cesty jsou stejné.', 'error'); return;
    }
    let opts;
    try { opts = makeRequestOptions(); } catch (error) { showToast(error.message, 'error'); return; }
    stopLiveRefresh();
    if (state.refreshController) state.refreshController.abort();
    if (state.planController) state.planController.abort();
    state.lastSearch = null;
    state.lastRawData = null;
    state.lastRefreshError = null;
    state.cancelledCount = 0;
    const controller = new AbortController();
    state.planController = controller;
    const timeout = setTimeout(() => controller.abort(new Error('timeout')), 50000);
    $('searchButton').disabled = true;
    $('searchButton').querySelector('span:last-child').textContent = 'Vyhledávám…';
    $('resultsTitle').textContent = 'Hledám nejlepší možnosti…';
    $('resultsSubtitle').textContent = state.places.from.name + ' → ' + state.places.to.name;
    $('resultMeta').textContent = 'Dotaz na plánovač Transitous';
    $('resultsNotice').hidden = true;
    $('resultsList').innerHTML = '<div class="empty-state"><div class="empty-illustration">◌</div><h3>Prohledávám spojení</h3><p>Ověřuji odjezdy, návaznosti a dostupná živá data.</p></div>';
    setApiStatus('Vyhledávám', true);
    try {
      let data = await requestPlan(state.places.from, state.places.to, opts, controller.signal);
      let usedFallback = false;
      if (!data.itineraries.length) {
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
      const rawItineraries = Array.isArray(data.itineraries) ? data.itineraries : [];
      const usable = rawItineraries.filter(item => !Core.assessItinerary(item, opts.minTransferTime).cancelled);
      state.cancelledCount = rawItineraries.length - usable.length;
      state.lastParams = opts;
      state.lastSearch = {
        from: { ...state.places.from },
        to: { ...state.places.to },
        opts: { ...opts }
      };
      state.lastRawData = data;
      state.lastBroadened = usedFallback;
      state.lastUpdatedAt = new Date();
      state.lastRefreshError = null;
      state.results = Core.sortItineraries(usable, $('avoidRisk').checked ? 'reliable' : $('sortBy').value, opts.minTransferTime);
      state.expanded.clear();
      renderResults(state.results, usedFallback, data);
      startLiveRefresh();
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

  function renderDepartureCountdown(legs) {
    const first = firstTransitLeg(legs);
    const stop = first?.from || null;
    const departure = stop ? (Core.actualOrScheduled(stop,'departure') || first?.startTime) : first?.startTime;
    const countdown = Core.departureCountdown(departure);
    if (!countdown) return '';
    const reason = stop?.departureTimestampReason;
    const live = (stop && Core.delayMinutes(stop,'departure') !== null) ||
      ['OBSERVED','PREDICTED','PROPAGATED'].includes(reason);
    return '<div class="departure-countdown '+(live?'is-live':'is-schedule')+'" data-departure-at="'+
      countdown.timestamp+'"><span>PRVNÍ ODJEZD · '+(live?'ŽIVÁ DATA':'JÍZDNÍ ŘÁD')+
      '</span><strong data-countdown-value>'+esc(countdown.label)+'</strong></div>';
  }

  function updateDepartureCountdowns() {
    document.querySelectorAll('[data-departure-at]').forEach(element => {
      const countdown = Core.departureCountdown(Number(element.dataset.departureAt));
      element.hidden = !countdown;
      const value = element.querySelector('[data-countdown-value]');
      if (value) value.textContent = countdown ? countdown.label : '';
    });
  }

  function getDelaySummary(itinerary) {
    const assessment = Core.assessItinerary(itinerary, state.lastParams?.minTransferTime || 6);
    if (assessment.realtime) {
      if (assessment.maxDelay !== null && assessment.maxDelay > 0) return '<span class="tag delay">Zpoždění až +' + assessment.maxDelay + ' min</span>';
      if (assessment.maxDelay === 0) return '<span class="tag live">Živě · včas</span>';
      return '<span class="tag live">Živá data · čas bez odchylky</span>';
    }
    return '<span class="tag">Pouze jízdní řád</span>';
  }

  function transferTag(assessment) {
    if (!assessment.trueTransfers.length) return '<span class="tag risk-good">Bez přestupu</span>';
    if (assessment.tight) return `<span class="tag risk-bad">${assessment.tight} napjatý přestup</span>`;
    if (assessment.medium) return '<span class="tag risk-warn">' + assessment.medium + ' kratší rezerva</span>';
    const longWaits = assessment.transfers.filter(item => !item.interline && item.longWait).length;
    if (longWaits) return '<span class="tag risk-warn">' + longWaits + ' dlouhé čekání</span>';
    return '<span class="tag risk-good">Přestupy zvládnutelné</span>';
  }

  function stopTimeFor(stop, leg, isFirst) {
    const value = isFirst ? (stop.departure || stop.scheduledDeparture || leg.startTime) : (stop.arrival || stop.scheduledArrival || leg.endTime);
    const planned = isFirst ? stop.scheduledDeparture : stop.scheduledArrival;
    const reason = isFirst ? stop.departureTimestampReason : stop.arrivalTimestampReason;
    const delay = Core.delayMinutes(stop, isFirst ? 'departure' : 'arrival');
    let suffix = '';
    if (delay !== null && delay > 0) suffix = ' <small>+' + delay + ' min</small>';
    else if (delay !== null && delay < 0) suffix = ' <small>o ' + Math.abs(delay) + ' min dříve</small>';
    else if (reason === 'OBSERVED') suffix = ' <small>skutečnost</small>';
    return `${Core.formatTime(value)}${suffix}`;
  }

  function placeCoordinates(place) {
    if (!place) return null;
    const candidates = [
      [place.lat, place.lon ?? place.lng],
      [place.latitude, place.longitude],
      [place.stopLat, place.stopLon],
      [place.coordinate?.lat, place.coordinate?.lon ?? place.coordinate?.lng],
      [place.location?.lat, place.location?.lon ?? place.location?.lng]
    ];
    for (const pair of candidates) {
      const lat = Number(pair[0]), lon = Number(pair[1]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
    }
    return null;
  }

  function distanceBetween(a, b) {
    if (!a || !b) return Infinity;
    const rad = value => value * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function formatDistance(meters) {
    const value = Number(meters);
    if (!Number.isFinite(value) || value <= 0) return '';
    return value >= 1000 ? (value / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' km' : Math.round(value) + ' m';
  }

  function openWalkNavigation(button) {
    const plannedFrom = button.dataset.walkFromLat && button.dataset.walkFromLon
      ? { lat: Number(button.dataset.walkFromLat), lon: Number(button.dataset.walkFromLon) } : null;
    const destination = button.dataset.walkToLat && button.dataset.walkToLon
      ? { lat: Number(button.dataset.walkToLat), lon: Number(button.dataset.walkToLon) } : null;
    if (!destination) {
      showToast('V datech chybí souřadnice cíle pěšího úseku.', 'error');
      return;
    }
    if (!navigator.geolocation) {
      showToast('Tento prohlížeč neposkytuje GPS polohu. Pěší navigace vyžaduje GPS.', 'error');
      return;
    }
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      showToast('Pro otevření navigace povol nové okno nebo kartu.', 'error');
      return;
    }
    const openRoute = origin => {
      const url = 'https://www.google.com/maps/dir/?api=1&origin=' +
        encodeURIComponent(origin.lat + ',' + origin.lon) + '&destination=' +
        encodeURIComponent(destination.lat + ',' + destination.lon) +
        '&travelmode=walking&dir_action=navigate';
      tab.location.href = url;
    }
    button.disabled = true;
    button.textContent = 'Zjišťuji GPS…';
    navigator.geolocation.getCurrentPosition(position => {
      const current = { lat: position.coords.latitude, lon: position.coords.longitude };
      openRoute(current);
      button.disabled = false;
      button.textContent = '⌖ Navigovat s GPS';
    }, () => {
      tab.close();
      showToast('Povol GPS polohu v telefonu a potom navigaci spusť znovu.', 'error');
      button.disabled = false;
      button.textContent = '⌖ Navigovat s GPS';
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 });
  }

  function renderLegSummary(leg,index) {
    if(Core.isTransitLeg(leg))return '';
    const mode=String(leg.mode||'').toUpperCase();
    if(!['WALK','FOOT','TRANSFER','STREET'].includes(mode))return '';
    const from=placeCoordinates(leg.from),to=placeCoordinates(leg.to),distance=formatDistance(leg.distanceMeters??leg.distance);
    const nav=to?'<button type="button" class="walk-nav-button" data-walk-nav="'+index+
      '" data-walk-to-lat="'+to.lat.toFixed(6)+'" data-walk-to-lon="'+to.lon.toFixed(6)+'"'+
      (from?' data-walk-from-lat="'+from.lat.toFixed(6)+'" data-walk-from-lon="'+from.lon.toFixed(6)+'"':'')+
      '>Otevřít pěší navigaci</button>':'<span class="walk-nav-missing">Trasa pěšky není v datech dostupná</span>';
    return '<section class="walk-segment"><div class="walk-segment-copy"><span class="segment-kicker">PĚŠÍ PŘESUN</span>'+
      '<strong>'+esc(Core.durationLabel(leg.duration))+(distance?' · '+esc(distance):'')+'</strong><span>'+
      esc(Core.placeName(leg.from))+' → '+esc(Core.placeName(leg.to))+'</span></div>'+nav+'</section>';
  }

  function renderMainStops(legs) {
    return (legs||[]).map((leg,index)=>{
      if(!Core.isTransitLeg(leg))return renderLegSummary(leg,index);
      const modeName=Core.modeMeta(leg.mode)[1];
      const route=leg.routeShortName||leg.displayName||leg.tripShortName||modeName;
      const agency=leg.agencyName||'Dopravce neuveden';
      const direction=leg.headsign||leg.to?.name||'';
      const stops=Core.getStopsForLeg(leg);
      const rows=stops.map((stop,stopIndex)=>renderDetailStop(stop,stopIndex,stops.length)).join('');
      return '<section class="route-segment"><header class="segment-header"><span class="segment-mode">'+esc(modeName)+
        '</span><div class="segment-heading"><strong>'+esc(route)+'</strong><span>'+esc(agency)+'</span></div>'+
        (direction?'<span class="segment-direction">Směr '+esc(direction)+'</span>':'')+
        '<span class="segment-duration">'+esc(Core.durationLabel(leg.duration))+'</span></header>'+
        '<ol class="segment-stops" aria-label="Všechny zastávky spoje '+esc(route)+'">'+rows+'</ol></section>';
    }).join('');
  }

  function renderTransferNotes(assessment) {
    if(!assessment.transfers.length)return '';
    return assessment.transfers.map(transfer=>{
      if(transfer.interline)return '<div class="interline-note"><strong>Bez přestupu</strong><span>Stejné vozidlo pokračuje dál. Zůstáváš na palubě.</span></div>';
      const gap=transfer.gapMinutes===null?'Čas mezi spoji není dostupný':transfer.gapMinutes+' min mezi příjezdem a odjezdem';
      const walk=transfer.walkMinutes?'Chůze '+transfer.walkMinutes+' min'+(transfer.walkDistanceMeters?' ('+formatDistance(transfer.walkDistanceMeters)+')':''):'Pěší přesun není v datech uveden';
      const free=transfer.bufferMinutes===null?'Volnou rezervu nelze určit':transfer.bufferMinutes<0?'Přesun trvá o '+Math.abs(transfer.bufferMinutes)+' min déle, než je dostupný čas':'Volná rezerva '+transfer.bufferMinutes+' min';
      const status=transfer.level==='tight'?'Rizikový přestup':transfer.level==='medium'?'Krátká rezerva':transfer.longWait?'Delší čekání':'Rezerva vychází';
      const css=transfer.level==='tight'?' is-risky':transfer.longWait?' is-long':'';
      return '<div class="transfer-note'+css+'"><strong>Přestup · '+esc(transfer.at)+'</strong><span>'+
        esc(gap)+' · '+esc(walk)+' · '+esc(free)+'</span><small>'+status+'</small></div>';
    }).join('');
  }

  function renderDetailStop(stop,index,total) {
    const arrival=Core.actualOrScheduled(stop,'arrival'),departure=Core.actualOrScheduled(stop,'departure');
    const entry=(label,value,scheduled,type)=>{
      if(!value)return '';
      const delay=Core.delayMinutes(stop,type);
      const reason=stop[type+'TimestampReason'];
      const live=delay!==null||['OBSERVED','PREDICTED','PROPAGATED'].includes(reason);
      const planned=scheduled&&Core.formatTime(scheduled)!==Core.formatTime(value)?'<small class="planned-time">Jízdní řád '+Core.formatTime(scheduled)+'</small>':'';
      const delayTone=delay>=15?' delay-high':delay>=5?' delay-medium':'';
      const diff=delay===null?'':delay>0?'<small class="delay-value'+delayTone+'">+'+delay+' min</small>':delay<0?'<small class="delay-value early">'+delay+' min</small>':'<small class="on-time-value">Včas</small>';
      return '<span class="stop-time-entry'+(live?' is-live':'')+'"><small>'+label+'</small><strong>'+Core.formatTime(value)+'</strong>'+planned+diff+'</span>';
    };
    const arrivalTime=entry('Příjezd',arrival,stop.scheduledArrival,'arrival');
    const departureTime=entry('Odjezd',departure,stop.scheduledDeparture,'departure');
    const sub=[Core.formatPlatform(stop),Core.timestampReasonText(stop.arrivalTimestampReason||stop.departureTimestampReason)].filter(Boolean).join(' · ');
    const role=index===0?'Nástup':index===total-1?'Výstup':'Zastávka';
    const rowClass=(index===0?' is-first':'')+(index===total-1?' is-last':'');
    return '<li class="stop-row'+rowClass+'"><span class="stop-timeline"><i></i></span><span class="stop-information"><strong>'+
      esc(Core.placeName(stop))+'</strong>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</span><span class="stop-clock">'+
      (arrivalTime||departureTime?arrivalTime+departureTime:'<span class="time-not-provided">Čas neuveden</span>')+
      '</span><span class="stop-role">'+role+'</span></li>';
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

  function renderJourneyCard(itinerary,index) {
    const legs=Array.isArray(itinerary.legs)?itinerary.legs:[];
    const times=itineraryTimes(itinerary);
    const assessment=Core.assessItinerary(itinerary,state.lastParams?.minTransferTime||6);
    const transferCount=Number.isFinite(Number(itinerary.transfers))?Number(itinerary.transfers):assessment.trueTransfers.length;
    const transferLabel=transferCount===1?'1 přestup':transferCount>=2&&transferCount<=4?transferCount+' přestupy':transferCount+' přestupů';
    const modes=[...new Set(legs.filter(Core.isTransitLeg).map(leg=>Core.modeMeta(leg.mode)[1]))];
    const saveButton=hasRealtimeObservation(itinerary)?'<button type="button" class="text-button" data-save-delay="'+index+'">Uložit pozorování</button>':'';
    const departureCountdown=renderDepartureCountdown(legs);
    return '<article class="journey-card" data-itinerary="'+index+'"><header class="journey-top"><div class="journey-times">'+
      '<div class="time-block"><strong>'+Core.formatTime(times.start)+'</strong><span>'+esc(Core.placeName(firstTransitLeg(legs)?.from||legs[0]?.from))+'</span></div>'+
      '<div class="journey-middle"><div class="journey-line"></div><small>'+esc(formatItineraryDuration(itinerary))+' · '+transferLabel+'</small></div>'+
      '<div class="time-block"><strong>'+Core.formatTime(times.end)+'</strong><span>'+esc(Core.placeName(lastTransitLeg(legs)?.to||legs[legs.length-1]?.to))+'</span></div>'+
      '</div>'+departureCountdown+'<div class="journey-tags">'+getDelaySummary(itinerary)+transferTag(assessment)+'</div><div class="journey-mode-list">'+
      modes.map(mode=>'<span>'+esc(mode)+'</span>').join('')+'</div></header><div class="journey-body"><div class="journey-itinerary">'+
      renderMainStops(legs)+'</div>'+renderTransferNotes(assessment)+'</div><footer class="journey-actions"><div class="action-left">'+
      saveButton+'<button type="button" class="text-button" data-export-ics="'+index+'">Přidat do kalendáře</button></div><span class="journey-data-note">'+
      (assessment.realtime?'Obsahuje aktuální provozní údaje':'Časy podle jízdního řádu')+'</span></footer></article>';
  }

  function passesTransportFilters(itinerary) {
    const enabled = {
      train: $('filterTrain').checked,
      bus: $('filterBus').checked,
      city: $('filterCity').checked
    };
    const categories = [...new Set((itinerary.legs || [])
      .filter(Core.isTransitLeg)
      .map(leg => Core.transportCategory(leg.mode)))];
    return categories.length > 0 && categories.every(category => enabled[category]);
  }

  function renderResults(items, broadened, rawData) {
    const indexed = items.map((item, index) => ({ item, index }));
    const visible = indexed.filter(entry => passesTransportFilters(entry.item));
    const count = visible.length;
    $('resultsTitle').textContent = count + (count === 1 ? ' spojení' : ' spojení');
    const displayTime = state.lastSearch?.opts?.time ? new Date(state.lastSearch.opts.time) : new Date($('dateTime').value);
    const dateLabel = Number.isNaN(displayTime.getTime()) ? '' : new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium' }).format(displayTime);
    $('resultsSubtitle').textContent = (state.lastSearch?.from?.name || state.places.from?.name || '') + ' → ' +
      (state.lastSearch?.to?.name || state.places.to?.name || '') + (dateLabel ? ' · ' + dateLabel : '');
    const liveCount = items.filter(item => Core.assessItinerary(item, state.lastParams?.minTransferTime || 6).realtime).length;
    const refreshed = state.lastUpdatedAt
      ? new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(state.lastUpdatedAt)
      : '';
    $('resultMeta').textContent = liveCount
      ? 'Živá data u ' + liveCount + ' z ' + items.length + ' spojení' + (refreshed ? ' · kontrola ' + refreshed : '')
      : 'Jízdní řád · živé zpoždění zdroj neposkytl' + (refreshed ? ' · kontrola ' + refreshed : '');
    $('liveUpdateStatus').textContent = state.refreshing
      ? 'Obnovuji dostupná živá data…'
      : liveCount
        ? 'Živé údaje u ' + liveCount + ' z ' + items.length + ' možností. Obnova probíhá po 3 minutách.'
        : 'Zpoždění se zobrazí jen tehdy, když je dopravní zdroj skutečně poskytuje.';
    $('refreshLiveButton').disabled = !state.lastSearch || state.refreshing;
    $('refreshLiveButton').textContent = state.refreshing ? 'Obnovuji…' : '↻ Obnovit zpoždění';

    const notices = [];
    if (state.cancelledCount) notices.push('Skryl jsem ' + state.cancelledCount + ' spojení se zrušeným úsekem. Nezobrazují se jako použitelné možnosti.');
    if (broadened && items.length) notices.push('První hledání nic nenašlo, proto jsem jednou rozšířil časové okno a okruh zastávek. Limit přestupů i minimální rezervu jsem zachoval.');
    if (state.lastRefreshError) notices.push('Živé údaje se nepodařilo obnovit: ' + state.lastRefreshError + '. Zobrazené výsledky jsou poslední úspěšně načtené.');
    if (!items.length && !state.cancelledCount) notices.push('Plánovač v tomto časovém okně nenašel veřejnou dopravu. Zkontroluj datum nebo zkus jiný čas a větší okruh docházky.');
    if (!items.length && state.cancelledCount) notices.push('Plánovač vrátil pouze spojení se zrušeným úsekem. Žádné z nich proto nenabízím jako použitelnou cestu.');
    if (notices.length) {
      $('resultsNotice').className = 'notice warning';
      $('resultsNotice').textContent = notices.join(' ');
      $('resultsNotice').hidden = false;
    } else {
      $('resultsNotice').hidden = true;
    }

    if (!items.length) {
      $('resultsTitle').textContent = 'Žádné použitelné spojení';
      $('resultsList').innerHTML = '<div class="empty-state"><div class="empty-illustration">⌕</div><h3>' +
        (state.cancelledCount ? 'Nalezené spoje jsou zrušené' : 'Nenašel jsem vhodné spojení') +
        '</h3><p>' + (state.cancelledCount
          ? 'Zrušené úseky jsem vyřadil. Zkus jiný čas nebo pozdější odjezd.'
          : 'Zkus pozdější nebo dřívější čas, větší okruh docházky nebo více povolených přestupů.') +
        '</p></div>';
      return;
    }
    if (!visible.length) {
      $('resultsTitle').textContent = 'Filtrům neodpovídá žádné spojení';
      $('resultsNotice').className = 'notice';
      $('resultsNotice').textContent = 'Změň kombinaci filtrů dopravy. Smíšená cesta se zobrazí pouze tehdy, když jsou povolené všechny její druhy dopravy.';
      $('resultsNotice').hidden = false;
      $('resultsList').innerHTML = '<div class="empty-state"><div class="empty-illustration">⇄</div><h3>Uprav filtr dopravy</h3><p>Zapni vlak, autobus nebo MHD podle toho, jak chceš cestovat.</p></div>';
      return;
    }
    $('resultsList').innerHTML = visible.map(entry => renderJourneyCard(entry.item, entry.index)).join('');
    updateDepartureCountdowns();
  }

  function stopLiveRefresh() {
    if (state.refreshTimer) clearInterval(state.refreshTimer);
    state.refreshTimer = null;
  }

  function startLiveRefresh() {
    stopLiveRefresh();
    state.refreshTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && state.lastSearch && !state.refreshing) refreshLiveData(false);
    }, 180000);
  }

  async function refreshLiveData(manual = true) {
    if (!state.lastSearch || state.refreshing) return;
    const controller = new AbortController();
    state.refreshController = controller;
    state.refreshing = true;
    const timeout = setTimeout(() => controller.abort(), 25000);
    const button = $('refreshLiveButton');
    if (button) { button.disabled = true; button.textContent = 'Obnovuji…'; }
    $('liveUpdateStatus').textContent = 'Ověřuji aktuální zpoždění u dopravního zdroje…';
    try {
      const query = state.lastSearch;
      const data = await requestPlan(query.from, query.to, query.opts, controller.signal);
      if (controller.signal.aborted || state.lastSearch !== query) return;
      const rawItineraries = Array.isArray(data.itineraries) ? data.itineraries : [];
      if (!rawItineraries.length && state.results.length) throw new Error('zdroj nevrátil žádné potvrzené možnosti');
      const usable = rawItineraries.filter(item => !Core.assessItinerary(item, query.opts.minTransferTime).cancelled);
      state.cancelledCount = rawItineraries.length - usable.length;
      state.results = Core.sortItineraries(usable, $('avoidRisk').checked ? 'reliable' : $('sortBy').value, query.opts.minTransferTime);
      state.lastRawData = data;
      state.lastUpdatedAt = new Date();
      state.lastRefreshError = null;
      state.expanded.clear();
      renderResults(state.results, state.lastBroadened, data);
      if (manual) showToast('Spojení i dostupná živá zpoždění byla obnovena.');
    } catch (error) {
      if (state.lastSearch !== query) return;
      state.lastRefreshError = error.name === 'AbortError' ? 'vypršel čas aktualizace' : (error.message || 'zdroj neodpovídá');
      renderResults(state.results, state.lastBroadened, state.lastRawData || {});
      if (manual) showToast('Aktualizace se nepodařila. Ponechávám poslední načtené výsledky.', 'error');
    } finally {
      clearTimeout(timeout);
      state.refreshing = false;
      state.refreshController = null;
      if (button) {
        button.disabled = !state.lastSearch;
        button.textContent = '↻ Obnovit zpoždění';
      }
      if (state.lastUpdatedAt && !state.lastRefreshError) {
        $('liveUpdateStatus').textContent = 'Poslední úspěšná kontrola v ' +
          new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(state.lastUpdatedAt) +
          '. Další automatická kontrola za 3 minuty.';
      }
    }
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
    $('resultsList').addEventListener('click',event=>{
      const walkButton=event.target.closest('[data-walk-nav]');
      if(walkButton){openWalkNavigation(walkButton);return;}
      const saveButton=event.target.closest('[data-save-delay]');
      if(saveButton){saveObservation(Number(saveButton.dataset.saveDelay));return;}
      const calendarButton=event.target.closest('[data-export-ics]');
      if(calendarButton)exportCalendar(Number(calendarButton.dataset.exportIcs));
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
        $('scheduleBanner').querySelector('.banner-link').textContent = 'Archiv SpojIQ';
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

  function readRecentPlaces() {
    try {
      const parsed = JSON.parse(localStorage.getItem('spojiq-recent-places-v1') || '[]');
      return Array.isArray(parsed) ? parsed.filter(place => place && place.name && Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon))) : [];
    } catch {
      return [];
    }
  }

  function rememberRecentPlace(place) {
    if (!place || place.isCurrentLocation || !place.name || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) return;
    const safePlace = {
      id:place.id || '', stopId:place.stopId || '', name:place.name,
      lat:Number(place.lat), lon:Number(place.lon), level:place.level ?? null,
      type:place.type || 'PLACE', city:place.city || '', district:place.district || '',
      country:place.country || '', countryCode:place.countryCode || '',
      modes:Array.isArray(place.modes) ? place.modes : [], source:place.source || 'recent'
    };
    const recent = readRecentPlaces().filter(item =>
      (safePlace.stopId && item.stopId !== safePlace.stopId) ||
      (!safePlace.stopId && !(item.name === safePlace.name && Math.abs(item.lat-safePlace.lat)<0.0005 && Math.abs(item.lon-safePlace.lon)<0.0005))
    );
    recent.unshift(safePlace);
    try { localStorage.setItem('spojiq-recent-places-v1',JSON.stringify(recent.slice(0,8))); } catch { /* local history is optional */ }
  }

  function renderRecentPlaces() {
    const panel = $('recentPlaces');
    if (!panel) return;
    const recent = readRecentPlaces();
    if (!recent.length) {
      panel.innerHTML = '<div class="recent-empty">Tady se objeví tvoje poslední vybrané zastávky a místa.</div>';
      panel.classList.add('is-empty');
      return;
    }
    panel.classList.remove('is-empty');
    panel.innerHTML = recent.map((place,index) =>
      '<button type="button" class="recent-place-chip" data-recent-place-index="' + index + '">' +
      '<span class="recent-place-kind">' + (place.stopId ? 'ZASTÁVKA' : place.type === 'ADDRESS' ? 'ADRESA' : 'MÍSTO') + '</span>' +
      '<span class="recent-place-name">' + esc(place.name) + '</span>' +
      '<span class="recent-place-detail">' + esc([place.city,place.district].filter(Boolean).join(' · ')) + '</span></button>'
    ).join('');
  }

  function renderNearbyStops(which,stops,status='') {
    const panel = $(which+'Nearby');
    if (!panel) return;
    if (status) {
      panel.hidden=false;
      panel.innerHTML='<div class="nearby-state">'+esc(status)+'</div>';
      return;
    }
    if (!stops.length) {
      panel.hidden=false;
      panel.innerHTML='<div class="nearby-state">V okolí jsem nenašel zastávky. Zkus jiné místo nebo obnov polohu.</div>';
      return;
    }
    panel.hidden=false;
    panel.innerHTML='<div class="nearby-heading"><strong>Nejbližší zastávky</strong><span>Vzdušná vzdálenost od zadaného místa</span></div>' +
      stops.map((stop,index)=>{
        const distance = stop.distanceMeters < 1000 ? Math.round(stop.distanceMeters)+' m' : (stop.distanceMeters/1000).toFixed(1).replace('.',',')+' km';
        const modes = (stop.modes || []).map(mode=>Core.modeMeta(mode)[1]).filter(Boolean);
        return '<button type="button" class="nearby-stop" data-nearby-index="'+index+'">' +
          '<span class="nearby-stop-main"><strong>'+esc(stop.name)+'</strong><small>'+esc([stop.city,...modes].filter(Boolean).join(' · '))+'</small></span>' +
          '<span class="nearby-stop-distance">'+distance+'</span><span class="nearby-stop-action">Použít</span></button>';
      }).join('');
  }

  async function loadNearbyStops(which,place) {
    if (!place || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) return;
    if (place.stopId) return;
    if (state.nearbyControllers[which]) state.nearbyControllers[which].abort();
    const controller = new AbortController();
    state.nearbyControllers[which]=controller;
    renderNearbyStops(which,[],'Hledám zastávky v okolí…');
    const lat=Number(place.lat),lon=Number(place.lon);
    const latDelta=0.045,lonDelta=0.07;
    const url=new URL('https://api.transitous.org/api/v6/map/stops');
    url.searchParams.set('min',(lat-latDelta)+','+(lon+lonDelta));
    url.searchParams.set('max',(lat+latDelta)+','+(lon-lonDelta));
    url.searchParams.set('language','cs');
    url.searchParams.set('grouped','false');
    try {
      const data=await fetchJsonWithTimeout(url.toString(),controller.signal,10000);
      if (controller.signal.aborted || state.nearbyControllers[which]!==controller) return;
      const raw=Array.isArray(data)?data:(Array.isArray(data?.stops)?data.stops:Array.isArray(data?.features)?data.features:[]);
      const origin={lat,lon};
      const found=raw.map(item=>{
        const properties=item?.properties || item;
        const coordinates=item?.geometry?.coordinates;
        const stopLat=Number(properties.lat ?? coordinates?.[1]);
        const stopLon=Number(properties.lon ?? coordinates?.[0]);
        const stopId=properties.stopId || properties.stop_id || properties.id || '';
        if(!properties.name || !Number.isFinite(stopLat) || !Number.isFinite(stopLon)) return null;
        const distanceMeters=Core.distanceMeters(origin,{lat:stopLat,lon:stopLon});
        return {
          id:stopId,stopId:String(stopId),name:properties.name,lat:stopLat,lon:stopLon,
          level:properties.level ?? null,type:'STOP',city:properties.city || '',
          modes:Array.isArray(properties.modes)?properties.modes:[],source:'transitous-map',
          distanceMeters
        };
      }).filter(Boolean).filter(stop=>stop.distanceMeters<=5000);
      found.sort((a,b)=>a.distanceMeters-b.distanceMeters);
      state.nearbyStops[which]=found.slice(0,10);
      renderNearbyStops(which,state.nearbyStops[which]);
    } catch(error) {
      if (controller.signal.aborted || error.name==='AbortError') return;
      state.nearbyStops[which]=[];
      renderNearbyStops(which,[],'Zastávky se nepodařilo načíst. Zkontroluj připojení a zkus to znovu.');
    }
  }

  function setVehicleMapStatus(message,isError=false) {
    const status=$('vehicleMapStatus');
    if (status) {
      status.textContent=message;
      status.parentElement?.classList.toggle('is-error',Boolean(isError));
    }
  }

  function loadVehicleApiKey() {
    try { return localStorage.getItem('spojiq-golemio-api-key-v1') || ''; }
    catch { return ''; }
  }

  function saveVehicleApiKey(value) {
    try {
      if (value) localStorage.setItem('spojiq-golemio-api-key-v1',value);
      else localStorage.removeItem('spojiq-golemio-api-key-v1');
      return true;
    } catch { return false; }
  }

  function normalizeVehicleFeature(feature) {
    const properties=feature?.properties || {};
    const trip=properties.trip || {};
    const gtfs=trip.gtfs || {};
    const last=properties.last_position || properties.lastposition || properties.lastPosition || {};
    const vehicleType=trip.vehicle_type || trip.vehicletype || trip.vehicleType || {};
    const typeDescription=String(vehicleType.descriptioncs || vehicleType.descriptionCs || vehicleType.description || '').toLocaleLowerCase('cs-CZ');
    const typeId=Number(vehicleType.id ?? vehicleType);
    const isBus=typeDescription.includes('autobus') || typeDescription.includes('bus') || typeId===3 || typeId===4;
    const coordinates=feature?.geometry?.coordinates || [];
    const lat=Number(coordinates[1] ?? last.lat ?? last.latitude);
    const lon=Number(coordinates[0] ?? last.lng ?? last.lon ?? last.longitude);
    if (!isBus || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const route=String(gtfs.routeShortName || gtfs.routeshortname || trip.gtfs_route_short_name || trip.gtfsRouteShortName ||
      trip.origin_routename || trip.originroutename || trip.cis_short_name || trip.cis?.lineid || 'BUS');
    const headsign=String(gtfs.tripHeadsign || gtfs.tripheadsign || trip.trip_headsign || trip.tripHeadsign || '');
    const agency=trip.agencyName?.real || trip.agencyName?.scheduled || trip.cis_real_agency_name || trip.cis_agency_name || '';
    const registration=trip.vehicleRegistrationNumber || trip.vehicleregistrationnumber || trip.cis_vehicle_registration_number || '';
    const delayValue=last.delay?.actual ?? last.delay?.delay ?? last.delay_actual ?? last.delay ?? null;
    const delayNumber=Number(delayValue);
    const delayMinutes=delayValue===null || !Number.isFinite(delayNumber) ? null : Math.round(delayNumber/60);
    const timestamp=last.originTimestamp || last.origintimestamp || last.origin_timestamp || properties.updated_at || properties.updatedAt || null;
    return {
      lat,lon,route,headsign,agency,registration,delayMinutes,timestamp,
      nextStop:last.nextStop?.name || last.nextstop?.name || last.nextStopName || '',
      cancelled:last.isCanceled ?? last.is_canceled ?? false,
      speed:Number(last.speed)
    };
  }

  function renderVehicleMarkers() {
    if (!state.vehicleLayer || !window.L) return;
    state.vehicleLayer.clearLayers();
    const filter=String($('vehicleLineFilter')?.value || '').trim().toLocaleLowerCase('cs-CZ');
    const visible=state.vehicleFeatures.filter(vehicle=>!filter || vehicle.route.toLocaleLowerCase('cs-CZ').includes(filter));
    for (const vehicle of visible) {
      const delay=vehicle.delayMinutes;
      const fill=delay===null?'#3985a8':delay<=1?'#259b76':delay<=5?'#d89a39':'#cf5360';
      const popup='<div class="vehicle-popup"><strong>Linka '+esc(vehicle.route)+'</strong>' +
        (vehicle.headsign?'<span>Směr '+esc(vehicle.headsign)+'</span>':'') +
        (vehicle.agency?'<span>'+esc(vehicle.agency)+'</span>':'') +
        '<span>'+(delay===null?'Zpoždění není k dispozici':delay>0?'Zpoždění +'+delay+' min':delay<0?'Předjetí '+Math.abs(delay)+' min':'Včas')+'</span>' +
        (vehicle.registration?'<span>Vozidlo '+esc(String(vehicle.registration))+'</span>':'') +
        (vehicle.nextStop?'<span>Další zastávka: '+esc(vehicle.nextStop)+'</span>':'')+
        (vehicle.timestamp?'<small>Poslední hlášení '+esc(new Intl.DateTimeFormat('cs-CZ',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(vehicle.timestamp)))+'</small>':'')+
        '</div>';
      window.L.circleMarker([vehicle.lat,vehicle.lon],{
        radius:7,color:'#ffffff',weight:2,fillColor:fill,fillOpacity:.95
      }).bindPopup(popup).addTo(state.vehicleLayer);
    }
    $('vehicleMapCount').textContent=visible.length+' autobusů na mapě';
  }

  function initVehicleMap() {
    const keyInput=$('vehicleApiKey');
    if (!keyInput) return;
    state.vehicleKey=loadVehicleApiKey();
    keyInput.value=state.vehicleKey;
    if (!window.L) {
      setVehicleMapStatus('Mapovou knihovnu se nepodařilo načíst. Zkontroluj připojení.',true);
      return;
    }
    state.vehicleMap=window.L.map('vehicleMap',{scrollWheelZoom:false}).setView([49.8,15.5],8);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
      maxZoom:19,attribution:'&copy; OpenStreetMap contributors'
    }).addTo(state.vehicleMap);
    state.vehicleLayer=window.L.featureGroup().addTo(state.vehicleMap);
    setTimeout(()=>state.vehicleMap?.invalidateSize(),250);
    if (state.vehicleKey) {
      setVehicleMapStatus('Připravuji načtení aktuálních poloh…');
      loadVehiclePositions(false);
      setVehicleAutoRefresh($('vehicleAutoRefresh').checked);
    } else {
      setVehicleMapStatus('Pro skutečné polohy autobusů PID vlož bezplatný Golemio API klíč.');
    }
  }

  async function loadVehiclePositions(manual=false) {
    if (state.vehicleMapBusy) return;
    const key=state.vehicleKey || loadVehicleApiKey();
    if (!key) {
      setVehicleMapStatus('Nejdřív vlož Golemio API klíč. Je uložený pouze v tomto prohlížeči.',true);
      return;
    }
    if (!state.vehicleMap) initVehicleMap();
    if (!state.vehicleMap) return;
    state.vehicleMapBusy=true;
    $('refreshVehicleMap').disabled=true;
    setVehicleMapStatus('Načítám skutečné GPS polohy autobusů PID…');
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),15000);
    try {
      const url=new URL('https://api.golemio.cz/v2/vehiclepositions');
      url.searchParams.set('limit','10000');
      url.searchParams.set('offset','0');
      url.searchParams.set('includePositions','true');
      const response=await fetch(url.toString(),{
        method:'GET',headers:{'X-Access-Token':key,Accept:'application/json'},signal:controller.signal
      });
      if (response.status===401 || response.status===403) throw new Error('Golemio klíč není platný nebo nemá přístup k polohám vozidel.');
      if (!response.ok) throw new Error('Golemio vrátilo chybu HTTP '+response.status+'.');
      const data=await response.json();
      const raw=Array.isArray(data)?data:(data.features || []);
      state.vehicleFeatures=raw.map(normalizeVehicleFeature).filter(Boolean);
      renderVehicleMarkers();
      const now=new Date();
      const time=new Intl.DateTimeFormat('cs-CZ',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(now);
      setVehicleMapStatus('Aktualizováno '+time+' · skutečné polohy z dat PID.');
      if (!state.vehicleMapDidFit && state.vehicleFeatures.length) {
        if (state.userLocation) state.vehicleMap.setView([state.userLocation.lat,state.userLocation.lon],12);
        else {
          const points=state.vehicleFeatures.map(item=>[item.lat,item.lon]);
          state.vehicleMap.fitBounds(points,{padding:[22,22],maxZoom:11});
        }
        state.vehicleMapDidFit=true;
      }
    } catch(error) {
      const message = error.name==='AbortError' ? 'Golemio neodpovědělo včas. Zkus obnovu znovu.' : error.message || 'Polohy vozidel se nepodařilo načíst.';
      setVehicleMapStatus(message,true);
      if (message.includes('API klíč') || message.includes('Golemio klíč')) {
        $('vehicleAutoRefresh').checked=false;
        setVehicleAutoRefresh(false);
      }
    } finally {
      clearTimeout(timeout);
      state.vehicleMapBusy=false;
      $('refreshVehicleMap').disabled=false;
    }
  }

  function setVehicleAutoRefresh(enabled) {
    clearInterval(state.vehicleRefreshTimer);
    state.vehicleRefreshTimer=null;
    if (enabled && state.vehicleKey) {
      state.vehicleRefreshTimer=setInterval(()=>{
        if (document.visibilityState==='visible') loadVehiclePositions(false);
      },30000);
    }
  }

  function wireVehicleMap() {
    $('vehicleKeyForm').addEventListener('submit',event=>{
      event.preventDefault();
      const value=$('vehicleApiKey').value.trim();
      if (!value) {
        state.vehicleKey='';
        saveVehicleApiKey('');
        setVehicleAutoRefresh(false);
        setVehicleMapStatus('Klíč byl odstraněn. Pro aktivaci mapy vlož platný Golemio API klíč.',true);
        return;
      }
      if (!saveVehicleApiKey(value)) {
        setVehicleMapStatus('Prohlížeč nedovolil uložit klíč. Zkus jiné nastavení soukromí.',true);
        return;
      }
      state.vehicleKey=value;
      state.vehicleMapDidFit=false;
      loadVehiclePositions(true);
      setVehicleAutoRefresh($('vehicleAutoRefresh').checked);
    });
    $('refreshVehicleMap').addEventListener('click',()=>loadVehiclePositions(true));
    $('vehicleAutoRefresh').addEventListener('change',event=>setVehicleAutoRefresh(event.target.checked));
    $('vehicleLineFilter').addEventListener('input',renderVehicleMarkers);
    $('clearVehicleKey').addEventListener('click',()=>{
      $('vehicleApiKey').value='';
      state.vehicleKey='';
      saveVehicleApiKey('');
      setVehicleAutoRefresh(false);
      state.vehicleFeatures=[];
      renderVehicleMarkers();
      setVehicleMapStatus('API klíč byl z tohoto zařízení odstraněn.');
    });
  }

  function init() {
    updateSuggestedTime(true);
    $('dateTime').addEventListener('input', () => {
      state.timeTouched = true;
      updateSuggestedTime(false);
    });
    $('setCurrentTimeButton').addEventListener('click', resetToCurrentTime);
    setInterval(() => updateSuggestedTime(false), 30000);
    setInterval(updateDepartureCountdowns, 15000);
    wireAutocomplete('from');
    wireAutocomplete('to');
    renderRecentPlaces();
    $('recentPlaces').addEventListener('click',event=>{
      const button=event.target.closest('[data-recent-place-index]');
      if (!button) return;
      const place=readRecentPlaces()[Number(button.dataset.recentPlaceIndex)];
      if (place) {
        const which=state.activePlaceField || 'from';
        choosePlace(which,place);
        $(which+'Input').focus();
      }
    });
    initVehicleMap();
    wireVehicleMap();
    $('swapButton').addEventListener('click', swapPlaces);
    $('plannerForm').addEventListener('submit', handleSearch);
    const reorderResults = () => {
      if (state.results.length) {
        state.results = Core.sortItineraries(state.results, $('avoidRisk').checked ? 'reliable' : $('sortBy').value, state.lastParams?.minTransferTime || 6);
        state.expanded.clear(); renderResults(state.results, state.lastBroadened, state.lastRawData || {});
      }
    };
    $('sortBy').addEventListener('change', reorderResults);
    $('avoidRisk').addEventListener('change', reorderResults);
    ['filterTrain', 'filterBus', 'filterCity'].forEach(id => {
      $(id).addEventListener('change', () => {
        if (state.lastSearch) renderResults(state.results, state.lastBroadened, state.lastRawData || {});
      });
    });
    $('refreshLiveButton').addEventListener('click', () => refreshLiveData(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.lastSearch && state.lastUpdatedAt &&
          Date.now() - state.lastUpdatedAt.getTime() > 180000) refreshLiveData(false);
      if (document.visibilityState === 'visible' && state.vehicleKey && $('vehicleAutoRefresh').checked) loadVehiclePositions(false);
    });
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
