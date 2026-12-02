(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const app = $('#app'), nav = $('nav');
  let auth = localStorage.getItem('splay.authKey'), addons = [], selected = null, selectedVideo = null;
  const addonHealth = new Map();
  const historyKey = 'splay.history';
  const favoritesKey = 'splay.favorites';
  const subtitleLanguagesKey = 'splay.subtitleLanguages';
  const catalogVisibilityKey = 'splay.catalogVisibility';
  const progressKey = id => 'splay.progress:' + String(id);
  let nextEpisodeTimer = null, nextEpisodeInterval = null, subtitleObjectUrls = [];
  let browseView = () => home();
  let searchState = { query: '', type: 'all', addon: 'all' };
  const readHistory = () => { try { const value = JSON.parse(localStorage.getItem(historyKey) || '[]'); return Array.isArray(value) ? value.slice(0, 8) : []; } catch (_) { return []; } };
  const readFavorites = () => { try { const value = JSON.parse(localStorage.getItem(favoritesKey) || '[]'); return Array.isArray(value) ? value.slice(0, 50) : []; } catch (_) { return []; } };
  const readSubtitleLanguages = () => {
    try {
      const value = localStorage.getItem(subtitleLanguagesKey);
      if (value === null) return null;
      const languages = JSON.parse(value);
      return Array.isArray(languages) ? languages.filter(language => typeof language === 'string') : null;
    } catch (_) { return null; }
  };
  const isFavorite = item => readFavorites().some(value => value.id === item.id);
  const catalogKey = (addon, catalog) => JSON.stringify([addonKey(addon), catalog.type, catalog.id]);
  const readCatalogVisibility = () => {
    try {
      const value = localStorage.getItem(catalogVisibilityKey);
      if (value === null) return null;
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter(key => typeof key === 'string') : null;
    } catch (_) { return null; }
  };
  const catalogVisible = (addon, catalog) => {
    const visible = readCatalogVisibility();
    return visible === null || visible.includes(catalogKey(addon, catalog));
  };
  const toggleFavorite = item => {
    const favorites = readFavorites();
    const updated = isFavorite(item)
      ? favorites.filter(value => value.id !== item.id)
      : [{ id: item.id, type: item.type || 'movie', name: item.name, poster: item.poster || '' }, ...favorites].slice(0, 50);
    localStorage.setItem(favoritesKey, JSON.stringify(updated));
  };
  const addToHistory = (item, series) => {
    if (!item || !item.id || !item.name) return;
    const episode = series && typeFor(item) === 'series';
    const entry = episode
      ? {
          id: item.id,
          episodeId: item.id,
          seriesId: series.id,
          seriesName: series.name,
          type: 'series',
          name: [series.name, item.season && `S${String(item.season).padStart(2, '0')}E${String(item.episode || 0).padStart(2, '0')}`, item.title || item.name].filter(Boolean).join(' · '),
          poster: item.poster || series.poster || '',
          season: Number(item.season) || 0,
          episode: Number(item.episode) || 0,
          updatedAt: Date.now()
        }
      : { id: item.id, type: item.type || 'movie', name: item.name, poster: item.poster || '', updatedAt: Date.now() };
    localStorage.setItem(historyKey, JSON.stringify([entry, ...readHistory().filter(value => value.id !== entry.id)].slice(0, 8)));
  };
  const readProgress = id => Number(localStorage.getItem(progressKey(id)) || 0) || 0;
  const durationKey = id => 'splay.duration:' + String(id);
  const saveDuration = (id, seconds) => { if (id && Number.isFinite(seconds) && seconds > 0) localStorage.setItem(durationKey(id), String(Math.round(seconds))); };
  const progressFraction = id => {
    const duration = Number(localStorage.getItem(durationKey(id)) || 0), position = readProgress(id);
    return duration > 0 && position > 15 ? Math.min(1, position / duration) : 0;
  };
  const progressBar = fraction => { const bar = document.createElement('i'); bar.className = 'progress'; const fill = document.createElement('b'); fill.style.width = Math.round(fraction * 100) + '%'; bar.append(fill); return bar; };
  const skeletons = count => Array.from({ length: count || 7 }, () => '<div class="skeleton" aria-hidden="true"></div>').join('');
  const isWatched = id => localStorage.getItem('splay.watched:' + id) === '1';
  const saveProgress = (id, seconds) => { if (id && Number.isFinite(seconds)) localStorage.setItem(progressKey(id), String(Math.max(0, seconds))); };
  const clearNextEpisodeCountdown = () => {
    clearTimeout(nextEpisodeTimer);
    clearInterval(nextEpisodeInterval);
    nextEpisodeTimer = null;
    nextEpisodeInterval = null;
  };
  const formatTime = seconds => {
    const value = Math.max(0, Math.floor(seconds));
    return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  };
  const prefs = () => Object.assign({ maxHeight: 2160, allowHdr: true, preferHdr: false, preferHevc: false, autoPlay: true }, JSON.parse(localStorage.getItem('splay.preferences') || '{}'));
  const savePrefs = value => localStorage.setItem('splay.preferences', JSON.stringify(value));
  const e = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const image = (meta, kind) => SplayApi.normalizeUrl(SplayApi.image(meta[kind] || (kind === 'poster' ? meta.poster || meta.imdb_id : meta.imdb_id), kind));
  let savedFocus = null, pendingFocus = null, inDetails = false;
  const snapshotFocus = () => {
    const el = document.activeElement;
    if (!el || !el.classList.contains('card')) return null;
    return { label: el.textContent.trim(), row: el.parentElement && el.parentElement.id, scrollY: window.scrollY };
  };
  const restoreFocus = () => {
    if (!pendingFocus) return false;
    const match = $$('.card', app).find(card => card.textContent.trim() === pendingFocus.label && (card.parentElement.id || '') === (pendingFocus.row || ''));
    if (!match) return false;
    match.focus({ preventScroll: true });
    match.scrollIntoView({ block: 'center', inline: 'center' });
    pendingFocus = null;
    return true;
  };
  const goBack = () => { inDetails = false; pendingFocus = savedFocus; savedFocus = null; browseView(); };
  const show = html => { clearNextEpisodeCountdown(); document.body.classList.remove('player-fullscreen'); app.innerHTML = html; setTimeout(() => { if (restoreFocus()) return; const first = $('.card,button,input,select', app) || $('button', nav); if (first) first.focus(); }, 50); };
  const safe = async work => { try { $('#status').textContent = 'Loading…'; await work(); } catch (error) { app.insertAdjacentHTML('afterbegin', `<p class="error">${e(error.message)}</p>`); } finally { $('#status').textContent = ''; } };
  const typeFor = item => item.type === 'series' ? 'series' : 'movie';
  const directAddons = (type, id) => addons.filter(addon => SplayApi.supports(addon, 'stream', type, id));
  const addonKey = addon => addon.manifest.id || addon.manifest.name || addon.transportUrl;
  async function trackedAddonRequest(addon, resource, label, request) {
    const key = JSON.stringify([addonKey(addon), resource, label]);
    const record = addonHealth.get(key) || { addonId: addonKey(addon), addon: addon.manifest.name || addon.transportUrl, resource, label };
    record.state = 'checking';
    record.message = '';
    record.retry = () => trackedAddonRequest(addon, resource, label, request);
    record.checkedAt = Date.now();
    addonHealth.set(key, record);
    try {
      const result = await request();
      record.state = 'available';
      return result;
    } catch (error) {
      record.state = 'failed';
      record.message = error && error.message ? error.message : 'Request failed.';
      throw error;
    }
  }
  const homeSectionsMarkup = () => {
    const continuing = readHistory().filter(item => readProgress(item.episodeId || item.id) > 15);
    const favorites = readFavorites();
    return `${continuing.length ? '<section><h2>Continue watching</h2><div id="history" class="cards"></div></section>' : ''}${favorites.length ? '<section><h2>Favorites</h2><div id="favorites" class="cards"></div></section>' : ''}<section class="discovery-row"><h2>New Bollywood movies</h2><div id="bollywood-movies" class="cards">${skeletons()}</div></section><section class="discovery-row"><h2>New Bollywood series</h2><div id="bollywood-series" class="cards">${skeletons()}</div></section>`;
  };
  function showHomeSections() {
    const box = $('#history');
    if (box) cards(box, readHistory().filter(item => readProgress(item.episodeId || item.id) > 15));
    const favoriteBox = $('#favorites');
    if (favoriteBox) cards(favoriteBox, readFavorites());
  }

  const MAX_ROW_ITEMS = 30;
  function cards(box, items) {
    const fragment = document.createDocumentFragment();
    items.slice(0, MAX_ROW_ITEMS).forEach(meta => {
      const card = $('#card').content.firstElementChild.cloneNode(true), poster = $('img', card);
      poster.loading = 'lazy'; poster.decoding = 'async'; poster.src = image(meta, 'poster'); poster.alt = meta.name || ''; $('span', card).textContent = meta.name || meta.id;
      card.onclick = () => details(meta, false, meta.episodeId); card.meta = meta;
      const fraction = progressFraction(meta.episodeId || meta.id);
      if (fraction) card.append(progressBar(fraction));
      fragment.append(card);
    });
    box.append(fragment);
    restoreFocus();
  }
  function rows() {
    return addons.flatMap(addon => (addon.manifest.catalogs || []).filter(catalog => catalog.type && catalog.id && catalogVisible(addon, catalog)).slice(0, 3).map(catalog => ({ addon, catalog }))).slice(0, 10);
  }
  async function loadBollywoodRow(type) {
    const target = $(`#bollywood-${type === 'movie' ? 'movies' : 'series'}`);
    if (!target) return;
    const catalogues = addons.flatMap(addon => (addon.manifest.catalogs || [])
      .filter(catalog => catalog.type === type && catalog.id && catalogVisible(addon, catalog)
        && (catalog.extra || catalog.extraSupported || []).some(extra => (extra.name || extra) === 'search'))
      .map(catalog => ({ addon, catalog }))).slice(0, 4);
    if (!catalogues.length) {
      target.textContent = `No visible ${type} catalogues support search. Enable a catalogue in Add-ons or install one in Stremio.`;
      return;
    }
    const queries = ['Bollywood', 'Hindi', 'Indian'];
    const results = await Promise.all(catalogues.flatMap(item => queries.map(async query => {
      try {
        return await trackedAddonRequest(item.addon, 'catalog', `${item.catalog.name || item.catalog.id} search: ${query}`,
          () => SplayApi.catalog(item.addon, type, item.catalog.id, { search: query }));
      } catch (_) {
        return [];
      }
    })));
    if (!target.isConnected) return;
    const unique = new Map();
    results.flat().filter(meta => meta && meta.id).forEach(meta => {
      if (!unique.has(meta.id)) unique.set(meta.id, Object.assign({}, meta, { type: meta.type || type }));
    });
    const recent = SplayApi.sortRecent([...unique.values()]);
    target.innerHTML = '';
    if (recent.length) cards(target, recent);
    else target.textContent = `No Bollywood, Hindi, or Indian ${type === 'movie' ? 'movies' : 'series'} found in your search-enabled catalogues.`;
  }
  async function link() {
    show('<section class="center"><h1>Link your Stremio account</h1><p>Splay uses Stremio’s TV linking page. Your Stremio password is never entered or stored on this TV.</p><button id="link">Create link code</button><div id="code"></div></section>');
    $('#link').onclick = () => safe(async () => {
      const link = await SplayApi.createLink();
      $('#code').innerHTML = `<h2>${e(link.code)}</h2><p>Open ${e(link.url)} on your phone, approve this code, then select Check connection.</p><button id="check">Check connection</button>`;
      $('#check').onclick = () => safe(async () => { const key = await SplayApi.readLink(link.code); if (!key) throw Error('Still waiting for approval.'); auth = key; localStorage.setItem('splay.authKey', key); await load(); home(); });
    });
  }
  async function load() { addons = (await SplayApi.addons(auth)).filter(addon => addon.manifest); nav.classList.remove('hidden'); }
  async function home() {
    show(`<section id="hero" class="hero"><div><p class="eyebrow">SPLAY</p><h1>Loading your Stremio home…</h1></div></section><div id="rows"><section><h2>&nbsp;</h2><div class="cards">${skeletons()}</div></section></div>`);
    await safe(async () => {
      const result = await Promise.all(rows().map(async item => Object.assign({}, item, {
        metas: await trackedAddonRequest(item.addon, 'catalog', item.catalog.name || item.catalog.id,
          () => SplayApi.catalog(item.addon, item.catalog.type, item.catalog.id)).catch(() => [])
      })));
      const first = result.flatMap(item => item.metas)[0]; if (first) paintHero(first);
      let heroTimer = null;
      app.onfocusin = event => {
        const card = event.target.closest && event.target.closest('.card');
        if (!card || !card.meta || !$('#hero')) return;
        clearTimeout(heroTimer);
        heroTimer = setTimeout(() => { if (card.isConnected && card.meta !== heroItem) paintHero(card.meta); }, 450);
      };
      const box = $('#rows'); box.innerHTML = homeSectionsMarkup() + result.map((item, index) => `<section><h2>${e(item.catalog.name || item.catalog.id)} <small>${e(item.addon.manifest.name)}</small></h2><div class="cards" id="row-${index}"></div></section>`).join('');
      showHomeSections();
      result.forEach((item, index) => cards($(`#row-${index}`), item.metas));
      loadBollywoodRow('movie');
      loadBollywoodRow('series');
    });
  }
  let heroItem = null, heroToken = 0;
  const heroMetaCache = new Map();
  async function paintHero(item) {
    const hero = $('#hero'); if (!hero) return;
    heroItem = item;
    const token = ++heroToken, metaId = item.seriesId || item.id;
    if (!heroMetaCache.has(metaId)) heroMetaCache.set(metaId, await SplayApi.meta(addons, typeFor(item), metaId).catch(() => null) || item);
    if (token !== heroToken || !hero.isConnected) return;
    const meta = heroMetaCache.get(metaId);
    const backdrop = image(meta, 'background');
    hero.style.backgroundImage = backdrop ? `linear-gradient(90deg,rgba(7,12,20,.96),rgba(7,12,20,.25)),url("${backdrop}")` : '';
    hero.innerHTML = `<div>${meta.logo ? `<img class="title-logo" src="${e(meta.logo)}" alt="${e(meta.name)}">` : '<p class="eyebrow">SPLAY FEATURED</p>'}<h1>${e(meta.name || item.name)}</h1><p>${e([meta.year, (meta.genres || []).slice(0, 2).join(' · '), meta.imdbRating && 'IMDb ' + meta.imdbRating].filter(Boolean).join('  ·  '))}</p><p class="hero-copy">${e(meta.description || '')}</p><button id="hero-play">Play best source</button><button class="quiet" id="hero-info">More info</button></div>`;
    $('#hero-play').onclick = () => details(item, true); $('#hero-info').onclick = () => details(item);
  }
  function search() {
    const addonOptions = addons.filter(addon => (addon.manifest.catalogs || []).some(catalog => catalogVisible(addon, catalog)))
      .map(addon => `<option value="${e(addonKey(addon))}">${e(addon.manifest.name || addon.transportUrl)}</option>`).join('');
    show(`<h1>Search</h1><form id="search" class="search-form"><input id="search-query" placeholder="Title" autocomplete="off"><select id="search-type" aria-label="Media type"><option value="all">Movies and series</option><option value="movie">Movies</option><option value="series">Series</option></select><select id="search-addon" aria-label="Search catalogue"><option value="all">All catalogues</option>${addonOptions}</select><button>Search</button></form><div id="result" class="cards"></div>`);
    const recentKey = 'splay.recentSearches';
    const readRecent = () => { try { const value = JSON.parse(localStorage.getItem(recentKey) || '[]'); return Array.isArray(value) ? value : []; } catch (_) { return []; } };
    const input = $('#search-query');
    const submitSearch = () => $('#search').onsubmit({ preventDefault() {} });
    const keyButton = (label, action, quiet) => `<button type="button" class="key${quiet ? ' quiet' : ''}" data-key="${e(action)}">${e(label)}</button>`;
    $('#search').insertAdjacentHTML('afterend', `<div id="recent" class="recent"></div><div id="osk" class="osk" role="group" aria-label="On-screen keyboard">${SplayFocus.keyboardRows.map(row => `<div class="osk-row">${row.split('').map(char => keyButton(char, char)).join('')}</div>`).join('')}<div class="osk-row osk-actions">${keyButton('Space', ' ', true)}${keyButton('⌫ Delete', 'delete', true)}${keyButton('Clear', 'clear', true)}${keyButton('Search', 'search')}</div></div>`);
    const renderRecent = () => {
      const box = $('#recent'), items = readRecent();
      box.innerHTML = items.length ? '<span>Recent:</span>' + items.map(item => `<button type="button" class="chip quiet">${e(item)}</button>`).join('') : '';
      $$('.chip', box).forEach(chip => { chip.onclick = () => { input.value = chip.textContent; submitSearch(); }; });
    };
    renderRecent();
    $('#osk').onclick = event => {
      const key = event.target.dataset && event.target.dataset.key;
      if (key === undefined) return;
      if (key === 'delete') input.value = input.value.slice(0, -1);
      else if (key === 'clear') input.value = '';
      else if (key === 'search') submitSearch();
      else input.value += key;
    };
    $('#search-query').value = searchState.query;
    $('#search-type').value = searchState.type;
    $('#search-addon').value = searchState.addon;
    $('#search').onsubmit = event => { event.preventDefault(); safe(async () => {
      const query = $('#search-query').value.trim();
      searchState = { query, type: $('#search-type').value, addon: $('#search-addon').value };
      if (!query) return;
      localStorage.setItem(recentKey, JSON.stringify(SplayFocus.addRecent(readRecent(), query, 6)));
      renderRecent();
      const searchable = addons.flatMap(addon => (addon.manifest.catalogs || [])
        .filter(catalog => catalog.type && catalog.id && catalogVisible(addon, catalog)
          && (searchState.type === 'all' || catalog.type === searchState.type)
          && (searchState.addon === 'all' || addonKey(addon) === searchState.addon)
          && (catalog.extra || catalog.extraSupported || []).some(extra => (extra.name || extra) === 'search'))
        .map(catalog => ({ addon, catalog })));
      const box = $('#result');
      box.innerHTML = '';
      if (!searchable.length) {
        box.textContent = 'No visible catalogues match these search filters. Enable catalogues in Add-ons or install a search-enabled catalogue in Stremio.';
        return;
      }
      const results = await Promise.all(searchable.map(async item => {
        try {
          return {
            metas: await trackedAddonRequest(item.addon, 'catalog', `${item.catalog.name || item.catalog.id} search`,
              () => SplayApi.catalog(item.addon, item.catalog.type, item.catalog.id, { search: query })),
            failed: false
          };
        } catch (_) {
          return { metas: [], failed: true };
        }
      }));
      const unique = new Map();
      results.flatMap(result => result.metas).filter(meta => meta && meta.id).forEach(meta => {
        if (!unique.has(meta.id)) unique.set(meta.id, meta);
      });
      cards(box, [...unique.values()]);
      if (!box.children.length) box.textContent = results.length && results.every(result => result.failed)
        ? 'Search failed for all search-enabled add-ons. Check your connection and add-on availability.'
        : `No results found for “${query}”.`;
    }); };
    if (searchState.query) $('#search').onsubmit({ preventDefault() {} });
  }
  async function details(item, playImmediately, episodeId) {
    const target = item.seriesId
      ? Object.assign({}, item, { id: item.seriesId, name: item.seriesName || item.name, episodeId: episodeId || item.episodeId || item.id })
      : item;
    selected = target; selectedVideo = target;
    if (!inDetails) { savedFocus = snapshotFocus(); inDetails = true; }
    pendingFocus = null;
    show('<p>Loading title details…</p>');
    const meta = await SplayApi.meta(addons, typeFor(target), target.id).catch(() => null) || target;
    selected = Object.assign({}, target, meta);
    selectedVideo = selected;
    renderDetails(playImmediately, target.episodeId);
  }
  function renderDetails(playImmediately, episodeId, restoreEpisodeFocus) {
    const meta = selected, backdrop = image(meta, 'background'), poster = image(meta, 'poster');
    show(`<section class="detail" style="--backdrop:url('${e(backdrop)}')"><img src="${e(poster)}" alt=""><div><button class="back">← Back</button> <button class="quiet" id="favorite">${isFavorite(meta) ? 'Remove from favorites' : 'Add to favorites'}</button>${meta.logo ? `<img class="detail-logo" src="${e(meta.logo)}" alt="${e(meta.name)}">` : ''}<div class="detail-actions"><button id="best">Play best source</button> <button class="quiet" id="sources">Choose source</button></div><h1>${e(meta.name)}</h1><p>${e([meta.year, (meta.genres || []).join(', '), meta.imdbRating && 'IMDb ' + meta.imdbRating].filter(Boolean).join(' · '))}</p><p>${e(meta.description || 'No description provided.')}</p><div id="episodes"></div></div></section>`);
    $('.back').onclick = goBack;
    $('#favorite').onclick = () => {
      toggleFavorite(meta);
      $('#favorite').textContent = isFavorite(meta) ? 'Remove from favorites' : 'Add to favorites';
    };
    const videos = (meta.videos || []).filter(video => video.id);
    if (videos.length) {
      const box = $('#episodes');
      const seasons = [...new Set(videos.map(video => Number(video.season) || 0))].sort((a, b) => a - b);
      const currentVideo = videos.find(video => video.id === (episodeId || selectedVideo.id)) || videos[0];
      selectedVideo = Object.assign({}, currentVideo, { type: 'series', poster: currentVideo.thumbnail || meta.poster, background: meta.background, name: currentVideo.title || meta.name });
      box.innerHTML = `<h2>Season</h2><div class="season-picker" role="group" aria-label="Choose a season">${seasons.map(season => `<button type="button" class="season${season === (Number(currentVideo.season) || 0) ? ' selected' : ''}" data-season="${season}">${season ? `Season ${season}` : 'Specials'}</button>`).join('')}</div><h2>Episodes</h2><div class="episodes" id="episode-list"></div>`;
      const seasonButtons = $$('.season', box);
      const renderEpisodes = season => {
        const list = $('#episode-list', box), seasonVideos = videos.filter(video => (Number(video.season) || 0) === Number(season));
        list.innerHTML = '';
        if (!seasonVideos.some(video => video.id === selectedVideo.id)) {
          const first = seasonVideos[0];
          selectedVideo = Object.assign({}, first, { type: 'series', poster: first.thumbnail || meta.poster, background: meta.background, name: first.title || meta.name });
        }
        seasonVideos.forEach(video => {
          const button = document.createElement('button');
          button.className = 'episode' + (video.id === selectedVideo.id ? ' selected' : '');
          const label = document.createElement('span');
          if (video.thumbnail) { const thumb = document.createElement('img'); thumb.alt = ''; thumb.loading = 'lazy'; thumb.src = SplayApi.normalizeUrl(video.thumbnail); button.append(thumb); }
          button.append(label);
          label.textContent = [[video.season && 'S' + String(video.season).padStart(2, '0'), video.episode && 'E' + String(video.episode).padStart(2, '0')].filter(Boolean).join(''), video.title || video.name].filter(Boolean).join(' · ') || video.id;
          const watched = progressFraction(video.id);
          if (watched) button.append(progressBar(watched));
          button.onclick = () => {
            selectedVideo = Object.assign({}, video, { type: 'series', poster: video.thumbnail || meta.poster, background: meta.background, name: video.title || meta.name });
            $$('.episode', list).forEach(value => value.classList.remove('selected'));
            button.classList.add('selected');
          };
          list.append(button);
        });
      };
      seasonButtons.forEach(button => {
        button.onclick = () => {
          seasonButtons.forEach(value => value.classList.toggle('selected', value === button));
          renderEpisodes(button.dataset.season);
        };
      });
      renderEpisodes(Number(currentVideo.season) || 0);
    }
    $('#best').onclick = () => streams(selectedVideo, true); $('#sources').onclick = () => streams(selectedVideo, false);
    if (restoreEpisodeFocus) setTimeout(() => { const episode = $('.episode.selected'); if (episode) episode.focus(); }, 0);
    if (playImmediately) streams(selectedVideo, true);
  }
  function $$(selector, root = document) { return [...root.querySelectorAll(selector)]; }
  const prefKey = kind => `splay.${kind}Pref:${selected && selected.id}`;
  const readPref = kind => { try { return JSON.parse(localStorage.getItem(prefKey(kind)) || 'null'); } catch (_) { return null; } };
  const writePref = (kind, value) => localStorage.setItem(prefKey(kind), JSON.stringify(value));
  const MIN_SOURCE_SECONDS = 300, MIN_START_WAIT_MS = 25000, MIN_STALL_MS = 20000;
  const stageOf = player => player.closest('.player-stage');
  const isFullscreen = () => !!$('.player-stage.player-full', app);
  const setFullscreen = (player, on) => {
    const stage = stageOf(player); if (!stage) return;
    stage.classList.toggle('player-full', on);
    document.body.classList.toggle('player-fullscreen', on);
    const label = $('#player-fs-btn small'); if (label) label.textContent = on ? 'Exit full screen' : 'Full screen';
    if (player.showOverlay) player.showOverlay();
  };
  let seekRepeat = 0, lastSeekAt = 0;
  function seekPlayer(player, direction) {
    if (!Number.isFinite(player.duration)) return;
    const now = Date.now();
    seekRepeat = now - lastSeekAt < 700 ? seekRepeat + 1 : 0;
    lastSeekAt = now;
    const step = SplayFocus.seekStep(seekRepeat);
    player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + (direction === 'left' ? -step : step)));
    const state = $('#player-state');
    if (state) state.textContent = (direction === 'left' ? '−' : '+') + step + 's';
    if (player.showOverlay) player.showOverlay();
  }
  function setupPlayerOverlay(player) {
    const overlay = $('#player-overlay'); if (!overlay) return;
    let timer = null;
    const update = () => {
      const duration = Number.isFinite(player.duration) ? player.duration : 0;
      $('#player-time').textContent = formatTime(player.currentTime || 0);
      $('#player-total').textContent = formatTime(duration);
      $('#player-fill').style.width = duration ? Math.min(100, player.currentTime / duration * 100) + '%' : '0%';
    };
    player.showOverlay = () => {
      update();
      overlay.classList.add('visible');
      clearTimeout(timer);
      const panel = $('#player-panel');
      if (!player.paused && !overlay.contains(document.activeElement) && !(panel && !panel.classList.contains('hidden'))) timer = setTimeout(() => overlay.classList.remove('visible'), 5000);
    };
    player.addEventListener('timeupdate', update);
    player.addEventListener('pause', () => { $('#player-state').textContent = '❚❚'; player.showOverlay(); });
    player.addEventListener('play', () => { $('#player-state').textContent = '▶'; player.showOverlay(); });
    player.addEventListener('loadedmetadata', update);
    overlay.addEventListener('focusin', () => player.showOverlay());
    const stage = stageOf(player), panel = $('#player-panel');
    setupEpisodeSwitcher(player);
    const closePanel = () => { panel.classList.add('hidden'); const icon = $('#player-icons .icon.active'); $$('#player-icons .icon').forEach(item => item.classList.remove('active')); if (icon) icon.focus(); player.showOverlay(); };
    stage.closePanel = closePanel;
    $$('#player-icons [data-panel]').forEach(button => {
      button.onclick = () => {
        const name = button.dataset.panel;
        $$('[data-section]', panel).forEach(section => section.classList.toggle('hidden', section.dataset.section !== name));
        $$('#player-icons .icon').forEach(item => item.classList.toggle('active', item === button));
        panel.classList.remove('hidden');
        const first = $('[data-section]:not(.hidden) button, [data-section]:not(.hidden) input', panel);
        if (first) first.focus();
        player.showOverlay();
      };
    });
    const speedBox = $('#speed-buttons');
    [0.5, 0.75, 1, 1.25, 1.5, 2].forEach(rate => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = rate + '×';
      button.className = rate === 1 ? 'selected' : 'quiet';
      button.onclick = () => { player.playbackRate = rate; $$('button', speedBox).forEach(item => item.className = item === button ? 'selected' : 'quiet'); };
      speedBox.append(button);
    });
    let sleepTimer = null;
    const sleepBox = $('#sleep-buttons');
    [['Off', 0], ['15 min', 15], ['30 min', 30], ['60 min', 60], ['90 min', 90]].forEach(([text, minutes]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = text;
      button.onclick = () => {
        clearTimeout(sleepTimer);
        $('#sleep-label').textContent = minutes ? 'in ' + text : 'Off';
        if (minutes) sleepTimer = setTimeout(() => { if (player.isConnected) { player.pause(); $('#playing').textContent = 'Sleep timer ended. Playback paused.'; } }, minutes * 60000);
      };
      sleepBox.append(button);
    });
    const cueStyle = document.createElement('style');
    document.head.append(cueStyle);
    const sizeBox = $('#sub-size-buttons'), sizes = { Small: 28, Medium: 38, Large: 52 };
    const applySize = px => { cueStyle.textContent = `video::cue{font-size:${px}px}`; localStorage.setItem('splay.subSize', px); $$('button', sizeBox).forEach(item => item.className = Number(item.dataset.px) === px ? 'selected' : 'quiet'); };
    Object.keys(sizes).forEach(name => { const button = document.createElement('button'); button.type = 'button'; button.textContent = name; button.dataset.px = sizes[name]; button.onclick = () => applySize(sizes[name]); sizeBox.append(button); });
    applySize(Number(localStorage.getItem('splay.subSize')) || 38);
    let delay = 0;
    const delayBox = $('#sub-delay-buttons');
    const shiftCues = amount => {
      const track = $('track[data-splay-subtitle]', player), cues = track && track.track && track.track.cues;
      if (!cues || !cues.length) return;
      for (let i = 0; i < cues.length; i += 1) { cues[i].startTime = Math.max(0, cues[i].startTime + amount); cues[i].endTime = Math.max(0.1, cues[i].endTime + amount); }
      delay += amount;
      $('#sub-delay-label').textContent = (delay >= 0 ? '+' : '') + delay.toFixed(1) + 's';
    };
    [['−1s', -1], ['−0.5s', -0.5], ['+0.5s', 0.5], ['+1s', 1]].forEach(([text, amount]) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'quiet'; button.textContent = text; button.onclick = () => shiftCues(amount); delayBox.append(button); });
    $('#player-skip-btn').onclick = () => { player.currentTime = Math.min((player.duration || Infinity) - 5, player.currentTime + 85); player.showOverlay(); };
    $('#player-fs-btn').onclick = () => { setFullscreen(player, !isFullscreen()); player.focus(); };
    player.onclick = () => { if (player.paused) player.play(); else player.pause(); };
    player.showOverlay();
    setFullscreen(player, true);
  }
  function setupEpisodeSwitcher(player) {
    if (typeFor(selectedVideo) !== 'series' || !Array.isArray(selected && selected.videos)) return;
    const episodes = SplayApi.orderEpisodes(selected.videos), currentIndex = episodes.findIndex(item => item.id === selectedVideo.id);
    if (currentIndex < 0) return;
    const play = episode => { saveProgress(selectedVideo.id, player.currentTime); selectedVideo = asEpisode(episode, selected); streams(selectedVideo, true, true); };
    const label = episode => [episode.season && 'S' + String(episode.season).padStart(2, '0'), episode.episode && 'E' + String(episode.episode).padStart(2, '0'), episode.title || episode.name].filter(Boolean).join(' · ') || episode.id;
    const icons = $('#player-icons'), panel = $('#player-panel');
    const add = (text, caption, handler, attributes) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'icon'; button.innerHTML = `${text}<small>${caption}</small>`; Object.assign(button.dataset, attributes || {}); button.onclick = handler; icons.insertBefore(button, $('#player-fs-btn')); };
    if (episodes[currentIndex - 1]) add('⏮', 'Previous', () => play(episodes[currentIndex - 1]));
    if (episodes[currentIndex + 1]) add('⏭', 'Next', () => play(episodes[currentIndex + 1]));
    add('☰', 'Episodes', function () {
      $$('[data-section]', panel).forEach(section => section.classList.toggle('hidden', section.dataset.section !== 'episodes'));
      $$('#player-icons .icon').forEach(item => item.classList.toggle('active', item === this));
      panel.classList.remove('hidden');
      const current = $('[data-section="episodes"] .selected, [data-section="episodes"] button', panel); if (current) current.focus();
      player.showOverlay();
    });
    const section = document.createElement('section');
    section.dataset.section = 'episodes';
    section.className = 'hidden';
    section.innerHTML = '<h2>Episodes</h2><div class="panel-buttons"></div>';
    const list = $('.panel-buttons', section);
    episodes.filter(item => (Number(item.season) || 0) === (Number(episodes[currentIndex].season) || 0)).forEach(episode => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = episode.id === selectedVideo.id ? 'selected' : 'quiet';
      button.textContent = (isWatched(episode.id) ? '✓ ' : '') + label(episode);
      button.onclick = () => { if (episode.id !== selectedVideo.id) play(episode); else $('#player-panel').classList.add('hidden'); };
      list.append(button);
    });
    panel.append(section);
  }
  function setupAudioTrackSelector(player) {
    const status = $('#audio-track-status'), select = $('#audio-track-select');
    let tracks;
    try { tracks = player.audioTracks; } catch (_) { tracks = null; }
    if (!tracks) {
      status.textContent = 'This TV player does not expose audio track selection. Choose a source with your preferred language.';
      select.disabled = true;
      return;
    }
    let defaultChecked = false, changingTracks = false;
    const refresh = () => {
      const count = Number(tracks.length) || 0;
      select.innerHTML = '';
      select.disabled = count === 0;
      if (!count) {
        status.textContent = 'No selectable audio tracks are exposed by this source or TV player.';
        return;
      }
      let activeIndex = -1, englishIndex = -1, savedIndex = -1;
      const savedAudio = readPref('audio');
      for (let index = 0; index < count; index += 1) {
        const track = tracks[index];
        const language = track.language || track.lang || '';
        const label = track.label || language || `Audio track ${index + 1}`;
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = `${label}${language && label !== language ? ` (${language})` : ''}`;
        select.append(option);
        if (track.enabled) activeIndex = index;
        if (englishIndex < 0 && SplayApi.audioLanguageCode(`${language} ${label}`) === 'eng') englishIndex = index;
        if (savedIndex < 0 && savedAudio && (SplayApi.audioLanguageCode(`${language} ${label}`) || label) === savedAudio) savedIndex = index;
      }
      if (!defaultChecked) {
        defaultChecked = true;
        const preferredIndex = savedIndex >= 0 ? savedIndex : englishIndex;
        if (preferredIndex >= 0) {
          const previous = [];
          for (let index = 0; index < count; index += 1) previous.push(Boolean(tracks[index].enabled));
          try {
            tracks[preferredIndex].enabled = true;
            for (let index = 0; index < count; index += 1) if (index !== preferredIndex) tracks[index].enabled = false;
            if (!tracks[preferredIndex].enabled) throw Error('Audio track selection is not supported.');
            activeIndex = preferredIndex;
            status.textContent = savedIndex >= 0 ? 'Your last audio choice for this title was applied.' : 'English audio selected automatically.';
          } catch (_) {
            previous.forEach((enabled, index) => {
              try { tracks[index].enabled = enabled; } catch (_) { /* preserve playback if track switching is unsupported */ }
            });
            status.textContent = 'English audio is available, but this TV could not switch tracks. Try the player controls or choose another source.';
          }
        } else {
          status.textContent = `${count} audio track${count === 1 ? '' : 's'} available. Choose your preferred track.`;
        }
      }
      select.value = String(activeIndex >= 0 ? activeIndex : 0);
      renderAudioButtons();
    };
    const renderAudioButtons = () => {
      const box = $('#audio-buttons'); if (!box) return;
      box.innerHTML = '';
      Array.from(select.options).forEach(option => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = option.value === select.value ? 'selected' : 'quiet';
        button.textContent = option.textContent;
        button.onclick = () => { select.value = option.value; select.onchange(); renderAudioButtons(); };
        box.append(button);
      });
    };
    select.onchange = () => {
      const chosenIndex = Number(select.value);
      if (!Number.isInteger(chosenIndex) || chosenIndex < 0 || chosenIndex >= tracks.length) return;
      const previous = [];
      for (let index = 0; index < tracks.length; index += 1) previous.push(Boolean(tracks[index].enabled));
      try {
        changingTracks = true;
        tracks[chosenIndex].enabled = true;
        for (let index = 0; index < tracks.length; index += 1) if (index !== chosenIndex) tracks[index].enabled = false;
        if (!tracks[chosenIndex].enabled) throw Error('Audio track selection is not supported.');
        const chosen = tracks[chosenIndex], chosenLabel = chosen.label || chosen.language || chosen.lang || '';
        writePref('audio', SplayApi.audioLanguageCode(`${chosen.language || chosen.lang || ''} ${chosenLabel}`) || chosenLabel);
        status.textContent = `${select.options[chosenIndex].textContent} selected.`;
      } catch (_) {
        previous.forEach((enabled, index) => {
          try { tracks[index].enabled = enabled; } catch (_) { /* preserve playback if track switching is unsupported */ }
        });
        refresh();
        status.textContent = 'This TV could not switch audio tracks. Playback will continue with the current track.';
      } finally {
        changingTracks = false;
      }
    };
    try {
      tracks.addEventListener('addtrack', refresh);
      tracks.addEventListener('removetrack', refresh);
      tracks.addEventListener('change', () => { if (!changingTracks) refresh(); });
    } catch (_) { /* event support is optional; metadata events still refresh the list */ }
    try {
      player.addEventListener('loadedmetadata', refresh);
      player.addEventListener('canplay', refresh);
    } catch (_) { /* audio controls are optional; leave video playback untouched */ }
    refresh();
  }
  function streamLabel(stream) {
    const info = stream.splay || SplayApi.details(stream), audioLanguages = { eng: 'English audio', hin: 'Hindi audio', pan: 'Punjabi audio' };
    const format = [info.height && info.height + 'p', info.hdr && 'HDR', info.hevc && 'HEVC', info.audio && 'surround audio', ...(info.audioLanguages || []).map(language => audioLanguages[language])].filter(Boolean).join(' · ');
    return [format, stream.name || stream.title || stream.filename || 'Direct stream'].filter(Boolean).join(' — ');
  }
  const asEpisode = (video, series) => Object.assign({}, video, {
    type: 'series',
    poster: video.thumbnail || series.poster,
    background: series.background,
    name: video.title || series.name
  });
  function nextEpisode(video) {
    if (typeFor(video) !== 'series' || !Array.isArray(selected && selected.videos)) return null;
    const episodes = SplayApi.orderEpisodes(selected.videos);
    const currentIndex = episodes.findIndex(item => item.id === video.id);
    return currentIndex >= 0 ? episodes[currentIndex + 1] || null : null;
  }
  function offerNextEpisode(episode) {
    show(`<section class="center"><h1>Episode finished</h1><p>Next up: ${e([episode.season && `Season ${episode.season}`, episode.episode && `Episode ${episode.episode}`, episode.title || episode.name].filter(Boolean).join(' · ') || selected.name)}</p><p id="next-countdown">Playing next episode in 10 seconds…</p><button id="play-next">Play next now</button> <button id="cancel-next" class="quiet">Cancel</button></section>`);
    let remaining = 10;
    const countdown = $('#next-countdown');
    $('#play-next').onclick = () => {
      clearNextEpisodeCountdown();
      selectedVideo = asEpisode(episode, selected);
      streams(selectedVideo, true, true);
    };
    $('#cancel-next').onclick = () => {
      clearNextEpisodeCountdown();
      renderDetails(false, selectedVideo.id, typeFor(selectedVideo) === 'series');
    };
    nextEpisodeInterval = setInterval(() => {
      remaining -= 1;
      if (countdown) countdown.textContent = `Playing next episode in ${remaining} seconds…`;
    }, 1000);
    nextEpisodeTimer = setTimeout(() => {
      clearNextEpisodeCountdown();
      selectedVideo = asEpisode(episode, selected);
      streams(selectedVideo, true, true);
    }, 10000);
  }
  const subtitleFormat = subtitle => {
    const format = String(subtitle.format || new URL(subtitle.url).pathname.split('.').pop()).toLowerCase();
    if (/srt|subrip/.test(format)) return 'srt';
    if (/vtt/.test(format)) return 'vtt';
    return format;
  };
  async function loadSubtitles(video, player) {
    const status = $('#subtitle-status');
    const box = $('#subtitle-options');
    const supported = addons.filter(addon => SplayApi.supports(addon, 'subtitles', typeFor(video), video.id));
    if (!supported.length) {
      status.textContent = 'No subtitle add-ons are available for this episode.';
      return;
    }
    const responses = await Promise.all(supported.map(async addon => {
      try {
        const subtitles = (await trackedAddonRequest(addon, 'subtitles', video.name || video.id,
          () => SplayApi.subtitles(addon, typeFor(video), video.id)))
          .map(subtitle => Object.assign({}, subtitle, { provider: addon.manifest.name }))
          .filter(subtitle => ['vtt', 'srt'].includes(subtitleFormat(subtitle)));
        return { subtitles, failed: false };
      } catch (_) {
        return { subtitles: [], failed: true };
      }
    }));
    if (!player.isConnected) return;
    const allSubtitles = [...new Map(responses.flatMap(result => result.subtitles).map(subtitle => [`${subtitle.url}|${subtitle.lang || ''}`, subtitle])).values()];
    const languages = [...new Set(allSubtitles.map(SplayApi.subtitleLanguage))].sort();
    const savedLanguages = readSubtitleLanguages();
    const subtitles = SplayApi.filterSubtitles(allSubtitles, savedLanguages);
    const tracks = [];
    const clearTracks = () => {
      tracks.forEach(track => track.remove());
      subtitleObjectUrls.forEach(url => URL.revokeObjectURL(url));
      subtitleObjectUrls = [];
    };
    const off = document.createElement('button');
    off.className = 'quiet subtitle-option selected';
    off.textContent = 'Subtitles off';
    off.onclick = () => {
      clearTracks();
      $$('.subtitle-option', box).forEach(button => button.classList.remove('selected'));
      off.classList.add('selected');
      status.textContent = 'Subtitles off.';
      writePref('subtitle', { off: true });
    };
    box.append(off);
    if (languages.length) {
      const filters = document.createElement('div');
      filters.className = 'subtitle-languages';
      const heading = document.createElement('p');
      heading.textContent = 'Show languages';
      filters.append(heading);
      languages.forEach(language => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = savedLanguages === null || savedLanguages.includes(language);
        checkbox.onchange = () => {
          const selected = $$('.subtitle-language', filters).filter(input => input.checked).map(input => input.value);
          localStorage.setItem(subtitleLanguagesKey, JSON.stringify(selected));
          clearTracks();
          $$('.subtitle-option', box).forEach(button => button.classList.remove('selected'));
          off.classList.add('selected');
          const filtered = SplayApi.filterSubtitles(allSubtitles, selected);
          $$('.subtitle-track', box).forEach(button => button.remove());
          if (!filtered.length) {
            status.textContent = 'No subtitles match your language preferences.';
            return;
          }
          addSubtitleButtons(filtered);
          status.textContent = `${filtered.length} subtitle track${filtered.length === 1 ? '' : 's'} available for your selected languages.`;
        };
        checkbox.className = 'subtitle-language';
        checkbox.value = language;
        label.append(checkbox, document.createTextNode(language));
        filters.append(label);
      });
      const reset = document.createElement('button');
      reset.className = 'quiet';
      reset.textContent = 'Show all languages';
      reset.onclick = () => {
        localStorage.removeItem(subtitleLanguagesKey);
        filters.querySelectorAll('.subtitle-language').forEach(input => { input.checked = true; });
        clearTracks();
        $$('.subtitle-option', box).forEach(button => button.classList.remove('selected'));
        off.classList.add('selected');
        $$('.subtitle-track', box).forEach(button => button.remove());
        addSubtitleButtons(allSubtitles);
        status.textContent = `${allSubtitles.length} subtitle track${allSubtitles.length === 1 ? '' : 's'} available.`;
      };
      filters.append(reset);
      box.append(filters);
    }
    function addSubtitleButtons(available) {
      available.forEach((subtitle, index) => {
        const language = subtitle.lang || subtitle.label || `Subtitle ${index + 1}`;
        const button = document.createElement('button');
        button.className = 'quiet subtitle-option subtitle-track';
        button.dataset.lang = SplayApi.subtitleLanguage(subtitle);
        button.textContent = `${language} · ${subtitle.provider}`;
        button.onclick = async () => {
          if (!player.isConnected) return;
          clearTracks();
          $$('.subtitle-option', box).forEach(value => value.classList.remove('selected'));
          button.classList.add('selected');
          status.textContent = `Loading ${language} subtitles…`;
          try {
            let source = subtitle.url;
            if (subtitleFormat(subtitle) === 'srt') {
              const response = await fetch(source);
              if (!response.ok) throw Error(`Subtitle request failed (${response.status}).`);
              const content = (await response.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
              source = URL.createObjectURL(new Blob([`WEBVTT\n\n${content}`], { type: 'text/vtt' }));
              subtitleObjectUrls.push(source);
            }
            const track = document.createElement('track');
            track.kind = 'subtitles';
            track.label = language;
            track.srclang = String(subtitle.lang || 'und').split('-')[0].slice(0, 3);
            track.src = source;
            track.default = true;
            track.dataset.splaySubtitle = 'true';
            track.onerror = () => {
              if (track.isConnected) status.textContent = `Could not load ${language} subtitles. Check the connection or choose another track.`;
            };
            player.append(track);
            tracks.push(track);
            track.track.mode = 'showing';
            status.textContent = `${language} subtitles selected.`;
            writePref('subtitle', { lang: button.dataset.lang });
          } catch (error) {
            status.textContent = `Could not load ${language} subtitles: ${error.message}`;
          }
        };
        box.append(button);
      });
    }
    if (subtitles.length) {
      addSubtitleButtons(subtitles);
      const savedSubtitle = readPref('subtitle');
      const autoButton = savedSubtitle && savedSubtitle.lang ? $$('.subtitle-track', box).find(button => button.dataset.lang === savedSubtitle.lang) : null;
      if (autoButton) setTimeout(() => autoButton.onclick && autoButton.onclick(), 0);
      status.textContent = `${subtitles.length} subtitle track${subtitles.length === 1 ? '' : 's'} available for your selected languages.${responses.some(result => result.failed) ? ' Some add-ons could not be reached.' : ''}`;
    } else {
      status.textContent = allSubtitles.length
        ? 'No subtitles match your language preferences. Change the language filter to show more.'
        : responses.every(result => result.failed)
        ? 'Subtitle lookup failed for all installed subtitle add-ons. Check your connection and add-on availability.'
        : 'No supported subtitles were returned by installed add-ons.';
    }
  }
  const deadUrls = new Set(), checkedUrls = new Set();
  // Best-effort: hosts that block cross-origin reads give no answer and are treated as alive.
  function precheckSources(queue, from) {
    queue.slice(from, from + 3).forEach(stream => {
      if (checkedUrls.has(stream.url) || typeof fetch !== 'function') return;
      checkedUrls.add(stream.url);
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => controller && controller.abort(), 8000);
      fetch(stream.url, { headers: { Range: 'bytes=0-0' }, signal: controller ? controller.signal : undefined })
        .then(response => { if (response.status >= 400) deadUrls.add(stream.url); if (response.body && response.body.cancel) response.body.cancel(); })
        .catch(() => {})
        .then(() => clearTimeout(timer));
    });
  }
  function nextLiveIndex(queue, from) {
    let index = from;
    while (index < queue.length - 1 && deadUrls.has(queue[index].url)) index += 1;
    return index;
  }
  const sourceSignature = stream => stream.infoHash || [stream.name, stream.title || stream.filename, stream.provider].filter(Boolean).join('|');
  const rememberedSource = id => { try { return JSON.parse(localStorage.getItem('splay.lastSource:' + id) || 'null'); } catch (_) { return null; } };
  const sourceMatches = (stream, saved) => !!saved && (stream.url === saved.url || (!!saved.sig && sourceSignature(stream) === saved.sig));
  async function streams(video, autoPlay, forceAutoPlay) {
    show(`<button class="back">← Back</button><h1>${e(autoPlay ? 'Finding best source…' : 'Choose a source')}</h1><div id="streams"></div>`);
    $('.back').onclick = () => renderDetails(false, selectedVideo.id, typeFor(selectedVideo) === 'series');
    await safe(async () => {
      const answers = await Promise.all(directAddons(typeFor(video), video.id).map(async addon => (await trackedAddonRequest(addon, 'stream', video.name || video.id,
        () => SplayApi.streams(addon, typeFor(video), video.id)).catch(() => [])).map(stream => Object.assign(stream, { provider: addon.manifest.name }))));
      let ordered = SplayApi.rankStreams(answers.flat(), prefs());
      const saved = rememberedSource(video.id), savedIndex = ordered.findIndex(stream => sourceMatches(stream, saved));
      if (savedIndex > 0) ordered = [ordered[savedIndex]].concat(ordered.slice(0, savedIndex), ordered.slice(savedIndex + 1));
      const rememberedFirst = savedIndex >= 0;
      if (!ordered.length) {
        const preferredLanguages = prefs().preferredAudioLanguages || [];
        const withoutLanguageFilter = SplayApi.rankStreams(answers.flat(), Object.assign({}, prefs(), { preferredAudioLanguages: [] }));
        if (preferredLanguages.length && withoutLanguageFilter.length) {
          throw Error('No sources matched your preferred audio languages. Change the audio language preferences in Settings or check another add-on.');
        }
        throw Error('No direct, TV-compatible stream was returned. Check your debrid add-on and source settings in Stremio.');
      }
      if (autoPlay && (forceAutoPlay || prefs().autoPlay)) return playQueue(ordered, 0);
      const box = $('#streams'); box.innerHTML = '<p>Direct sources are ranked for this TV. “Best match” follows your Settings.</p>';
      ordered.forEach((stream, index) => { const button = document.createElement('button'); button.className = 'stream'; button.innerHTML = `${index === 0 ? (rememberedFirst ? '<b>LAST WORKED</b> ' : '<b>BEST MATCH</b> ') : ''}${e(streamLabel(stream))}<small>${e(stream.provider || '')}</small>`; button.onclick = () => playQueue(ordered, index); box.append(button); });
    });
  }
  function playQueue(queue, index, startAt) {
    const id = selectedVideo.id || selected.id;
    subtitleObjectUrls.forEach(url => URL.revokeObjectURL(url));
    subtitleObjectUrls = [];
    if (startAt === undefined) {
      const saved = readProgress(id);
      if (saved > 15) {
        show(`<section class="center"><h1>Continue watching?</h1><p>Saved progress: ${e(formatTime(saved))}</p><button id="resume">Resume</button> <button id="start-over" class="quiet">Start over</button><p><button id="back" class="quiet">Choose a different source</button></p></section>`);
        $('#resume').onclick = () => playQueue(queue, index, saved);
        $('#start-over').onclick = () => { saveProgress(id, 0); playQueue(queue, index, 0); };
        $('#back').onclick = () => streams(selectedVideo, false);
        return;
      }
      startAt = 0;
    }
    const stream = queue[index], label = streamLabel(stream);
    addToHistory(selectedVideo, selected);
    show(`<button class="back">← Back</button><h1>${e(selectedVideo.name || selected.name)}</h1><p id="playing">Starting ${e(label)}…</p><div class="player-layout"><div class="player-main"><div class="player-stage"><video id="player" tabindex="0" autoplay src="${e(stream.url)}">This stream is not supported by the TV.</video><div id="player-overlay" class="player-overlay"><div id="player-state" class="player-state">❚❚</div><div class="player-bar"><span id="player-time">0:00</span><i class="progress"><b id="player-fill"></b></i><span id="player-total">0:00</span><span id="player-quality" class="quality-badge hidden"></span></div><div id="player-icons" class="player-icons"><button type="button" class="icon" data-panel="subtitles">CC<small>Subtitles</small></button><button type="button" class="icon" data-panel="audio">♪<small>Audio</small></button><button type="button" class="icon" data-panel="sources">⇆<small>Sources</small></button><button type="button" class="icon" id="player-skip-btn">⏩<small>Skip intro</small></button><button type="button" class="icon" data-panel="settings">⚙<small>Settings</small></button><button type="button" class="icon" id="player-fs-btn">⛶<small>Full screen</small></button></div><p>OK play/pause · ◀ ▶ seek · ▲ full screen · ▼ controls</p></div><div id="player-panel" class="player-panel hidden"><section data-section="audio" class="subtitle-controls audio-controls"><h2>Audio language</h2><p id="audio-track-status">Checking audio tracks…</p><select id="audio-track-select" class="hidden" aria-label="Audio language"></select><div id="audio-buttons" class="panel-buttons"></div></section><section data-section="subtitles" class="subtitle-controls"><h2>Subtitles</h2><p id="subtitle-status">Looking for subtitles…</p><div id="subtitle-options" class="subtitle-options"></div></section><section data-section="settings" class="hidden"><h2>Playback speed</h2><div id="speed-buttons" class="panel-buttons"></div><h2>Sleep timer <span id="sleep-label">Off</span></h2><div id="sleep-buttons" class="panel-buttons"></div><h2>Subtitle size</h2><div id="sub-size-buttons" class="panel-buttons"></div><h2>Subtitle delay <span id="sub-delay-label">0.0s</span></h2><div id="sub-delay-buttons" class="panel-buttons"></div></section><section data-section="sources"><h2>Sources</h2><div id="player-actions" class="panel-buttons"></div></section></div></div></div></div>`);
    $('.back').onclick = () => streams(selectedVideo, false);
    const player = $('#player');
    let lastSaved = 0;
    setupAudioTrackSelector(player);
    setupPlayerOverlay(player);
    const hasNext = index + 1 < queue.length;
    const lastKey = 'splay.lastSource:' + id;
    const forgetIfRemembered = () => { if (rememberedSource(id) && sourceMatches(stream, rememberedSource(id))) localStorage.removeItem(lastKey); };
    precheckSources(queue, index + 1);
    const skipSource = reason => {
      forgetIfRemembered();
      $('#playing').textContent = reason;
      playQueue(queue, nextLiveIndex(queue, index + 1), 0);
    };
    const stallTimer = setTimeout(() => {
      if (player.isConnected && player.readyState < 1 && hasNext) skipSource('Source did not respond in time. Trying the next one…');
    }, MIN_START_WAIT_MS);
    player.onloadedmetadata = () => {
      clearTimeout(stallTimer);
      if (hasNext && Number.isFinite(player.duration) && player.duration < MIN_SOURCE_SECONDS) {
        skipSource('Source is under 5 minutes (likely removed or a placeholder). Trying the next one…');
        return;
      }
      const badge = $('#player-quality');
      if (badge) {
        const height = player.videoHeight || 0, tags = [height >= 2000 ? '4K' : height >= 1000 ? '1080p' : height >= 700 ? '720p' : height ? 'SD' : ''];
        if (/hdr|dolby.?vision|\bdv\b/i.test(label)) tags.push('HDR');
        if (/hevc|x265|h\.?265/i.test(label)) tags.push('HEVC');
        badge.textContent = tags.filter(Boolean).join(' · ');
        badge.classList.toggle('hidden', !badge.textContent);
      }
      localStorage.setItem(lastKey, JSON.stringify({ url: stream.url, sig: sourceSignature(stream) }));
      if (startAt > 0 && startAt < player.duration - 15) player.currentTime = startAt;
    };
    let durationSaved = false, watchedNow = false;
    player.ontimeupdate = () => {
      if (Number.isFinite(player.duration) && player.duration > 0 && !durationSaved) { durationSaved = true; saveDuration(id, player.duration); }
      if (Number.isFinite(player.duration) && player.duration > 0 && player.currentTime / player.duration >= 0.92 && !watchedNow) {
        watchedNow = true;
        localStorage.setItem('splay.watched:' + id, '1');
        saveProgress(id, 0);
        lastSaved = player.currentTime;
        return;
      }
      if (player.currentTime - lastSaved >= 10 && !watchedNow) { lastSaved = player.currentTime; saveProgress(id, player.currentTime); }
    };
    player.onpause = () => { if (player.currentTime > 0 && !watchedNow) saveProgress(id, player.currentTime); };
    let stuckTimer = null;
    const clearStuck = () => { clearTimeout(stuckTimer); stuckTimer = null; const state = $('#player-state'); if (state && state.dataset.buffering) { delete state.dataset.buffering; state.textContent = player.paused ? '❚❚' : '▶'; } };
    player.addEventListener('waiting', () => {
      if (stuckTimer || !(player.currentTime > 0)) return;
      const state = $('#player-state'); if (state) { state.dataset.buffering = '1'; state.textContent = 'Buffering…'; }
      if (player.showOverlay) player.showOverlay();
      stuckTimer = setTimeout(() => {
        stuckTimer = null;
        if (!player.isConnected || !hasNext) return;
        const position = player.currentTime;
        saveProgress(id, position);
        forgetIfRemembered();
        $('#playing').textContent = 'Stream stalled. Switching to the next source…';
        playQueue(queue, nextLiveIndex(queue, index + 1), position);
      }, MIN_STALL_MS);
    });
    ['playing', 'canplay', 'seeked'].forEach(name => player.addEventListener(name, clearStuck));
    loadSubtitles(selectedVideo, player);
    player.onended = () => {
      saveProgress(id, 0);
      const next = nextEpisode(selectedVideo);
      if (next) offerNextEpisode(next);
      else $('#playing').textContent = 'Playback finished.';
    };
    player.onerror = () => {
      forgetIfRemembered();
      const position = player.currentTime || startAt;
      if (position > 0) saveProgress(id, position);
      if (index + 1 < queue.length) {
        $('#playing').textContent = 'That format failed. Trying the next compatible source…';
        playQueue(queue, nextLiveIndex(queue, index + 1), position);
        return;
      }
      const errors = { 1: 'Playback was interrupted.', 2: 'The network could not load this stream.', 3: 'The TV could not decode this stream format.', 4: 'This stream format is not supported by the TV.' };
      const code = player.error && player.error.code;
      $('#playing').textContent = `${errors[code] || 'This stream could not be played.'} Try another source or format.`;
      const actions = $('#player-actions'); actions.innerHTML = '';
      const retry = document.createElement('button'); retry.textContent = 'Retry sources'; retry.onclick = () => playQueue(queue, 0, position); actions.append(retry);
      const choose = document.createElement('button'); choose.className = 'quiet'; choose.textContent = 'Choose a source'; choose.onclick = () => streams(selectedVideo, false); actions.append(choose);
      if (position > 0) {
        const restart = document.createElement('button'); restart.className = 'quiet'; restart.textContent = 'Start over'; restart.onclick = () => { saveProgress(id, 0); playQueue(queue, 0, 0); }; actions.append(restart);
      }
    };
    const actions = $('#player-actions');
    if (index + 1 < queue.length) { const next = document.createElement('button'); next.className = 'quiet'; next.textContent = 'Try next source'; next.onclick = () => playQueue(queue, index + 1, player.currentTime || startAt); actions.append(next); }
  }
  function addonView() {
    show(`<h1>Your add-ons</h1><p>Choose which installed catalogues appear on Home and in Search. To install or remove add-ons, manage them in Stremio.</p><div id="addon-catalogues"></div><button id="save-catalogues">Save catalogue selection</button> <button id="all-catalogues" class="quiet">Show all catalogues</button> <button id="refresh-addons" class="quiet">Refresh from Stremio</button>`);
    const list = $('#addon-catalogues'), visible = readCatalogVisibility();
    if (!addons.length) list.textContent = 'No add-ons are installed.';
    addons.forEach(addon => {
      const catalogs = (addon.manifest.catalogs || []).filter(catalog => catalog.type && catalog.id);
      const section = document.createElement('section'), heading = document.createElement('h2'), description = document.createElement('p');
      heading.textContent = addon.manifest.name || addon.transportUrl;
      description.textContent = addon.manifest.description || addon.transportUrl;
      section.className = 'addon-settings';
      section.append(heading, description);
      if (!catalogs.length) {
        const note = document.createElement('p');
        note.textContent = 'This add-on does not provide catalogues.';
        section.append(note);
      }
      catalogs.forEach(catalog => {
        const label = document.createElement('label'), checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'catalog-visibility';
        checkbox.value = catalogKey(addon, catalog);
        checkbox.checked = visible === null || visible.includes(checkbox.value);
        label.append(checkbox, document.createTextNode(`${catalog.name || catalog.id} · ${catalog.type}`));
        section.append(label);
      });
      list.append(section);
    });
    $('#save-catalogues').onclick = () => {
      const selected = $$('.catalog-visibility', list).filter(input => input.checked).map(input => input.value);
      if (selected.length === $$('.catalog-visibility', list).length) localStorage.removeItem(catalogVisibilityKey);
      else localStorage.setItem(catalogVisibilityKey, JSON.stringify(selected));
      $('#status').textContent = 'Catalogue selection saved.';
      setTimeout(() => { if ($('#status').textContent === 'Catalogue selection saved.') $('#status').textContent = ''; }, 1800);
    };
    $('#all-catalogues').onclick = () => {
      localStorage.removeItem(catalogVisibilityKey);
      $$('.catalog-visibility', list).forEach(input => { input.checked = true; });
      $('#status').textContent = 'All catalogues shown.';
    };
    $('#refresh-addons').onclick = () => safe(async () => { await load(); addonView(); });
  }
  function favoriteView() {
    const favorites = readFavorites();
    show('<h1>Favorites</h1><div id="favorite-list" class="cards"></div>');
    const box = $('#favorite-list');
    if (favorites.length) cards(box, favorites);
    else box.textContent = 'Add titles to Favorites from their details.';
  }
  async function libraryView() {
    show('<h1>Stremio library</h1><p>Loading titles saved to your Stremio account…</p><div id="library-list" class="cards"></div>');
    await safe(async () => {
      const entries = await SplayApi.library(auth);
      const items = SplayApi.libraryMetas(entries);
      const list = $('#library-list');
      if (items.length) cards(list, items);
      else list.textContent = 'Your Stremio library is empty.';
    });
  }
  function healthView() {
    show('<h1>Add-on health</h1><p>Status reflects the latest request Splay made to each installed add-on. Retry failed requests here.</p><div id="health-list"></div>');
    const list = $('#health-list');
    if (!addons.length) {
      list.textContent = 'No add-ons are installed.';
      return;
    }
    addons.forEach(addon => {
      const section = document.createElement('section'), heading = document.createElement('h2');
      heading.textContent = addon.manifest.name || addon.transportUrl;
      section.append(heading);
      const records = [...addonHealth.values()].filter(record => record.addonId === addonKey(addon));
      if (!records.length) {
        const status = document.createElement('p');
        status.textContent = 'No requests made yet.';
        section.append(status);
      }
      records.forEach(record => {
        const row = document.createElement('article'), title = document.createElement('h3'), status = document.createElement('p');
        title.textContent = `${record.resource}: ${record.label}`;
        status.textContent = `${record.state === 'checking' ? 'Checking…' : record.state === 'available' ? 'Available' : 'Failed'}${record.checkedAt ? ` · ${new Date(record.checkedAt).toLocaleTimeString()}` : ''}${record.message ? ` · ${record.message}` : ''}`;
        row.append(title, status);
        if (record.state === 'failed' && record.retry) {
          const retry = document.createElement('button');
          retry.className = 'quiet';
          retry.textContent = 'Retry';
          retry.onclick = async () => {
            retry.disabled = true;
            retry.textContent = 'Retrying…';
            try { await record.retry(); } catch (_) { /* failure is shown in the refreshed health row */ }
            healthView();
          };
          row.append(retry);
        }
        section.append(row);
      });
      list.append(section);
    });
  }
  function settings() {
    const value = prefs();
    const selectedAudioLanguages = Array.isArray(value.preferredAudioLanguages) ? value.preferredAudioLanguages : [];
    show(`<h1>Playback settings</h1><section class="settings"><label>Highest quality <select id="height"><option value="2160">4K</option><option value="1080">1080p</option><option value="720">720p</option><option value="0">No limit</option></select></label><label><input id="hdr" type="checkbox"> Allow HDR / Dolby Vision</label><label><input id="prefer-hdr" type="checkbox"> Prefer HDR</label><label><input id="prefer-hevc" type="checkbox"> Prefer HEVC</label><label><input id="auto" type="checkbox"> Play best source automatically</label><fieldset class="audio-language-preferences"><legend>Preferred audio languages</legend><label><input class="audio-language" type="checkbox" value="eng"> English</label><label><input class="audio-language" type="checkbox" value="hin"> Hindi</label><label><input class="audio-language" type="checkbox" value="pan"> Punjabi</label><p>Sources labelled with your selected languages are preferred; labelled sources in other languages are skipped. Sources without language details remain available. Track switching within a video depends on the stream and TV.</p></fieldset><button id="save">Save playback settings</button><button id="refresh" class="quiet">Refresh add-ons</button><button id="out" class="quiet">Sign out</button></section>`);
    $('#height').value = String(value.maxHeight); $('#hdr').checked = value.allowHdr; $('#prefer-hdr').checked = value.preferHdr; $('#prefer-hevc').checked = value.preferHevc; $('#auto').checked = value.autoPlay;
    $$('.audio-language').forEach(input => { input.checked = selectedAudioLanguages.includes(input.value); });
    $('#save').onclick = () => { savePrefs({ maxHeight: Number($('#height').value), allowHdr: $('#hdr').checked, preferHdr: $('#prefer-hdr').checked, preferHevc: $('#prefer-hevc').checked, autoPlay: $('#auto').checked, preferredAudioLanguages: $$('.audio-language').filter(input => input.checked).map(input => input.value) }); $('#status').textContent = 'Saved'; setTimeout(() => $('#status').textContent = '', 1500); };
    $('#refresh').onclick = () => safe(async () => { await load(); addonView(); }); $('#out').onclick = () => { localStorage.removeItem('splay.authKey'); auth = null; addons = []; nav.classList.add('hidden'); link(); };
  }
  nav.onclick = event => {
    const view = event.target.dataset.v;
    if (!view) return;
    inDetails = false; savedFocus = pendingFocus = null;
    const views = { home, search, library: libraryView, favorites: favoriteView, addons: addonView, health: healthView, settings };
    browseView = views[view] || home;
    browseView();
  };
  let rowColumn = null;
  document.addEventListener('mouseover', event => {
    const target = event.target.closest && event.target.closest('button,input,select,summary,a[href],[tabindex]:not([tabindex="-1"])');
    if (target && target !== document.activeElement && !target.disabled && (app.contains(target) || nav.contains(target)) && !document.activeElement.matches('input,select')) { rowColumn = null; target.focus({ preventScroll: true }); }
  });
  document.addEventListener('keydown', event => {
    const colour = SplayFocus.colourView(event.keyCode), media = SplayFocus.mediaAction(event.keyCode), player = $('#player');
    if (colour && auth) {
      const button = $(`button[data-v="${colour}"]`, nav);
      if (button) { button.click(); event.preventDefault(); return; }
    }
    if (media && player) {
      if (media === 'play') player.play(); else if (media === 'pause') player.pause();
      else if (media === 'forward' || media === 'rewind') seekPlayer(player, media === 'forward' ? 'right' : 'left');
      else if (media === 'stop') { const back = $('.back', app); if (back) back.click(); }
      event.preventDefault();
      return;
    }
    if (event.keyCode === 461 || event.key === 'Escape' || (event.key === 'Backspace' && !document.activeElement.matches('input,textarea'))) {
      const back = $('.back', app) || $('#back', app) || $('#cancel-next', app);
      const stage = $('.player-stage', app), panelOpen = stage && stage.closePanel && !$('#player-panel').classList.contains('hidden');
      if (panelOpen) stage.closePanel();
      else if (isFullscreen()) setFullscreen($('#player'), false);
      else if (back) back.click();
      else if (auth) {
        const firstNav = $('button', nav);
        if (nav.contains(document.activeElement) || !firstNav) return;
        firstNav.focus();
      }
      else link();
      event.preventDefault();
      return;
    }
    const directions = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    const playerEl = document.activeElement && document.activeElement.id === 'player' ? document.activeElement : null;
    if (playerEl && event.key === 'Enter') { playerEl.onclick(); event.preventDefault(); return; }
    if (playerEl && playerEl.showOverlay) playerEl.showOverlay();
    const direction = directions[event.key] || ({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' })[event.keyCode];
    if (!direction) return;
    if (document.activeElement && document.activeElement.id === 'player' && (direction === 'left' || direction === 'right')) {
      seekPlayer(document.activeElement, direction);
      event.preventDefault();
      return;
    }
    if (document.activeElement && document.activeElement.id === 'player' && direction === 'up') {
      setFullscreen(document.activeElement, !isFullscreen());
      event.preventDefault();
      return;
    }
    if (document.activeElement && document.activeElement.id === 'player' && direction === 'down') {
      const icon = $('#player-icons .icon', app);
      if (icon) { icon.focus(); event.preventDefault(); return; }
    }
    if (!app.contains(document.activeElement) && !nav.contains(document.activeElement)) {
      const first = $('button:not([disabled]),input,select', app) || $('button', nav);
      if (first) { first.focus(); event.preventDefault(); }
      return;
    }
    if (document.activeElement.matches('select,textarea,input:not([type="checkbox"]),video')) return;
    const active = document.activeElement, row = active.classList.contains('card') && active.parentElement.classList.contains('cards') ? active.parentElement : null;
    if (row) {
      const siblings = Array.from(row.children).filter(child => child.classList.contains('card'));
      const column = siblings.indexOf(active);
      let target = null;
      if (direction === 'left' || direction === 'right') {
        const next = SplayFocus.stepInRow(column, siblings.length, direction);
        target = next < 0 ? null : siblings[next];
        if (!target) { event.preventDefault(); return; }
        rowColumn = next;
      } else {
        const rowList = $$('.cards', app).filter(item => item.querySelector('.card'));
        const nextRow = SplayFocus.adjacentRow(rowList.indexOf(row), rowList.length, direction);
        if (nextRow >= 0) {
          const cardsInRow = Array.from(rowList[nextRow].children).filter(child => child.classList.contains('card'));
          target = cardsInRow[SplayFocus.columnIn(rowColumn === null ? column : rowColumn, cardsInRow.length)];
        }
      }
      if (target) {
        event.preventDefault();
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center', inline: 'center' });
        return;
      }
    } else rowColumn = null;
    const current = document.activeElement.getBoundingClientRect();
    const currentX = current.left + current.width / 2, currentY = current.top + current.height / 2;
    const selector = 'button:not([disabled]),input[type="checkbox"]:not([disabled]),select:not([disabled]),summary,a[href],[tabindex]:not([tabindex="-1"])';
    const candidates = $$(selector, app).concat($$(selector, nav))
      .filter(element => element !== document.activeElement && element.getClientRects().length)
      .map(element => ({ element, rect: element.getBoundingClientRect() }))
      .map(item => {
        const x = item.rect.left + item.rect.width / 2, y = item.rect.top + item.rect.height / 2;
        const primary = direction === 'left' ? currentX - x : direction === 'right' ? x - currentX : direction === 'up' ? currentY - y : y - currentY;
        const secondary = direction === 'left' || direction === 'right' ? Math.abs(currentY - y) : Math.abs(currentX - x);
        return Object.assign(item, { score: primary > 0 ? primary + secondary * 1.5 : Infinity });
      })
      .filter(item => Number.isFinite(item.score))
      .sort((a, b) => a.score - b.score);
    if (candidates.length) {
      event.preventDefault();
      candidates[0].element.focus();
      candidates[0].element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });
  auth ? safe(async () => { await load(); home(); }) : link();
})();
