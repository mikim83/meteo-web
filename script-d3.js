(function () {
  'use strict';

  var THEME_KEY = 'meteo-theme';

  var savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === 'light' || (!savedTheme && matchMedia('(prefers-color-scheme: light)').matches)) {
    document.body.classList.add('theme-light');
  }

  const COORDS = { lat: 41.4911, lon: 2.1401 };
  const TIMEZONE = 'Europe/Madrid';

  // ─── Session-Token (prueba de concepto con Cloudflare Worker) ─────────────────
  // El Worker delante del dominio añade/renueva este header con expiración
  // deslizante de 15 min de inactividad. Se guarda en sessionStorage (no cookie,
  // no localStorage) para sobrevivir a un refresh de la misma pestaña, pero se
  // pierde al cerrarla, y se reenvía en cada fetch a los endpoints de datos.
  var SESSION_TOKEN_KEY = 'sessionToken';

  function getSessionToken() {
    try { return sessionStorage.getItem(SESSION_TOKEN_KEY); } catch (e) { return null; }
  }

  function setSessionToken(t) {
    try { sessionStorage.setItem(SESSION_TOKEN_KEY, t); } catch (e) {}
  }

  function sessionFetch(url) {
    var headers = {};
    var sessionToken = getSessionToken();
    if (sessionToken) headers['Session-Token'] = sessionToken;
    return fetch(url, { headers: headers }).then(function (res) {
      var t = res.headers.get('Session-Token');
      if (t) setSessionToken(t);
      return res;
    });
  }

  const errorEl = document.getElementById('error');
  const forecastEl = document.getElementById('forecast');
  const historySectionEl = document.getElementById('history');
  const historyGridEl = document.getElementById('history-grid');
  const pollenSectionEl = document.getElementById('pollen');
  const pollenGridEl = document.getElementById('pollen-grid');
  const pollenErrorEl = document.getElementById('pollen-error');
  const heroEl = document.getElementById('hero');
  const heroExtTempEl = document.getElementById('hero-ext-temp');
  const heroIntTempEl = document.getElementById('hero-int-temp');
  const heroFeelsEl = document.getElementById('hero-feels');
  const heroMinmaxEl = document.getElementById('hero-minmax');
  const heroChipsEl = document.getElementById('hero-chips');
  const heroUpdatedEl = document.getElementById('hero-updated');
  const heatwaveBannerEl = document.getElementById('heatwave-banner');
  const alertLineEl = document.getElementById('alert-line');
  const warningsEl = document.getElementById('warnings');
  const astroEl = document.getElementById('astro');
  const astroSolarEl = document.getElementById('astro-solar');
  const astroLunarEl = document.getElementById('astro-lunar');
  const diagramsEl = document.getElementById('diagrams');

  // ─── Orden de aparición (evita saltos de maquetación, CLS) ───────────────────
  // Cada sección se rellena con una petición que termina cuando termina. Si se
  // mostraran según llegan, una sección de arriba empujaría hacia abajo lo que ya
  // se ve. Cada paso se pinta solo cuando sus peticiones y las de todos los pasos
  // anteriores han terminado (bien o mal); los diagramas van al final.
  var REVEAL_STEPS = [
    { name: 'hero', needs: ['index', 'heatwave', 'avisos'] },
    { name: 'history', needs: ['history'] },
    { name: 'forecast', needs: ['forecast'] },
    { name: 'astro', needs: ['index'] },
    { name: 'pollen', needs: ['pollen'] },
    { name: 'diagrams', needs: [] }
  ];
  var revealDone = {};    // peticiones terminadas
  var revealQueue = {};   // paso -> funciones que pintan
  var revealIdx = 0;

  function stepIndex(name) {
    for (var i = 0; i < REVEAL_STEPS.length; i++) if (REVEAL_STEPS[i].name === name) return i;
    return -1;
  }

  // Pinta ya si el paso está desbloqueado; si no, cuando le toque.
  function whenRevealed(name, fn) {
    if (stepIndex(name) < revealIdx) { fn(); return; }
    (revealQueue[name] = revealQueue[name] || []).push(fn);
  }

  function settle(source) {
    revealDone[source] = true;
    while (revealIdx < REVEAL_STEPS.length &&
           REVEAL_STEPS[revealIdx].needs.every(function (n) { return revealDone[n]; })) {
      var step = REVEAL_STEPS[revealIdx++];
      (revealQueue[step.name] || []).forEach(function (fn) { fn(); });
      delete revealQueue[step.name];
    }
  }

  // Por si alguna petición se queda colgada: a los 10 s se muestra lo que haya.
  setTimeout(function () {
    ['index', 'heatwave', 'avisos', 'history', 'forecast', 'pollen'].forEach(settle);
  }, 10000);

  const POLLEN_TYPES = [
    { key: 'alder_pollen', label: 'Aliso' },
    { key: 'birch_pollen', label: 'Abedul' },
    { key: 'grass_pollen', label: 'Gramíneas' },
    { key: 'mugwort_pollen', label: 'Artemisia' },
    { key: 'olive_pollen', label: 'Olivo' },
    { key: 'ragweed_pollen', label: 'Ambrosía' }
  ];

  const HISTORY_SERIES = [
    { key: 'tempOut', title: 'Temp. exterior', unit: '°C', tone: 'hot' },
    { key: 'humidityOut', title: 'Humedad exterior', unit: '%', tone: 'wet' },
    { key: 'windSpeed', title: 'Viento', unit: 'km/h', tone: 'ink' },
    { key: 'windDeg', title: 'Dirección viento', unit: '°', subtitleKey: 'windDir', windArrows: true, tone: 'ink' },
    { key: 'pressure', title: 'Presión', unit: 'hPa', tone: 'ink' },
    { key: 'tempIn', title: 'Temp. interior', unit: '°C', tone: 'hot' },
    { key: 'humidityIn', title: 'Humedad interior', unit: '%', tone: 'wet' },
    { key: 'rainDaily', title: 'Lluvia acumulada', unit: 'mm', tone: 'wet' }
  ];

  var CACHE_TTL_MS = 10 * 60 * 1000;

  function getCache(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry || typeof entry.ts !== 'number') return null;
      if (Date.now() - entry.ts > CACHE_TTL_MS) return null;
      return entry.data;
    } catch (e) {
      return null;
    }
  }

  function setCache(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: data }));
    } catch (e) {}
  }

  function showError() {
    errorEl.hidden = false;
    forecastEl.hidden = true;
  }

  function formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'short'
    });
  }

  function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  // ─── Hero ───────────────────────────────────────────────────────────────────

  function tempColor(t) {
    if (isNaN(t)) return 'var(--accent-light)';
    if (t <= 5)  return '#7ec8f0';
    if (t <= 12) return '#52c99d';
    if (t <= 20) return '#a8d96a';
    if (t <= 27) return '#f5c842';
    if (t <= 33) return '#f08040';
    return '#e04030';
  }

  function renderHero(json) {
    var extTemp = parseFloat(json.ext_temp);
    var intTemp = parseFloat(json.int_temp);
    var hum = parseFloat(json.ext_hum);
    var wind = parseFloat(json.wind_speed);
    var gust = parseFloat(json.wind_gust);
    var pressure = parseFloat(json.pressure);
    var dewPoint = parseFloat(json.dew_point);
    var maxT = parseFloat(json.max_temp_24h);
    var minT = parseFloat(json.min_temp_24h);
    var maxTime = json.max_temp_24h_time || '';
    var minTime = json.min_temp_24h_time || '';

    var intHum = parseFloat(json.int_hum);
    var heatIndex = parseFloat(json.heat_index);
    var rainDaily = parseFloat(json.rain_daily);

    heroExtTempEl.textContent = isNaN(extTemp) ? '—' : extTemp.toFixed(1) + '\u00a0°C';
    heroExtTempEl.style.color = tempColor(extTemp);
    heroEl.style.setProperty('--hero-accent', tempColor(extTemp));

    heroIntTempEl.textContent = isNaN(intTemp) ? '' : intTemp.toFixed(1) + '\u00a0°C interior' + (isNaN(intHum) ? '' : ' · ' + Math.round(intHum) + '%');
    heroFeelsEl.textContent = (!isNaN(heatIndex) && Math.abs(heatIndex - extTemp) >= 2) ? 'Sensación ' + heatIndex.toFixed(0) + '\u00a0°C' : '';

    heroMinmaxEl.innerHTML =
      '<span class="hero-max">↑ ' + (isNaN(maxT) ? '—' : maxT.toFixed(1) + '°') + (maxTime ? ' <em>' + maxTime + '</em>' : '') + '</span>' +
      '<span class="hero-min">↓ ' + (isNaN(minT) ? '—' : minT.toFixed(1) + '°') + (minTime ? ' <em>' + minTime + '</em>' : '') + '</span>';

    var windVal = isNaN(wind) ? '—' : wind.toFixed(1) + ' km/h ' + (json.wind_dir || '');
    if (!isNaN(gust) && gust > wind + 2) windVal += ' · racha ' + gust.toFixed(1);

    var chips = [
      { icon: '💧', label: 'Humedad ext.', value: isNaN(hum) ? '—' : Math.round(hum) + '%' },
      { icon: '💨', label: 'Viento', value: windVal },
      { icon: '🌡', label: 'Presión', value: isNaN(pressure) ? '—' : pressure.toFixed(1) + ' hPa' + (json.pressure_trend ? '  ' + translateTrend(json.pressure_trend) : '') },
      { icon: '🌫', label: 'Punto de rocío', value: isNaN(dewPoint) ? '—' : dewPoint.toFixed(1) + '\u00a0°C' },
      { icon: '🌧', label: 'Lluvia hoy', value: isNaN(rainDaily) ? '—' : rainDaily.toFixed(1) + ' mm' },
      { icon: '📅', label: 'Lluvia mes', value: isNaN(parseFloat(json.rain_month)) ? '—' : parseFloat(json.rain_month).toFixed(1) + ' mm' }
    ];
    heroChipsEl.innerHTML = chips.map(function (c) {
      return '<div class="hero-chip"><span class="hero-chip-icon">' + c.icon + '</span><span class="hero-chip-text"><span class="hero-chip-label">' + c.label + '</span><span class="hero-chip-value">' + c.value + '</span></span></div>';
    }).join('');

    var updated = json.updated ? new Date(json.updated) : null;
    heroUpdatedEl.textContent = updated ? 'Actualizado ' + updated.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '';

    heroEl.hidden = false;
    // El resumen en texto es para quien no ejecuta JavaScript: aquí se leería dos veces
    var resumen = document.getElementById('resumen-texto');
    if (resumen) resumen.hidden = true;

    // Actualizar título y meta description
    if (!isNaN(extTemp)) {
      document.title = extTemp.toFixed(1) + ' °C · Meteo Cerdanyola';
      var metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) metaDesc.setAttribute('content', 'Temperatura exterior: ' + extTemp.toFixed(1) + ' °C. Humedad: ' + Math.round(hum) + '%. Presión: ' + pressure.toFixed(1) + ' hPa. Cerdanyola del Vallès en tiempo real.');
    }
  }

  function translateTrend(trend) {
    var map = {
      'Rising Rapidly': '↑↑ subiendo rápido',
      'Rising Slowly': '↑ subiendo',
      'Steady': '→ estable',
      'Falling Slowly': '↓ bajando',
      'Falling Rapidly': '↓↓ bajando rápido'
    };
    return map[trend] || trend;
  }

  // ─── Arco solar ─────────────────────────────────────────────────────────────

  function solarCalc(date, lat, lon) {
    var jd = date.getTime() / 86400000 + 2440587.5;
    var n = jd - 2451545.0;
    var L = (280.46 + 0.9856474 * n) % 360;
    var g = (357.528 + 0.9856003 * n) % 360;
    var gRad = g * Math.PI / 180;
    var lambda = L + 1.915 * Math.sin(gRad) + 0.020 * Math.sin(2 * gRad);
    var lambdaRad = lambda * Math.PI / 180;
    var eps = (23.439 - 0.0000004 * n) * Math.PI / 180;
    var sinDec = Math.sin(eps) * Math.sin(lambdaRad);
    var dec = Math.asin(sinDec);
    var RA = Math.atan2(Math.cos(eps) * Math.sin(lambdaRad), Math.cos(lambdaRad));
    var GMST = (18.697375 + 24.0657098244 * n) % 24;
    var LMST = (GMST + lon / 15) % 24;
    var HA = (LMST - RA * 12 / Math.PI) * 15 * Math.PI / 180;
    var latRad = lat * Math.PI / 180;
    var sinAlt = Math.sin(latRad) * Math.sin(dec) + Math.cos(latRad) * Math.cos(dec) * Math.cos(HA);
    var alt = Math.asin(sinAlt) * 180 / Math.PI;
    var cosAz = (Math.sin(dec) - Math.sin(latRad) * sinAlt) / (Math.cos(latRad) * Math.cos(Math.asin(sinAlt)));
    cosAz = Math.max(-1, Math.min(1, cosAz));
    var az = Math.acos(cosAz) * 180 / Math.PI;
    if (Math.sin(HA) > 0) az = 360 - az;

    // Amanecer y atardecer (altitud -0.833°)
    var cosHA0 = (Math.sin(-0.833 * Math.PI / 180) - Math.sin(latRad) * Math.sin(dec)) / (Math.cos(latRad) * Math.cos(dec));
    var riseSet = null;
    if (Math.abs(cosHA0) <= 1) {
      var HA0 = Math.acos(cosHA0) * 180 / Math.PI;
      var eqTime = (LMST - n * 0 - (RA * 12 / Math.PI)) * 60; // aproximación
      // Usamos cálculo simple con la longitud
      var noon = 12 - lon / 15;
      var rise = noon - HA0 / 15;
      var set = noon + HA0 / 15;
      // Ajuste de huso horario: detectamos offset local
      var offsetH = -date.getTimezoneOffset() / 60;
      rise += offsetH;
      set += offsetH;
      // Normalizar al día
      rise = ((rise % 24) + 24) % 24;
      set = ((set % 24) + 24) % 24;
      riseSet = { rise: rise, set: set, ha0: HA0 };
    }

    return { alt: alt, az: az, dec: dec * 180 / Math.PI, riseSet: riseSet };
  }

  function hoursToHHMM(h) {
    var hh = Math.floor(h);
    var mm = Math.round((h - hh) * 60);
    if (mm === 60) { hh++; mm = 0; }
    return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  }

  function season(date, lat) {
    var m = date.getMonth() + 1;
    var names = lat >= 0
      ? ['Invierno', 'Invierno', 'Primavera', 'Primavera', 'Primavera', 'Verano', 'Verano', 'Verano', 'Otoño', 'Otoño', 'Otoño', 'Invierno']
      : ['Verano', 'Verano', 'Otoño', 'Otoño', 'Otoño', 'Invierno', 'Invierno', 'Invierno', 'Primavera', 'Primavera', 'Primavera', 'Verano'];
    return names[m - 1];
  }

  function renderSolarArc() {
    var now = new Date();
    var sol = solarCalc(now, COORDS.lat, COORDS.lon);
    var rs = sol.riseSet;

    var riseStr = rs ? hoursToHHMM(rs.rise) : '—';
    var setStr = rs ? hoursToHHMM(rs.set) : '—';

    var dayMinutes = rs ? (rs.set - rs.rise) * 60 : 0;
    var dayHours = Math.floor(dayMinutes / 60);
    var dayMins = Math.round(dayMinutes % 60);
    var dayDurStr = rs ? dayHours + 'h ' + dayMins + 'min' : '—';

    var seasonName = season(now, COORDS.lat);

    // Progreso del sol en el arco (0=amanecer, 1=atardecer)
    var nowH = now.getHours() + now.getMinutes() / 60;
    var progress = rs ? Math.max(0, Math.min(1, (nowH - rs.rise) / (rs.set - rs.rise))) : 0.5;
    var isDay = rs ? (nowH >= rs.rise && nowH <= rs.set) : (sol.alt > 0);

    // SVG del arco solar — viewBox ajustado para arco compacto con etiquetas
    var W = 280, H = 110;
    var cx = W / 2, cy = H - 22;
    var rx = (W - 48) / 2, ry = cy - 8;
    var angle = Math.PI * progress;
    var sunX = cx - rx * Math.cos(angle);
    var sunY = cy - ry * Math.sin(angle);
    var sunVisible = sol.alt > 0;

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="solar-svg" aria-hidden="true">';
    svg += '<path d="M ' + (cx - rx) + ' ' + cy + ' A ' + rx + ' ' + ry + ' 0 0 1 ' + (cx + rx) + ' ' + cy + '" fill="none" class="solar-arc-bg"/>';
    if (progress > 0 && isDay) {
      var ex = cx - rx * Math.cos(angle);
      var ey = cy - ry * Math.sin(angle);
      svg += '<path d="M ' + (cx - rx) + ' ' + cy + ' A ' + rx + ' ' + ry + ' 0 0 1 ' + ex + ' ' + ey + '" fill="none" class="solar-arc-done"/>';
    }
    svg += '<line x1="' + (cx - rx - 8) + '" y1="' + cy + '" x2="' + (cx + rx + 8) + '" y2="' + cy + '" class="solar-horizon"/>';
    if (sunVisible) {
      svg += '<circle cx="' + sunX + '" cy="' + sunY + '" r="8" class="solar-sun"/>';
      svg += '<circle cx="' + sunX + '" cy="' + sunY + '" r="12" class="solar-sun-glow"/>';
    } else {
      svg += '<circle cx="' + sunX + '" cy="' + (cy + 8) + '" r="6" class="solar-sun solar-sun-down"/>';
    }
    svg += '<text x="' + (cx - rx) + '" y="' + (cy + 14) + '" class="solar-label solar-label-rise">🌅 ' + riseStr + '</text>';
    svg += '<text x="' + (cx + rx) + '" y="' + (cy + 14) + '" class="solar-label solar-label-set">🌇 ' + setStr + '</text>';
    svg += '</svg>';

    astroSolarEl.innerHTML =
      '<div class="astro-title">☀️ Sol · ' + seasonName + '</div>' +
      svg +
      '<div class="solar-info">' +
        '<span>Duración: <strong>' + dayDurStr + '</strong></span>' +
        '<span>Elevación: <strong>' + sol.alt.toFixed(1) + '°</strong></span>' +
      '</div>';
  }

  // ─── Fase lunar ─────────────────────────────────────────────────────────────

  function lunarPhase(date) {
    var NEW_MOON_REF = new Date('2000-01-06T18:14:00Z');
    var CYCLE = 29.530589;
    var diffDays = (date - NEW_MOON_REF) / 86400000;
    var age = ((diffDays % CYCLE) + CYCLE) % CYCLE;
    var illumination = (1 - Math.cos(2 * Math.PI * age / CYCLE)) / 2;

    var name, emoji;
    var p = age / CYCLE;
    if (p < 0.025 || p >= 0.975)      { name = 'Luna nueva';        emoji = '🌑'; }
    else if (p < 0.25)                 { name = 'Cuarto creciente';  emoji = '🌒'; }
    else if (p < 0.275)               { name = 'Cuarto creciente';  emoji = '🌓'; }
    else if (p < 0.475)               { name = 'Luna casi llena creciente'; emoji = '🌔'; }
    else if (p < 0.525)               { name = 'Luna llena';        emoji = '🌕'; }
    else if (p < 0.725)               { name = 'Luna casi llena menguante'; emoji = '🌖'; }
    else if (p < 0.775)               { name = 'Cuarto menguante';  emoji = '🌗'; }
    else                               { name = 'Luna menguante';    emoji = '🌘'; }

    var daysToFull = ((0.5 * CYCLE) - age + CYCLE) % CYCLE;
    var daysToNew = (CYCLE - age) % CYCLE;

    return { age: age, illumination: illumination, name: name, emoji: emoji, daysToFull: daysToFull, daysToNew: daysToNew };
  }

  function renderLunarPhase() {
    var moon = lunarPhase(new Date());
    var illPct = Math.round(moon.illumination * 100);
    var nextLabel = moon.daysToFull < moon.daysToNew
      ? 'Luna llena en ' + Math.round(moon.daysToFull) + ' días'
      : 'Luna nueva en ' + Math.round(moon.daysToNew) + ' días';

    astroLunarEl.innerHTML =
      '<div class="astro-title">🌙 Luna</div>' +
      '<div class="lunar-emoji">' + moon.emoji + '</div>' +
      '<div class="lunar-name">' + moon.name + '</div>' +
      '<div class="lunar-ill">' + illPct + '% iluminada</div>' +
      '<div class="lunar-next">' + nextLabel + '</div>' +
      '<div class="lunar-age">Día ' + Math.floor(moon.age) + ' del ciclo</div>';

    astroEl.hidden = false;
  }

  // ─── Fetch index.json ────────────────────────────────────────────────────────

  function fetchIndexJson() {
    return sessionFetch('index.json?t=' + Date.now())
      .then(function (res) {
        if (!res.ok) throw new Error('No encontrado');
        return res.json();
      })
      .then(function (json) {
        whenRevealed('hero', function () { renderHero(json); });
        whenRevealed('astro', function () { renderSolarArc(); renderLunarPhase(); });
      })
      .catch(function () {
        // Si falla index.json, el hero queda oculto; la estación sigue con today.txt
        whenRevealed('astro', function () { renderSolarArc(); renderLunarPhase(); });
      })
      .then(function () { settle('index'); });
  }

  // ─── Pronóstico ───────────────────────────────────────────────────────────────
  // Datos de forecast.json (lo genera fetch_forecast.py cada 30 min): AEMET (cielo,
  // probabilidad de lluvia, máx/mín), Météo-France AROME (temperatura, lluvia y
  // viento de las primeras ~57 h) y Open-Meteo (resto de variables y días 4-7).

  var fcData = null;
  var fcTab = 'summary';
  var summaryEl = document.getElementById('forecast-summary');
  var weekEl = document.getElementById('forecast-week');
  var fcSourcesEl = document.getElementById('forecast-sources');

  function fcEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fcNum(v, d) {
    return v == null ? '—' : Number(v).toFixed(d || 0).replace('.', ',');
  }

  function fcHour(t) { return t.slice(11, 13) + 'h'; }

  function fcSummaryText(s) {
    var parts = [];
    if (!s.rain || !s.rain.length) {
      parts.push('Sin lluvia prevista en las próximas 24 horas.');
    } else {
      var today = s.now && s.now.t ? s.now.t.slice(0, 10) : '';
      var wins = s.rain.slice(0, 3).map(function (w) {
        return (today && w.from_t.slice(0, 10) !== today ? 'mañana ' : '') + w.from + 'h–' + w.to + 'h';
      }).join(', ');
      if (s.precip_mm >= 0.5) {
        parts.push('Lluvia prevista (' + wins + '): ' + fcNum(s.precip_mm, 1) + ' mm en 24 h.');
      } else {
        parts.push('Posible lluvia débil o chubascos aislados (' + wins + '), con poca cantidad: ' + (s.precip_mm >= 0.1 ? fcNum(s.precip_mm, 1) + ' mm en 24 h' : 'menos de 0,1 mm') + '.');
      }
    }
    parts.push('Temperatura de ' + fcNum(s.tmin) + '° (' + s.tmin_time + ') a ' + fcNum(s.tmax) + '° (' + s.tmax_time + ').');
    if (s.gust_max != null) parts.push('Rachas de hasta ' + fcNum(s.gust_max) + ' km/h.');
    return parts.join(' ');
  }

  // ─── Símbolos de cielo, al estilo de la leyenda de un mapa (los de Calima) ──
  var FC_PATHS = {
    clear: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
    night: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z',
    partly: 'M8 5.5a3 3 0 0 1 5 2M8 2v1.5M3 7h1.5M4.5 3.5l1 1M9 20h9a3 3 0 0 0 .3-5.98A4.5 4.5 0 0 0 9.7 14.5 2.8 2.8 0 0 0 9 20Z',
    'partly-night': 'M11 8A4.5 4.5 0 0 1 6 2.5a4.5 4.5 0 1 0 1.5 8.8M9 20h9a3 3 0 0 0 .3-5.98A4.5 4.5 0 0 0 9.7 14.5 2.8 2.8 0 0 0 9 20Z',
    cloud: 'M7 18h10a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 6.8 12.1 3 3 0 0 0 7 18Z',
    fog: 'M3 8h15M6 12h15M3 16h13M8 20h11',
    drizzle: 'M7 14h10a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 6.8 8.1 3 3 0 0 0 7 14ZM9 18v1M13 18v1M17 18v1',
    rain: 'M7 14h10a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 6.8 8.1 3 3 0 0 0 7 14ZM9 17l-1.5 4M13 17l-1.5 4M17 17l-1.5 4',
    snow: 'M7 14h10a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 6.8 8.1 3 3 0 0 0 7 14ZM8 18h.01M12 21h.01M16 18h.01M12 17h.01',
    storm: 'M7 14h10a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 6.8 8.1 3 3 0 0 0 7 14ZM13 15l-3 4h4l-3 4'
  };
  var FC_NAMES = { clear: 'Despejado', night: 'Despejado', partly: 'Intervalos nubosos', 'partly-night': 'Intervalos nubosos', cloud: 'Nublado', fog: 'Niebla', drizzle: 'Lluvia débil', rain: 'Lluvia', snow: 'Nieve', storm: 'Tormenta' };

  // Código neutro de cielo (forecast.json) -> símbolo
  function fcIconName(sky) {
    var night = !!sky.night;
    switch (sky.code) {
      case 'clear': return night ? 'night' : 'clear';
      case 'mostly_clear':
      case 'partly_cloudy': return night ? 'partly-night' : 'partly';
      case 'fog': return 'fog';
      case 'light_rain': return 'drizzle';
      case 'rain':
      case 'heavy_rain': return 'rain';
      case 'thunder': return 'storm';
      case 'snow': return 'snow';
      default: return 'cloud';
    }
  }

  function fcIcon(name, size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + FC_PATHS[name] + '"/></svg>';
  }

  function fcWhen(t, long) {
    var day = new Date(t.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-ES', { weekday: long ? 'long' : 'short' });
    return day + ' ' + t.slice(11, 16);
  }

  // ─── Próximas 48 horas como perfil topográfico: la temperatura es el relieve ──
  // span = horas que ocupa cada columna; uid separa los patrones SVG de cada perfil
  function renderProfile(el, hrs, span, uid) {
    var n = hrs.length;
    if (n < 2) return;
    // Las franjas de aviso que coinciden en horas se apilan; las graves, arriba
    var LANE = 18, ends = [];
    var bands = alerts.map(function (a) {
      var idx = [];
      hrs.forEach(function (h, i) { if (h.ts * 1000 < a.end && (h.ts + span * 3600) * 1000 > a.start) idx.push(i); });
      return { a: a, from: idx[0], to: idx[idx.length - 1] };
    }).filter(function (b) { return b.from !== undefined; })
      .sort(function (p, q) { return AL_RANK[q.a.level] - AL_RANK[p.a.level] || p.from - q.from; });
    bands.forEach(function (b) {
      var lane = 0;
      while (lane < 2 && ends[lane] !== undefined && ends[lane] >= b.from) lane++;
      ends[lane] = Math.max(ends[lane] === undefined ? -1 : ends[lane], b.to);
      b.lane = lane;
    });
    var STEP = 32, RELIEF = 160, TOP = 34 + ends.length * LANE, BASE = TOP + RELIEF, SKY = 26, HUM = 20, PROB = 20, WIND = 44;
    var anyRain = hrs.some(function (h) { return h.precip > 0; });
    var RAIN = anyRain ? 56 : 8; // sin lluvia prevista, su franja desaparece
    var W = n * STEP, H = BASE + SKY + HUM + PROB + RAIN + WIND + 22;
    var HUMTOP = BASE + SKY, PROBTOP = HUMTOP + HUM, RAINTOP = PROBTOP + PROB, WINDTOP = RAINTOP + RAIN;
    var temps = hrs.map(function (h) { return h.temp; });
    var lo = Math.floor(Math.min.apply(null, temps) / 2) * 2 - 4, hi = Math.ceil(Math.max.apply(null, temps) / 2) * 2 + 1;
    var rainMax = Math.max.apply(null, [4].concat(hrs.map(function (h) { return h.precip || 0; })));
    var x = function (i) { return i * STEP + STEP / 2; };
    var y = function (v) { return BASE - (v - lo) / (hi - lo) * RELIEF; };
    var ridge = 'M0 ' + y(temps[0]).toFixed(1) + hrs.map(function (h, i) { return ' L' + x(i) + ' ' + y(h.temp).toFixed(1); }).join('') + ' L' + W + ' ' + y(temps[n - 1]).toFixed(1);
    var area = ridge + ' L' + W + ' ' + BASE + ' L0 ' + BASE + ' Z';

    var levels = [], step = hi - lo > 16 ? 4 : 2;
    for (var v = Math.ceil(lo / step) * step; v <= hi; v += step) levels.push(v);
    var axis = levels.map(function (l) { return '<text x="26" y="' + (y(l) + 4) + '">' + l + '°</text>'; }).join('') +
      '<text class="unit" x="28" y="' + (HUMTOP + 14) + '">hum.</text>' +
      '<text class="wet unit" x="26" y="' + (PROBTOP + 15) + '">%</text>' +
      (anyRain ? '<text class="wet unit" x="26" y="' + (RAINTOP + 14) + '">mm</text>' : '') +
      '<text class="unit" x="28" y="' + (WINDTOP + 36) + '">km/h</text>';

    var svg = '<defs><clipPath id="' + uid + '-terrain"><path d="' + area + '"/></clipPath>' +
      '<pattern id="' + uid + '-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>';
    hrs.forEach(function (h, i) {
      if (!h.is_day) svg += '<rect x="' + i * STEP + '" y="' + (TOP - 14) + '" width="' + (STEP + 0.5) + '" height="' + (BASE - TOP + 14) + '" fill="url(#' + uid + '-hatch)"/>';
    });
    bands.forEach(function (b) {
      svg += '<rect class="alert-area lv-' + b.a.level + '" x="' + b.from * STEP + '" y="' + (TOP - 14) + '" width="' + (b.to - b.from + 1) * STEP + '" height="' + (BASE - TOP + 14) + '"/>';
    });
    levels.forEach(function (l) { svg += '<line class="grid" x1="0" x2="' + W + '" y1="' + y(l) + '" y2="' + y(l) + '"/>'; });
    svg += '<path class="land" d="' + area + '"/><g clip-path="url(#' + uid + '-terrain)">';
    for (var k = 1; k <= 12; k++) svg += '<path class="contour" d="' + ridge + '" transform="translate(0 ' + k * 14 + ')"/>';
    svg += '</g><rect class="column" x="0" y="' + (TOP - 14) + '" width="' + STEP + '" height="' + (H - TOP + 14) + '"/>';
    for (var i = 1; i < n; i++) svg += '<line class="hourline" x1="' + i * STEP + '" x2="' + i * STEP + '" y1="' + (TOP - 14) + '" y2="' + H + '"/>';
    svg += '<path class="ridge" d="' + ridge + '"/>';
    hrs.forEach(function (h, i) {
      var cx = x(i), mm = h.precip || 0;
      if (i > 0 && h.t.slice(0, 10) !== hrs[i - 1].t.slice(0, 10)) {
        var day = new Date(h.t.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' });
        svg += '<line class="daybreak" x1="' + i * STEP + '" x2="' + i * STEP + '" y1="8" y2="' + H + '"/><text class="dayname" x="' + (i * STEP + 5) + '" y="12">' + fcEsc(day) + '</text>';
      }
      var name = fcIconName({ code: h.sky.code, night: !h.is_day });
      svg += '<g class="skyicon" transform="translate(' + (cx - 11) + ' ' + (BASE + 3) + ')"><title>' + fcEsc(h.sky.label) + '</title>' + fcIcon(name, 22) + '</g>';
      if (h.hum != null) svg += '<text class="hum" x="' + cx + '" y="' + (HUMTOP + 14) + '">' + fcNum(h.hum) + '%</text>';
      if (h.pop != null) svg += '<text class="prob' + (h.pop > 0 ? '' : ' none') + '" x="' + cx + '" y="' + (PROBTOP + 15) + '">' + fcNum(h.pop) + '%</text>';
      if (mm > 0) {
        var rh = mm / rainMax * (RAIN - 22);
        svg += '<rect class="drop" x="' + (cx - 8) + '" y="' + (RAINTOP + 1) + '" width="16" height="' + Math.max(2, rh) + '"/><text class="mm" x="' + cx + '" y="' + (RAINTOP + rh + 14) + '">' + fcNum(mm, 1) + '</text>';
      }
      svg += '<text class="temp" x="' + cx + '" y="' + (y(h.temp) - 10) + '">' + fcNum(h.temp) + '°</text>';
      if (h.wind_deg != null) svg += '<path class="arrow" d="M0 -8 L0 8 M-4 3 L0 8 L4 3" transform="translate(' + cx + ' ' + (WINDTOP + 14) + ') rotate(' + h.wind_deg + ')"/>';
      svg += '<text class="mm" x="' + cx + '" y="' + (WINDTOP + 36) + '">' + fcNum(h.wind) + '</text>';
      svg += '<text class="hour" data-i="' + i + '" x="' + cx + '" y="' + (H - 4) + '">' + fcHour(h.t) + '</text>';
    });
    bands.forEach(function (b) {
      var w = (b.to - b.from + 1) * STEP, room = Math.floor((w - 22) / 6.7); // caracteres que caben
      var label = b.a.kind.length > room ? (room > 3 ? b.a.kind.slice(0, room - 1) + '…' : '') : b.a.kind;
      var top = 20 + b.lane * LANE;
      svg += '<g class="alert-band lv-' + b.a.level + '"><title>' + fcEsc(b.a.title) + '</title><rect x="' + b.from * STEP + '" y="' + top + '" width="' + w + '" height="' + (LANE - 2) + '"/>' +
        '<text x="' + (b.from * STEP + 6) + '" y="' + (top + 12) + '">⚠ ' + fcEsc(label) + '</text></g>';
    });
    svg += '<circle class="marker" r="4.5"/>';

    // La leyenda solo explica los símbolos que aparecen
    var seen = [];
    hrs.forEach(function (h) {
      var label = FC_NAMES[fcIconName(h.sky)], name = fcIconName({ code: h.sky.code, night: !h.is_day });
      var item = seen.filter(function (s) { return s.label === label; })[0];
      if (!item) seen.push(item = { label: label, icons: [] });
      if (item.icons.indexOf(name) < 0) item.icons.push(name);
    });

    // La misma información en tabla, para lectores de pantalla
    var table = '<table><caption>Pronóstico ' + (span > 1 ? 'cada tres horas' : 'hora a hora') + '</caption><thead><tr><th scope="col">Hora</th><th scope="col">Temperatura</th><th scope="col">Cielo</th><th scope="col">Humedad</th><th scope="col">Lluvia</th><th scope="col">Probabilidad</th><th scope="col">Viento</th></tr></thead><tbody>' +
      hrs.map(function (h) {
        return '<tr><th scope="row">' + fcWhen(h.t, true) + '</th><td>' + fcNum(h.temp) + ' grados</td><td>' + fcEsc(h.sky.label) + '</td><td>' + (h.hum != null ? fcNum(h.hum) + ' %' : '—') + '</td><td>' + fcNum(h.precip || 0, 1) + ' mm</td><td>' + fcNum(h.pop || 0) + ' %</td><td>' + fcEsc(h.wind_dir || '') + ' ' + fcNum(h.wind) + ' km/h</td></tr>';
      }).join('') + '</tbody></table>';

    el.innerHTML =
      '<p class="readout"></p>' +
      '<div class="profile"><div class="chart">' +
        '<svg class="axis" width="30" height="' + H + '" aria-hidden="true">' + axis + '</svg>' +
        '<div class="scroll" tabindex="0" role="slider" aria-label="Hora del pronóstico' + (span > 1 ? ' a 7 días' : '') + '" aria-valuemin="0" aria-valuemax="' + (n - 1) + '">' +
          '<svg class="plot" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + svg + '</svg>' +
        '</div></div>' +
        '<ul class="legend">' + seen.map(function (s) { return '<li>' + s.icons.map(function (i) { return fcIcon(i, 18); }).join('') + ' ' + s.label + '</li>'; }).join('') + '</ul>' +
      '</div><div class="sr-only">' + table + '</div>';

    var box = el.querySelector('.scroll'), plot = el.querySelector('.plot'), read = el.querySelector('.readout');
    var column = plot.querySelector('.column'), marker = plot.querySelector('.marker'), labels = plot.querySelectorAll('.hour');
    var sel = 0;
    function select(i) {
      sel = Math.max(0, Math.min(n - 1, i));
      var h = hrs[sel];
      column.setAttribute('x', sel * STEP);
      marker.setAttribute('cx', x(sel));
      marker.setAttribute('cy', y(h.temp));
      labels.forEach(function (l, k) { l.classList.toggle('on', k === sel); });
      var parts = ['<strong>' + fcWhen(h.t) + (h.until ? '–' + h.until : '') + '</strong>', '<span class="hot">' + fcNum(h.temp, 1) + ' °C</span>', '<span>sens. ' + fcNum(h.feels, 1) + '°</span>',
        '<span>' + fcEsc(h.sky.label) + '</span>', '<span class="wet">' + fcNum(h.precip || 0, 1) + ' mm · ' + fcNum(h.pop || 0) + ' % prob.</span>',
        '<span>' + fcEsc(h.wind_dir || '') + ' ' + fcNum(h.wind) + ' km/h, rachas ' + fcNum(h.gust) + '</span>',
        '<span>hum. ' + fcNum(h.hum) + ' %</span>', '<span>nubes ' + fcNum(h.cloud) + ' %</span>', '<span>' + fcNum(h.pressure) + ' hPa</span>',
        '<span>UV ' + fcNum(h.uv, 1) + '</span>', h.freezing != null ? '<span>isoterma 0° ' + Math.round(h.freezing) + ' m</span>' : '',
        h.pop_storm ? '<span>tormenta ' + fcNum(h.pop_storm) + ' %</span>' : ''];
      bands.forEach(function (b) {
        if (sel >= b.from && sel <= b.to) parts.push('<span class="alert-text lv-' + b.a.level + '">⚠ ' + fcEsc(b.a.title) + '</span>');
      });
      read.innerHTML = parts.join(' ');
      box.setAttribute('aria-valuenow', sel);
      box.setAttribute('aria-valuetext', fcWhen(h.t, true) + ': ' + fcNum(h.temp, 1) + ' grados, ' + h.sky.label);
    }
    plot.querySelectorAll('.alert-band').forEach(function (g) { g.addEventListener('click', showAlerts); });
    function pick(e) {
      var r = plot.getBoundingClientRect();
      select(Math.floor((e.clientX - r.left) / r.width * W / STEP));
    }
    plot.addEventListener('click', pick);
    plot.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') pick(e); });
    box.addEventListener('keydown', function (e) {
      var to = { ArrowLeft: sel - 1, ArrowRight: sel + 1, Home: 0, End: n - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select(to);
      if (x(sel) < box.scrollLeft + 30 || x(sel) > box.scrollLeft + box.clientWidth - 30) box.scrollLeft = x(sel) - box.clientWidth / 2;
    });
    select(0);
  }

  // Junta las horas de tres en tres: lluvia sumada, probabilidad y rachas máximas
  function fcThreeHours(hours) {
    var out = [], key = '', peaks = {};
    hours.filter(function (h) { return h.temp != null; }).forEach(function (h) {
      var k = h.t.slice(0, 10) + Math.floor(+h.t.slice(11, 13) / 3);
      if (k !== key) {
        key = k;
        out.push(Object.assign({}, h));
      } else {
        var b = out[out.length - 1];
        if ((h.precip || 0) > 0 && !(b.precip > 0)) b.sky = h.sky;
        b.precip = (b.precip || 0) + (h.precip || 0);
        if (h.pop != null) b.pop = Math.max(b.pop || 0, h.pop);
        if (h.gust != null) b.gust = Math.max(b.gust || 0, h.gust);
      }
      out[out.length - 1].until = String((+h.t.slice(11, 13) + 1) % 24).padStart(2, '0') + ':00';
    });
    // cada tramo que contiene la máxima o la mínima de su día muestra ese valor
    hours.forEach(function (h) {
      if (h.temp == null) return;
      var day = h.t.slice(0, 10), p = peaks[day] || (peaks[day] = { min: h, max: h });
      if (h.temp < p.min.temp) p.min = h;
      if (h.temp > p.max.temp) p.max = h;
    });
    out.forEach(function (b) {
      var p = peaks[b.t.slice(0, 10)];
      [p.min, p.max].forEach(function (h) {
        if (Math.floor(+h.t.slice(11, 13) / 3) === Math.floor(+b.t.slice(11, 13) / 3)) { b.temp = h.temp; b.feels = h.feels; }
      });
    });
    return out;
  }

  // ─── 7 días en lista, con la horquilla de temperaturas sobre la semana ──────
  function renderWeek() {
    var days = fcData.days.filter(function (d) { return d.tmin != null && d.tmax != null; });
    if (!days.length) return;
    var low = Math.min.apply(null, days.map(function (d) { return d.tmin; }));
    var span = Math.max.apply(null, days.map(function (d) { return d.tmax; })) - low || 1;
    var today = new Date().toLocaleDateString('sv-SE', { timeZone: TIMEZONE });
    weekEl.querySelector('.fc-days').innerHTML = '<ol class="week">' + days.map(function (d) {
      var date = new Date(d.date + 'T12:00:00');
      var label = d.date === today ? 'Hoy' : date.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });
      var rain = d.precip > 0;
      var sentence = (d.date === today ? 'Hoy' : date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })) + ': ' + d.sky.label +
        ', mínima ' + fcNum(d.tmin) + ' y máxima ' + fcNum(d.tmax) + ' grados, ' + (rain ? fcNum(d.precip, 1) + ' milímetros de lluvia' : 'sin lluvia apreciable') +
        (d.pop != null ? ', probabilidad ' + fcNum(d.pop) + ' por ciento' : '') + '. Viento de hasta ' + fcNum(d.wind) + ' kilómetros por hora.';
      var warned = alerts.filter(function (a) { return d.date >= alDay(a.start) && d.date <= alDay(a.end - 60000); });
      if (warned.length) sentence += ' ' + warned.map(function (a) { return a.title; }).join('. ') + '.';
      return '<li' + (warned.length ? ' class="lv-' + warned[0].level + '"' : '') + '><p class="sr-only">' + fcEsc(sentence) + '</p><div class="cols" aria-hidden="true">' +
        '<span class="day">' + label + '</span>' + fcIcon(fcIconName({ code: d.sky.code }), 24) +
        '<span class="min">' + fcNum(d.tmin) + '°</span>' +
        '<span class="range"><i style="left:' + (d.tmin - low) / span * 100 + '%;right:' + (100 - (d.tmax - low) / span * 100) + '%"></i></span>' +
        '<span class="max">' + fcNum(d.tmax) + '°</span>' +
        '<span class="wet' + (rain ? '' : ' dry') + '">' + (rain ? fcNum(d.precip, 1) + ' mm' : '—') + (d.pop != null ? '<small>' + fcNum(d.pop) + ' %</small>' : '') + '</span>' +
        '<span class="blow">' + fcEsc(d.wind_dir || '') + ' ' + fcNum(d.wind) + ' km/h</span>' +
        (warned.length ? '<span class="alert-day">⚠ ' + fcEsc(warned.map(function (a) { return a.title; }).join(' · ')) + '</span>' : '') + '</div></li>';
    }).join('') + '</ol>';
  }

  function fcSetTab(tab, push) {
    fcTab = tab === 'week' ? 'week' : 'summary';
    document.querySelectorAll('.forecast-tab').forEach(function (b) {
      var on = b.dataset.tab === fcTab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    summaryEl.hidden = fcTab !== 'summary';
    weekEl.hidden = fcTab !== 'week';
    if (push) {
      try {
        var u = new URL(window.location.href);
        u.searchParams.set('tab', fcTab);
        history.replaceState(null, '', u.toString());
      } catch (e) {}
    }
  }

  function renderForecast() {
    summaryEl.innerHTML = '<p class="fc-text">' + fcSummaryText(fcData.summary) + '</p><div></div>';
    renderProfile(summaryEl.lastChild, fcData.hours.slice(0, 48).filter(function (h) { return h.temp != null; }), 1, 'fc48');
    weekEl.innerHTML = '<div></div><div class="fc-days"></div>';
    renderProfile(weekEl.firstChild, fcThreeHours(fcData.hours), 3, 'fc7d');
    renderWeek();
    var src = fcData.sources || {};
    var names = [];
    if (src.aemet && src.aemet.ok) names.push('AEMET');
    if (src.ecmwf && src.ecmwf.ok) names.push('ECMWF');
    if (src.icon && src.icon.ok) names.push('DWD ICON');
    if (src.arome && src.arome.ok) names.push('Météo-France (AROME)');
    if (src['open-meteo'] && src['open-meteo'].ok) names.push('Open-Meteo');
    var upd = fcData.updated ? new Date(fcData.updated).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '';
    fcSourcesEl.textContent = 'Fuentes: ' + names.join(' · ') + (upd ? ' · actualizado a las ' + upd : '') + '. Cielo, probabilidad de lluvia, máximas y mínimas: AEMET; la curva hora a hora se ajusta a ellas. Cantidad de lluvia: media de los modelos ECMWF, ICON y AROME. Pronóstico orientativo; los avisos oficiales están en AEMET y Meteocat.';
  }

  function initForecastTabs() {
    document.querySelectorAll('.forecast-tab').forEach(function (b) {
      b.addEventListener('click', function () { fcSetTab(b.dataset.tab, true); });
    });
    var q = new URLSearchParams(window.location.search).get('tab');
    fcSetTab(q === 'week' ? 'week' : 'summary', false);
  }

  function fetchForecast() {
    fetch('forecast.json?t=' + Math.floor(Date.now() / 300000))
      .then(function (res) { if (!res.ok) throw new Error('Error de red'); return res.json(); })
      .then(function (data) {
        if (!data.hours || !data.hours.length || !data.days || !data.summary) throw new Error('Datos no válidos');
        // El JSON puede tener hasta ~30 min: descarta las horas ya pasadas
        var h0 = Math.floor(Date.now() / 3600000) * 3600;
        var keep = data.hours.filter(function (h) { return h.ts >= h0; });
        if (keep.length) data.hours = keep;
        fcData = data;
        whenRevealed('forecast', function () {
          renderForecast();
          forecastEl.hidden = false;
          errorEl.hidden = true;
        });
      })
      .catch(function () { if (!fcData) whenRevealed('forecast', showError); })
      .then(function () { settle('forecast'); });
  }

  // ─── Avisos oficiales de AEMET ───────────────────────────────────────────────
  // avisos.json lo escribe scripts/fetch_avisos.py. Sin fichero, o con más de 3 h,
  // no se sabe si hay avisos: no se muestra nada (nunca "no hay avisos").

  var AL_LEVELS = { yellow: 'amarillo', orange: 'naranja', red: 'rojo' };
  var AL_RANK = { yellow: 1, orange: 2, red: 3 };
  var AL_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3 2 21h20L12 3Zm0 7v5m0 3h.01"/></svg>';
  var alerts = [];

  function alWhen(ms) {
    return new Date(ms).toLocaleString('es-ES', { timeZone: TIMEZONE, weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function alDay(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: TIMEZONE }); }

  function parseAlerts(data) {
    var now = Date.now();
    if (!data || !Array.isArray(data.warnings) || !(now - Date.parse(data.updated) < 3 * 3600000)) return [];
    return data.warnings.filter(function (w) {
      return AL_LEVELS[w.level] && Date.parse(w.end) > now && !isNaN(Date.parse(w.start));
    }).map(function (w) {
      var start = Date.parse(w.start), end = Date.parse(w.end);
      return {
        level: w.level, kind: String(w.kind), title: 'Aviso ' + AL_LEVELS[w.level] + ' · ' + w.kind,
        start: start, end: end, when: alWhen(start) + ' – ' + alWhen(end),
        description: w.description, instruction: w.instruction, url: data.url
      };
    });
  }

  // El texto viene de fuera: todo se escribe escapado
  function renderAlerts() {
    if (!alertLineEl || !warningsEl) return;
    alertLineEl.hidden = !alerts.length;
    if (!alerts.length) {
      alertLineEl.innerHTML = '';
      if (warningsEl.open) warningsEl.close();
      return;
    }
    var top = alerts[0];
    alertLineEl.innerHTML = '<button type="button" class="alert-chip lv-' + top.level + '" aria-haspopup="dialog" aria-controls="warnings">' +
      AL_ICON + '<strong>' + escapeHtml(top.title) + '</strong><small>' + escapeHtml(top.when) + '</small>' +
      (alerts.length > 1 ? '<small>+' + (alerts.length - 1) + ' más</small>' : '') + '</button>';
    warningsEl.querySelector('.alerts-list').innerHTML = alerts.map(function (a) {
      return '<article class="lv-' + a.level + '"><h3>' + escapeHtml(a.title) + '</h3><p class="when">' + escapeHtml(a.when) + '</p>' +
        (a.description ? '<p>' + escapeHtml(a.description) + '</p>' : '') +
        (a.instruction ? '<p class="advice">' + escapeHtml(a.instruction) + '</p>' : '') +
        '<p class="when">Fuente: AEMET · <a href="https://www.aemet.es/es/eltiempo/prediccion/avisos" rel="noopener" target="_blank">ver el aviso oficial ↗</a></p></article>';
    }).join('');
  }

  function showAlerts() {
    if (warningsEl && warningsEl.showModal && !warningsEl.open) warningsEl.showModal();
  }

  function initAlerts() {
    if (alertLineEl) alertLineEl.addEventListener('click', function (e) { if (e.target.closest('.alert-chip')) showAlerts(); });
    // Un toque en el fondo oscurecido también cierra
    if (warningsEl) warningsEl.addEventListener('click', function (e) { if (e.target === warningsEl) warningsEl.close(); });
  }

  function fetchAlerts() {
    fetch('avisos.json?t=' + Math.floor(Date.now() / 300000))
      .then(function (res) { if (!res.ok) throw new Error('Error de red'); return res.json(); })
      .then(parseAlerts)
      .catch(function () { return null; })
      .then(function (list) {
        // Un fallo de red no borra lo que ya se ve mientras siga vigente
        var next = list || alerts.filter(function (a) { return a.end > Date.now(); });
        var changed = JSON.stringify(next) !== JSON.stringify(alerts);
        alerts = next;
        if (changed) {
          renderAlerts();
          if (fcData && stepIndex('forecast') < revealIdx) renderForecast();
        }
        settle('avisos');
      });
  }

  // ─── Ola de calor ────────────────────────────────────────────────────────────
  // El estado (activa/no activa) lo decide un agente que consulta fuentes
  // oficiales (AEMET, Meteocat) y lo escribe en heatwave_status.json — no se
  // calcula aquí con un umbral local, para evitar discrepancias con lo que
  // dicen las fuentes oficiales.

  // El titular lo redacta un agente a partir de páginas ajenas: nunca como HTML
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function renderHeatwaveBanner(status) {
    if (!heatwaveBannerEl) return;
    if (!status || !status.active) { heatwaveBannerEl.hidden = true; return; }

    heatwaveBannerEl.innerHTML =
      '<span class="heatwave-icon">🔥</span>' +
      '<span class="heatwave-text">Ola de calor' + (status.headline ? ': <strong>' + escapeHtml(status.headline) + '</strong>' : '') + '</span>';
    heatwaveBannerEl.hidden = false;
  }

  function fetchHeatwave() {
    fetch('heatwave_status.json?t=' + Date.now())
      .then(function (res) { if (!res.ok) throw new Error('Error de red'); return res.json(); })
      .then(function (data) { renderHeatwaveBanner(data); })
      .catch(function () {
        if (heatwaveBannerEl) heatwaveBannerEl.hidden = true;
      })
      .then(function () { settle('heatwave'); });
  }

  // ─── Polen ───────────────────────────────────────────────────────────────────

  function aggregatePollenByDay(hourly) {
    if (!hourly || !hourly.time) return [];
    var times = hourly.time;
    var byDay = {};
    for (var i = 0; i < times.length; i++) {
      var dateStr = times[i].slice(0, 10);
      if (!byDay[dateStr]) {
        byDay[dateStr] = {};
        POLLEN_TYPES.forEach(function (t) { byDay[dateStr][t.key] = []; });
      }
      POLLEN_TYPES.forEach(function (t) {
        var arr = hourly[t.key];
        if (!arr || i >= arr.length) return;
        var v = arr[i];
        if (v != null && !isNaN(v)) byDay[dateStr][t.key].push(v);
      });
    }
    var sortedDays = Object.keys(byDay).sort();
    return sortedDays.slice(0, 5).map(function (d) {
      var row = { date: d };
      POLLEN_TYPES.forEach(function (t) {
        var vals = byDay[d][t.key];
        row[t.key] = vals.length ? Math.max.apply(null, vals) : null;
      });
      return row;
    });
  }

  function formatPollenValue(v) {
    if (v == null || isNaN(v)) return '—';
    return v.toFixed(1) + ' gr/m³';
  }

  function renderPollen(dailyRows) {
    if (!dailyRows || dailyRows.length === 0) {
      pollenErrorEl.hidden = false;
      pollenGridEl.innerHTML = '';
      pollenSectionEl.hidden = false;
      return;
    }
    pollenErrorEl.hidden = true;
    pollenGridEl.innerHTML = '';
    dailyRows.forEach(function (day) {
      var card = document.createElement('div');
      card.className = 'pollen-card';
      var rowsHtml = POLLEN_TYPES.map(function (t) {
        return '<div class="pollen-row"><span class="pollen-type">' + t.label + '</span><span class="pollen-value">' + formatPollenValue(day[t.key]) + '</span></div>';
      }).join('');
      card.innerHTML = '<div class="pollen-card-date">' + capitalize(formatDate(day.date)) + '</div>' + rowsHtml;
      pollenGridEl.appendChild(card);
    });
    pollenSectionEl.hidden = false;
  }

  function fetchPollen() {
    var cacheKey = 'meteo-cache-pollen';
    var cached = getCache(cacheKey);
    if (cached) { whenRevealed('pollen', function () { renderPollen(cached); }); settle('pollen'); return; }
    var params = new URLSearchParams({
      latitude: COORDS.lat,
      longitude: COORDS.lon,
      hourly: POLLEN_TYPES.map(function (t) { return t.key; }).join(','),
      timezone: TIMEZONE,
      forecast_days: 5,
      domains: 'cams_europe'
    });
    fetch('https://air-quality-api.open-meteo.com/v1/air-quality?' + params.toString())
      .then(function (res) { if (!res.ok) throw new Error('Error de red'); return res.json(); })
      .then(function (data) {
        if (!data.hourly) throw new Error('Sin datos');
        var rows = aggregatePollenByDay(data.hourly);
        setCache(cacheKey, rows);
        whenRevealed('pollen', function () { renderPollen(rows); });
      })
      .catch(function () {
        whenRevealed('pollen', function () {
          pollenErrorEl.hidden = false;
          pollenGridEl.innerHTML = '';
          pollenSectionEl.hidden = false;
        });
      })
      .then(function () { settle('pollen'); });
  }

  // ─── Estación (today.txt) ────────────────────────────────────────────────────

  function parseStationRow(line) {
    const parts = line.trim().split(',');
    if (parts.length < 9) return null;
    var row = {
      time: parts[0],
      tempOut: parseFloat(parts[1]),
      humidityOut: parseInt(parts[2], 10),
      windSpeed: parseFloat(parts[3]),
      windDeg: parseInt(parts[4], 10),
      windDir: parts[5],
      pressure: parseFloat(parts[6]),
      tempIn: parseFloat(parts[7]),
      humidityIn: parseInt(parts[8], 10)
    };
    if (parts.length >= 14) {
      row.heatIndex = parseFloat(parts[9]);
      row.dewPoint = parseFloat(parts[10]);
      row.windGust = parseFloat(parts[11]);
      row.rainDaily = parseFloat(parts[12]);
      row.barTrend = parts[13];
    }
    return row;
  }

  function formatStationValue(value, unit) {
    if (value == null || isNaN(value)) return '—';
    if (unit === '°C') return value.toFixed(1) + '\u00a0' + unit;
    if (unit === '%') return value + unit;
    if (unit === 'km/h') return value.toFixed(1) + ' ' + unit;
    if (unit === '°') return value + unit;
    if (unit === 'hPa') return value.toFixed(1) + ' ' + unit;
    return String(value);
  }

  // ─── Gráficas de la estación, con el mismo dibujo que el pronóstico ─────────
  var ST_HEIGHT = 170, ST_AXIS = 20;

  function svgLine(x1, y1, x2, y2, cls) {
    return '<line class="' + cls + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>';
  }

  // Selección arrastrando el dedo (o con el ratón o las flechas) sin levantarlo.
  // En CSS la caja lleva touch-action: pan-y, así que deslizar en vertical sigue moviendo la página.
  function scrub(el, pick, step) {
    var at = function (e) {
      var r = el.getBoundingClientRect();
      pick(e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('pointerdown', at);
    el.addEventListener('pointermove', at);
    el.addEventListener('keydown', function (e) {
      var d = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
      if (d === undefined) return;
      e.preventDefault();
      step(d);
    });
  }

  function stationText(series, v) {
    if (v == null) return '—';
    if (series.unit === '%') return Math.round(v) + ' %';
    return fcNum(v, 1) + ' ' + series.unit;
  }

  function niceStep(raw) {
    var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  // Noche según la hora de salida y puesta del sol en la estación
  function nightFlags(history) {
    var rs = solarCalc(new Date(), COORDS.lat, COORDS.lon).riseSet;
    return history.map(function (r) {
      if (!rs) return false;
      var h = parseInt(r.time, 10) + parseInt(r.time.slice(r.time.indexOf(':') + 1), 10) / 60;
      return h < rs.rise || h > rs.set;
    });
  }

  // Con una lectura por minuto la línea es un borrón: media cada 10 minutos.
  // El último punto es la lectura actual, sin promediar, igual que la de la cabecera.
  function tenMinutes(values, history) {
    var out = { values: [], history: [] };
    var end = values.length - 1;
    for (var from = end % 10; from < end; from += 10) {
      var part = values.slice(Math.max(0, from - 10), from).filter(function (v) { return v != null; });
      if (!from) continue;
      out.values.push(part.length ? part.reduce(function (a, b) { return a + b; }, 0) / part.length : null);
      out.history.push(history[from - 1]);
    }
    out.values.push(values[end]);
    out.history.push(history[end]);
    return out;
  }

  function drawSeries(wrap, readout, series, idx, values, history, night) {
    var W = Math.round(wrap.getBoundingClientRect().width) || 300;
    var bins = tenMinutes(values, history), nightAt = {};
    history.forEach(function (r, j) { nightAt[r.time] = night[j]; });
    values = bins.values;
    var H = ST_HEIGHT, BASE = H - ST_AXIS, TOP = 8, LEFT = 34, n = values.length;
    var valid = values.filter(function (v) { return v != null; });
    var min = Math.min.apply(null, valid), max = Math.max.apply(null, valid);
    var lo, hi;
    if (series.unit === '%') { lo = 0; hi = 100; }
    else if (series.unit === 'km/h' || series.unit === 'mm') { lo = 0; hi = Math.max(max * 1.15, series.unit === 'mm' ? 2 : 5); }
    else { var pad = (max - min) * 0.15 || 1; lo = min - pad * 2; hi = max + pad; }
    var x = function (i) { return LEFT + (n > 1 ? i / (n - 1) : 0) * (W - LEFT); };
    var y = function (v) { return BASE - (v - lo) / (hi - lo) * (BASE - TOP); };

    var ridge = '';
    values.forEach(function (v, i) {
      if (v != null) ridge += (ridge ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
    });
    var first = values.findIndex(function (v) { return v != null; });
    var last = n - 1;
    while (values[last] == null) last--;
    var area = ridge + 'L' + x(last).toFixed(1) + ' ' + BASE + 'L' + x(first).toFixed(1) + ' ' + BASE + 'Z';
    var id = 'st' + idx;

    var svg = '<defs><path id="' + id + '-r" d="' + ridge + '"/><clipPath id="' + id + '-c"><path d="' + area + '"/></clipPath>' +
      '<pattern id="' + id + '-h" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>';
    var from = null;
    for (var i = 0; i <= n; i++) {
      if (i < n && nightAt[bins.history[i].time]) { if (from === null) from = i; }
      else if (from !== null) {
        svg += '<rect x="' + x(from) + '" y="' + TOP + '" width="' + (x(i - 1) - x(from)) + '" height="' + (BASE - TOP) + '" fill="url(#' + id + '-h)"/>';
        from = null;
      }
    }
    var step = niceStep((hi - lo) / 4), dec = step < 1 ? (step < 0.2 ? 2 : 1) : 0;
    for (var l = Math.ceil(lo / step) * step; l <= hi + 1e-9; l += step) {
      if (y(l) < TOP + 3) continue;
      svg += svgLine(LEFT, y(l), W, y(l), 'grid') + '<text class="ylab" x="' + (LEFT - 4) + '" y="' + (y(l) + 4) + '">' + fcNum(l, dec) + '</text>';
    }
    svg += '<path class="land" d="' + area + '"/><g clip-path="url(#' + id + '-c)">';
    for (var k = 1; series.key !== 'windSpeed' && k <= 8; k++) svg += '<use class="contour" href="#' + id + '-r" y="' + k * 14 + '"/>';
    svg += '</g><use class="ridge ' + series.tone + '" href="#' + id + '-r"/>';

    var every = W < 250 ? 6 : 4;
    // Marcas de hora: se colocan según su posición en la serie completa
    var at = function (j) { return LEFT + j / Math.max(1, history.length - 1) * (W - LEFT); };
    history.forEach(function (r, j) {
      var h = parseInt(r.time, 10);
      if (!/:00/.test(r.time) || h % every) return;
      svg += svgLine(at(j), TOP, at(j), BASE, h === 0 ? 'daybreak' : 'hourline');
      if (at(j) > LEFT + 8 && at(j) < W - 10) svg += '<text class="hour" x="' + at(j) + '" y="' + (H - 6) + '">' + String(h).padStart(2, '0') + 'h</text>';
    });
    svg += svgLine(LEFT, TOP, LEFT, BASE, 'cursor') + '<circle class="marker" r="4.5"/>';

    wrap.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + svg + '</svg>';
    var cursor = wrap.querySelector('.cursor'), marker = wrap.querySelector('.marker');
    var sel = last;
    function select(j) {
      sel = Math.max(first, Math.min(last, j));
      var v = values[sel];
      cursor.setAttribute('x1', x(sel));
      cursor.setAttribute('x2', x(sel));
      marker.style.display = v == null ? 'none' : '';
      if (v != null) { marker.setAttribute('cx', x(sel)); marker.setAttribute('cy', y(v)); }
      readout.innerHTML = '<strong>' + fcEsc(bins.history[sel].time) + '</strong> <span class="' + series.tone + '">' + stationText(series, v) + '</span>';
      wrap.setAttribute('aria-valuenow', sel);
      wrap.setAttribute('aria-valuetext', bins.history[sel].time + ': ' + stationText(series, v));
    }
    wrap.setAttribute('aria-valuemax', n - 1);
    select(last);
    wrap._select = select;
    wrap._pick = function (px) { select(Math.round((px - LEFT) / (W - LEFT) * (n - 1))); };
    wrap._step = function (d) { select(sel + d); };
  }

  // Rosa de los vientos: cuánto tiempo ha soplado de cada dirección
  var ROSE_NAMES = ['Tramuntana', 'Gregal', 'Llevant', 'Xaloc', 'Migjorn', 'Llebeig', 'Ponent', 'Mestral'];
  var ROSE_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

  function drawRose(wrap, readout, values, subtitle) {
    var W = Math.round(wrap.getBoundingClientRect().width) || 300, H = ST_HEIGHT;
    var cx = W / 2, cy = H / 2, R = Math.min(cx, cy) - 16;
    var counts = [0, 0, 0, 0, 0, 0, 0, 0], total = 0;
    values.forEach(function (v) {
      if (v == null) return;
      counts[Math.round((((v % 360) + 360) % 360) / 45) % 8]++;
      total++;
    });
    var top = Math.max.apply(null, counts) || 1;
    var pt = function (deg, r) { return (cx + Math.sin(deg * Math.PI / 180) * r).toFixed(1) + ' ' + (cy - Math.cos(deg * Math.PI / 180) * r).toFixed(1); };
    var svg = '';
    [0.25, 0.5, 0.75, 1].forEach(function (f) { svg += '<circle class="ring" cx="' + cx + '" cy="' + cy + '" r="' + R * f + '"/>'; });
    for (var s = 0; s < 8; s++) {
      var p = pt(s * 45, R).split(' ');
      svg += svgLine(cx, cy, p[0], p[1], 'grid');
      var t = pt(s * 45, R + 9).split(' ');
      svg += '<text class="card" x="' + t[0] + '" y="' + (+t[1] + 4) + '">' + ROSE_POINTS[s] + '</text>';
    }
    counts.forEach(function (c, i) {
      if (!c) return;
      var r = c / top * R;
      svg += '<path class="petal" data-s="' + i + '" d="M' + cx + ' ' + cy + 'L' + pt(i * 45 - 22.5, r) + 'A' + r + ' ' + r + ' 0 0 1 ' + pt(i * 45 + 22.5, r) + 'Z"/>';
    });
    wrap.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + svg + '</svg>';
    var petals = wrap.querySelectorAll('.petal');
    var sel = counts.indexOf(top);
    function select(i, initial) {
      sel = ((i % 8) + 8) % 8;
      petals.forEach(function (p) { p.classList.toggle('on', +p.dataset.s === sel); });
      var text = ROSE_NAMES[sel] + ' (' + ROSE_POINTS[sel] + ') · ' + Math.round(counts[sel] / (total || 1) * 100) + ' % del tiempo';
      readout.innerHTML = initial && subtitle ? '<strong>Ahora ' + fcEsc(subtitle.replace(/W/g, 'O')) + '</strong> <span>más frecuente: ' + ROSE_POINTS[sel] + '</span>' : '<strong>' + text + '</strong>';
      wrap.setAttribute('aria-valuenow', sel);
      wrap.setAttribute('aria-valuetext', text);
    }
    wrap.setAttribute('aria-valuemax', 7);
    select(sel, true);
    wrap._pick = function (px, py) {
      select(Math.round((Math.atan2(px - cx, cy - py) * 180 / Math.PI + 360) / 45));
    };
    wrap._step = function (d) { if (isFinite(d)) select(sel + d); };
  }

  function renderHistoryCharts(history) {
    if (!history || history.length === 0) return;
    historySectionEl.hidden = false;
    historyGridEl.innerHTML = '';

    // Primero todas las tarjetas; se miden y dibujan después, de una vez
    var items = [];
    HISTORY_SERIES.forEach(function (series, idx) {
      var values = history.map(function (r) {
        var v = r[series.key];
        return (v != null && !isNaN(v)) ? v : null;
      });
      if (!values.some(function (v) { return v != null; })) return;
      var card = document.createElement('div');
      card.className = 'history-card';
      card.innerHTML = '<div class="history-card-title">' + series.title + '</div><p class="history-readout"></p>' +
        '<div class="history-chart" tabindex="0" role="slider" aria-label="' + series.title + ', últimas 24 horas" aria-valuemin="0"></div>';
      historyGridEl.appendChild(card);
      var wrap = card.querySelector('.history-chart');
      scrub(wrap, function (px, py) { if (wrap._pick) wrap._pick(px, py); }, function (d) { if (wrap._step) wrap._step(d); });
      items.push({ series: series, idx: idx, values: values, wrap: wrap, readout: card.querySelector('.history-readout') });
    });

    var night = nightFlags(history);
    var width = 0;
    function draw() {
      if (!items.length) return;
      var w = Math.round(items[0].wrap.getBoundingClientRect().width);
      if (!w || w === width) return;
      width = w;
      items.forEach(function (it) {
        if (it.series.windArrows) {
          var last = history[history.length - 1];
          drawRose(it.wrap, it.readout, it.values, last && last.windDir);
        } else {
          drawSeries(it.wrap, it.readout, it.series, it.idx, it.values, history, night);
        }
      });
    }
    requestAnimationFrame(draw);
    if (window.ResizeObserver && items.length) {
      if (historyObserver) historyObserver.disconnect();
      historyObserver = new ResizeObserver(function () { requestAnimationFrame(draw); });
      historyObserver.observe(items[0].wrap);
    }
  }
  var historyObserver = null;

  function datePath(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '/' + m + '/' + day + '/today.txt';
  }

  function fetchStation() {
    var now = new Date();
    var yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    var todayFetch = sessionFetch('today.txt?t=' + Date.now())
      .then(function (r) { return r.ok ? r.text() : ''; })
      .catch(function () { return ''; });

    var yesterdayFetch = sessionFetch(datePath(yesterday) + '?t=' + Date.now())
      .then(function (r) { return r.ok ? r.text() : ''; })
      .catch(function () { return ''; });

    Promise.all([yesterdayFetch, todayFetch])
      .then(function (texts) {
        var all = [];
        texts.forEach(function (text) {
          if (!text) return;
          text.trim().split('\n').forEach(function (l) {
            var row = parseStationRow(l);
            if (row) all.push(row);
          });
        });
        if (all.length > 1440) all = all.slice(all.length - 1440);
        if (all.length === 0) return;
        whenRevealed('history', function () { renderHistoryCharts(all); });
      })
      .catch(function (err) {
        console.error('Error cargando datos de estación:', err);
      })
      .then(function () { settle('history'); });
  }

  // ─── Noticias ────────────────────────────────────────────────────────────────

  // ─── Init ────────────────────────────────────────────────────────────────────

  initAlerts();
  fetchAlerts();
  fetchIndexJson();
  initForecastTabs();
  fetchForecast();
  fetchHeatwave();
  fetchPollen();
  fetchStation();
  setInterval(function () {
    fetchIndexJson();
    fetchStation();
  }, 60000);
  setInterval(fetchForecast, 15 * 60 * 1000);
  setInterval(fetchAlerts, 5 * 60 * 1000);

  var wzImg = document.getElementById('wz-ens-img');
  function loadWzImg() {
    if (!wzImg || !wzImg.dataset.src || wzImg.src) return;
    var today = new Date();
    var dateStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    wzImg.src = wzImg.dataset.src.replace('DATE', dateStr);
  }

  // Los diagramas van al final: se muestran cuando ya está todo lo de encima y la
  // imagen (177 KiB, de terceros) solo se pide cuando se acerca a la pantalla.
  whenRevealed('diagrams', function () {
    if (diagramsEl) diagramsEl.hidden = false;
    if (!wzImg) return;
    if (!('IntersectionObserver' in window)) { loadWzImg(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); loadWzImg(); }
    }, { rootMargin: '300px' });
    io.observe(wzImg);
  });

  // Facade: don't load the heavy Windy embed (JS/CSS) until the user asks for it
  var windyFacade = document.getElementById('windy-facade');
  if (windyFacade) {
    var loadWindy = function () {
      var iframe = document.createElement('iframe');
      iframe.className = 'diagram-iframe';
      iframe.title = 'Windy - Radar';
      iframe.src = windyFacade.dataset.src;
      windyFacade.replaceWith(iframe);
    };
    windyFacade.addEventListener('click', loadWindy);
    windyFacade.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        loadWindy();
      }
    });
  }

  function updateThemeLabel() {
    var btn = document.getElementById('theme-toggle');
    var label = btn && btn.querySelector('.theme-toggle-label');
    if (label) label.textContent = document.body.classList.contains('theme-light') ? 'Modo oscuro' : 'Modo claro';
  }

  var themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    updateThemeLabel();
    themeBtn.addEventListener('click', function () {
      document.body.classList.toggle('theme-light');
      localStorage.setItem(THEME_KEY, document.body.classList.contains('theme-light') ? 'light' : 'dark');
      updateThemeLabel();
      fetchStation();
    });
  }
})();
