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
    { name: 'hero', needs: ['index', 'heatwave'] },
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
    ['index', 'heatwave', 'history', 'forecast', 'pollen'].forEach(settle);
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
    { key: 'tempOut', title: 'Temp. exterior', unit: '°C' },
    { key: 'humidityOut', title: 'Humedad exterior', unit: '%' },
    { key: 'windSpeed', title: 'Viento', unit: 'km/h' },
    { key: 'windDeg', title: 'Dirección viento', unit: '°', subtitleKey: 'windDir', windArrows: true },
    { key: 'pressure', title: 'Presión', unit: 'hPa' },
    { key: 'tempIn', title: 'Temp. interior', unit: '°C' },
    { key: 'humidityIn', title: 'Humedad interior', unit: '%' },
    { key: 'rainDaily', title: 'Lluvia acumulada', unit: 'mm' }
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
  function renderProfile() {
    var hrs = fcData.hours.slice(0, 48).filter(function (h) { return h.temp != null; });
    var n = hrs.length;
    if (n < 2) return;
    var STEP = 32, RELIEF = 160, TOP = 34, BASE = TOP + RELIEF, SKY = 26, PROB = 20, WIND = 44;
    var anyRain = hrs.some(function (h) { return h.precip > 0; });
    var RAIN = anyRain ? 56 : 8; // sin lluvia prevista, su franja desaparece
    var W = n * STEP, H = BASE + SKY + PROB + RAIN + WIND + 22;
    var PROBTOP = BASE + SKY, RAINTOP = PROBTOP + PROB, WINDTOP = RAINTOP + RAIN;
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
      '<text class="wet unit" x="26" y="' + (PROBTOP + 15) + '">%</text>' +
      (anyRain ? '<text class="wet unit" x="26" y="' + (RAINTOP + 14) + '">mm</text>' : '') +
      '<text class="unit" x="28" y="' + (WINDTOP + 36) + '">km/h</text>';

    var svg = '<defs><clipPath id="fc-terrain"><path d="' + area + '"/></clipPath>' +
      '<pattern id="fc-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>';
    hrs.forEach(function (h, i) {
      if (!h.is_day) svg += '<rect x="' + i * STEP + '" y="' + (TOP - 14) + '" width="' + (STEP + 0.5) + '" height="' + (BASE - TOP + 14) + '" fill="url(#fc-hatch)"/>';
    });
    levels.forEach(function (l) { svg += '<line class="grid" x1="0" x2="' + W + '" y1="' + y(l) + '" y2="' + y(l) + '"/>'; });
    svg += '<path class="land" d="' + area + '"/><g clip-path="url(#fc-terrain)">';
    for (var k = 1; k <= 12; k++) svg += '<path class="contour" d="' + ridge + '" transform="translate(0 ' + k * 14 + ')"/>';
    svg += '</g><rect class="column" x="0" y="' + (TOP - 14) + '" width="' + STEP + '" height="' + (H - TOP + 14) + '"/>';
    for (var i = 1; i < n; i++) svg += '<line class="hourline" x1="' + i * STEP + '" x2="' + i * STEP + '" y1="' + (TOP - 14) + '" y2="' + H + '"/>';
    svg += '<path class="ridge" d="' + ridge + '"/>';
    hrs.forEach(function (h, i) {
      var cx = x(i), mm = h.precip || 0;
      if (h.t.slice(11, 13) === '00') {
        var day = new Date(h.t.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' });
        svg += '<line class="daybreak" x1="' + i * STEP + '" x2="' + i * STEP + '" y1="8" y2="' + H + '"/><text class="dayname" x="' + (i * STEP + 5) + '" y="12">' + fcEsc(day) + '</text>';
      }
      var name = fcIconName({ code: h.sky.code, night: !h.is_day });
      svg += '<g class="skyicon" transform="translate(' + (cx - 11) + ' ' + (BASE + 3) + ')"><title>' + fcEsc(h.sky.label) + '</title>' + fcIcon(name, 22) + '</g>';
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
    var table = '<table><caption>Pronóstico hora a hora</caption><thead><tr><th scope="col">Hora</th><th scope="col">Temperatura</th><th scope="col">Cielo</th><th scope="col">Lluvia</th><th scope="col">Probabilidad</th><th scope="col">Viento</th></tr></thead><tbody>' +
      hrs.map(function (h) {
        return '<tr><th scope="row">' + fcWhen(h.t, true) + '</th><td>' + fcNum(h.temp) + ' grados</td><td>' + fcEsc(h.sky.label) + '</td><td>' + fcNum(h.precip || 0, 1) + ' mm</td><td>' + fcNum(h.pop || 0) + ' %</td><td>' + fcEsc(h.wind_dir || '') + ' ' + fcNum(h.wind) + ' km/h</td></tr>';
      }).join('') + '</tbody></table>';

    summaryEl.innerHTML =
      '<p class="fc-text">' + fcSummaryText(fcData.summary) + '</p>' +
      '<p class="readout"></p>' +
      '<div class="profile"><div class="chart">' +
        '<svg class="axis" width="30" height="' + H + '" aria-hidden="true">' + axis + '</svg>' +
        '<div class="scroll" tabindex="0" role="slider" aria-label="Hora del pronóstico" aria-valuemin="0" aria-valuemax="' + (n - 1) + '">' +
          '<svg class="plot" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + svg + '</svg>' +
        '</div></div>' +
        '<ul class="legend">' + seen.map(function (s) { return '<li>' + s.icons.map(function (i) { return fcIcon(i, 18); }).join('') + ' ' + s.label + '</li>'; }).join('') + '</ul>' +
      '</div><div class="sr-only">' + table + '</div>';

    var box = summaryEl.querySelector('.scroll'), plot = summaryEl.querySelector('.plot'), read = summaryEl.querySelector('.readout');
    var column = plot.querySelector('.column'), marker = plot.querySelector('.marker'), labels = plot.querySelectorAll('.hour');
    var sel = 0;
    function select(i) {
      sel = Math.max(0, Math.min(n - 1, i));
      var h = hrs[sel];
      column.setAttribute('x', sel * STEP);
      marker.setAttribute('cx', x(sel));
      marker.setAttribute('cy', y(h.temp));
      labels.forEach(function (l, k) { l.classList.toggle('on', k === sel); });
      var parts = ['<strong>' + fcWhen(h.t) + '</strong>', '<span class="hot">' + fcNum(h.temp, 1) + ' °C</span>', '<span>sens. ' + fcNum(h.feels, 1) + '°</span>',
        '<span>' + fcEsc(h.sky.label) + '</span>', '<span class="wet">' + fcNum(h.precip || 0, 1) + ' mm · ' + fcNum(h.pop || 0) + ' % prob.</span>',
        '<span>' + fcEsc(h.wind_dir || '') + ' ' + fcNum(h.wind) + ' km/h, rachas ' + fcNum(h.gust) + '</span>',
        '<span>hum. ' + fcNum(h.hum) + ' %</span>', '<span>nubes ' + fcNum(h.cloud) + ' %</span>', '<span>' + fcNum(h.pressure) + ' hPa</span>',
        '<span>UV ' + fcNum(h.uv, 1) + '</span>', h.freezing != null ? '<span>isoterma 0° ' + Math.round(h.freezing) + ' m</span>' : '',
        h.pop_storm ? '<span>tormenta ' + fcNum(h.pop_storm) + ' %</span>' : ''];
      read.innerHTML = parts.join(' ');
      box.setAttribute('aria-valuenow', sel);
      box.setAttribute('aria-valuetext', fcWhen(h.t, true) + ': ' + fcNum(h.temp, 1) + ' grados, ' + h.sky.label);
    }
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

  // ─── 7 días en lista, con la horquilla de temperaturas sobre la semana ──────
  function renderWeek() {
    var days = fcData.days.filter(function (d) { return d.tmin != null && d.tmax != null; });
    if (!days.length) return;
    var low = Math.min.apply(null, days.map(function (d) { return d.tmin; }));
    var span = Math.max.apply(null, days.map(function (d) { return d.tmax; })) - low || 1;
    var today = new Date().toLocaleDateString('sv-SE', { timeZone: TIMEZONE });
    weekEl.innerHTML = '<ol class="week">' + days.map(function (d) {
      var date = new Date(d.date + 'T12:00:00');
      var label = d.date === today ? 'Hoy' : date.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });
      var rain = d.precip > 0;
      var sentence = (d.date === today ? 'Hoy' : date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })) + ': ' + d.sky.label +
        ', mínima ' + fcNum(d.tmin) + ' y máxima ' + fcNum(d.tmax) + ' grados, ' + (rain ? fcNum(d.precip, 1) + ' milímetros de lluvia' : 'sin lluvia apreciable') +
        (d.pop != null ? ', probabilidad ' + fcNum(d.pop) + ' por ciento' : '') + '. Viento de hasta ' + fcNum(d.wind) + ' kilómetros por hora.';
      return '<li><p class="sr-only">' + fcEsc(sentence) + '</p><div class="cols" aria-hidden="true">' +
        '<span class="day">' + label + '</span>' + fcIcon(fcIconName({ code: d.sky.code }), 24) +
        '<span class="min">' + fcNum(d.tmin) + '°</span>' +
        '<span class="range"><i style="left:' + (d.tmin - low) / span * 100 + '%;right:' + (100 - (d.tmax - low) / span * 100) + '%"></i></span>' +
        '<span class="max">' + fcNum(d.tmax) + '°</span>' +
        '<span class="wet' + (rain ? '' : ' dry') + '">' + (rain ? fcNum(d.precip, 1) + ' mm' : '—') + (d.pop != null ? '<small>' + fcNum(d.pop) + ' %</small>' : '') + '</span>' +
        '<span class="blow">' + fcEsc(d.wind_dir || '') + ' ' + fcNum(d.wind) + ' km/h</span></div></li>';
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
    renderProfile();
    renderWeek();
    var src = fcData.sources || {};
    var names = [];
    if (src.aemet && src.aemet.ok) names.push('AEMET');
    if (src.ecmwf && src.ecmwf.ok) names.push('ECMWF');
    if (src.icon && src.icon.ok) names.push('DWD ICON');
    if (src.arome && src.arome.ok) names.push('Météo-France (AROME)');
    if (src['open-meteo'] && src['open-meteo'].ok) names.push('Open-Meteo');
    var upd = fcData.updated ? new Date(fcData.updated).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '';
    fcSourcesEl.textContent = 'Fuentes: ' + names.join(' · ') + (upd ? ' · actualizado a las ' + upd : '') + '. Cielo y probabilidad de lluvia: AEMET. Cantidad de lluvia: media de los modelos ECMWF, ICON y AROME. Pronóstico orientativo; los avisos oficiales están en AEMET y Meteocat.';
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

  function getChartColors() {
    var s = getComputedStyle(document.body);
    return {
      text: s.getPropertyValue('--text-muted').trim() || '#8b9cb3',
      grid: s.getPropertyValue('--border').trim() || 'rgba(255,255,255,0.08)',
      line: s.getPropertyValue('--accent').trim() || '#3b9b7a'
    };
  }

  // ─── D3 History Charts ───────────────────────────────────────────────────────

  function renderHistoryCharts(history) {
    if (!history || history.length === 0) return;
    historySectionEl.hidden = false;
    historyGridEl.innerHTML = '';
    var colors = getChartColors();

    // Pass 1 (write): build and append every card up front, no reads in between.
    var items = [];
    HISTORY_SERIES.forEach(function (series, idx) {
      var values = history.map(function (r) {
        var v = r[series.key];
        return (v != null && !isNaN(v)) ? v : null;
      });
      var hasData = values.some(function (v) { return v != null; });
      if (!hasData) return;

      var isWindDir = series.windArrows === true;

      var card = document.createElement('div');
      card.className = 'history-card';
      var subtitle = series.subtitleKey && history[history.length - 1]
        ? history[history.length - 1][series.subtitleKey] : '';
      card.innerHTML =
        '<div class="history-card-title">' + series.title + '</div>' +
        (subtitle ? '<div class="history-card-subtitle">' + subtitle + '</div>' : '') +
        '<div class="history-chart-wrap" id="history-wrap-' + idx + '"></div>';
      historyGridEl.appendChild(card);

      items.push({ series: series, idx: idx, values: values, isWindDir: isWindDir });
    });

    // Defer rendering until the cards are in DOM
    requestAnimationFrame(function () {
      // Pass 2 (read): measure every wrap together, before any chart writes to the DOM.
      items.forEach(function (item) {
        var wrap = document.getElementById('history-wrap-' + item.idx);
        if (!wrap) return;
        var rect = wrap.getBoundingClientRect();
        item.wrap = wrap;
        item.totalW = rect.width || 300;
        item.totalH = rect.height || 200;
      });

      // Pass 3 (write): build every chart using the cached measurements.
      items.forEach(function (item) {
        var series = item.series, isWindDir = item.isWindDir, values = item.values;
        var wrap = item.wrap;
        if (!wrap) return;

        var totalW = item.totalW;
        var totalH = item.totalH;
        var margin = { top: 8, right: 8, bottom: 20, left: isWindDir ? 4 : 30 };
        var width = totalW - margin.left - margin.right;
        var height = totalH - margin.top - margin.bottom;
        var n = history.length;

        // X scale (index-based)
        var xScale = d3.scaleLinear().domain([0, n - 1]).range([0, width]);

        // Y scale
        var validVals = values.filter(function (v) { return v != null; });
        var yMin, yMax;
        if (isWindDir) {
          yMin = 0; yMax = 1;
        } else if (series.unit === '%') {
          yMin = 0; yMax = 100;
        } else {
          var vMin = d3.min(validVals);
          var vMax = d3.max(validVals);
          var pad = (vMax - vMin) * 0.1 || 1;
          yMin = vMin - pad;
          yMax = vMax + pad;
        }
        var yScale = d3.scaleLinear().domain([yMin, yMax]).range([height, 0]);

        // Build SVG
        var svgEl = d3.select(wrap).append('svg')
          .attr('width', '100%')
          .attr('height', totalH)
          .attr('viewBox', '0 0 ' + totalW + ' ' + totalH)
          .attr('preserveAspectRatio', 'none');

        var g = svgEl.append('g')
          .attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');

        // Determine X tick step from pixel width
        var step = totalW < 400 ? 6 : totalW < 600 ? 3 : 2;

        // Collect X tick positions (indices where time is HH:00 and H % step === 0)
        var xTicks = [];
        history.forEach(function (r, i) {
          var label = r.time;
          if (!label) return;
          var colon = label.indexOf(':');
          if (colon < 0) return;
          if (parseInt(label.slice(colon + 1), 10) !== 0) return;
          var h = parseInt(label.slice(0, colon), 10);
          if (h % step === 0) xTicks.push({ i: i, label: label.slice(0, colon + 3) });
        });

        // Grid horizontal lines (from Y axis, skip for windDir)
        if (!isWindDir) {
          var yAxisTicks = yScale.ticks(5);
          yAxisTicks.forEach(function (t) {
            g.append('line')
              .attr('x1', 0).attr('y1', yScale(t))
              .attr('x2', width).attr('y2', yScale(t))
              .attr('stroke', colors.grid)
              .attr('stroke-width', 1);
          });
        }

        if (isWindDir) {
          // Rosa de los vientos — barras radiales por frecuencia de dirección
          var sectors = 8;
          var sectorAngle = 360 / sectors;
          var counts = new Array(sectors).fill(0);
          values.forEach(function (v) {
            if (v == null) return;
            var s = Math.round(((v % 360) + 360) / sectorAngle) % sectors;
            counts[s]++;
          });
          var maxCount = d3.max(counts) || 1;
          var cx2 = width / 2;
          var cy2 = height / 2;
          var maxR = Math.min(cx2, cy2) - 18;
          var roseG = g.append('g').attr('transform', 'translate(' + cx2 + ',' + cy2 + ')');
          var cardinals = ['N','NE','E','SE','S','SW','W','NW'];
          var roseColors = ['#5b9bd5','#6ab187','#4caf6e','#f0b429','#e07b39','#d94f4f','#9b59b6','#7090c0'];

          // Círculos de referencia (25%, 50%, 75%, 100%)
          [0.25, 0.5, 0.75, 1].forEach(function (f) {
            roseG.append('circle')
              .attr('r', maxR * f)
              .attr('fill', 'none')
              .attr('stroke', colors.grid)
              .attr('stroke-width', 1);
          });
          // Líneas de ejes
          cardinals.forEach(function (_, si) {
            var angle = (si * sectorAngle - 90) * Math.PI / 180;
            roseG.append('line')
              .attr('x1', 0).attr('y1', 0)
              .attr('x2', Math.cos(angle) * maxR)
              .attr('y2', Math.sin(angle) * maxR)
              .attr('stroke', colors.grid)
              .attr('stroke-width', 1);
          });
          var windNames = ['Tramuntana','Gregal','Llevant','Xaloc','Migjorn','Llebeig','Ponent','Mestral'];

          // Tooltip element
          var roseTooltip = d3.select(wrap).append('div')
            .style('position', 'absolute')
            .style('pointer-events', 'none')
            .style('background', 'var(--surface)')
            .style('border', '1px solid ' + colors.line)
            .style('border-radius', '6px')
            .style('padding', '5px 10px')
            .style('font-size', '12px')
            .style('font-family', 'JetBrains Mono, monospace')
            .style('font-weight', '600')
            .style('color', colors.text)
            .style('white-space', 'nowrap')
            .style('opacity', '0')
            .style('transition', 'opacity 0.15s');

          // Barras por sector
          counts.forEach(function (c, si) {
            if (c === 0) return;
            var r = (c / maxCount) * maxR;
            var startAngle = (si * sectorAngle - sectorAngle / 2 - 90) * Math.PI / 180;
            var endAngle   = (si * sectorAngle + sectorAngle / 2 - 90) * Math.PI / 180;
            var arc = d3.arc()
              .innerRadius(0)
              .outerRadius(r)
              .startAngle(startAngle + Math.PI / 2)
              .endAngle(endAngle + Math.PI / 2);
            var pct = Math.round((c / values.filter(function(v){return v!=null;}).length) * 100);
            roseG.append('path')
              .attr('d', arc())
              .attr('fill', roseColors[si])
              .attr('opacity', 0.85)
              .style('cursor', 'pointer')
              .on('mouseenter', function (event) {
                var wrapRect = wrap.getBoundingClientRect();
                var ex = event.clientX - wrapRect.left + 10;
                var ey = event.clientY - wrapRect.top - 10;
                roseTooltip
                  .html('<span style="color:' + roseColors[si] + '">' + windNames[si] + '</span> (' + cardinals[si] + ')' +
                        '<br><span style="font-weight:400;font-size:11px">' + pct + '% del temps</span>')
                  .style('left', ex + 'px')
                  .style('top', ey + 'px')
                  .style('opacity', '1');
              })
              .on('mousemove', function (event) {
                var wrapRect = wrap.getBoundingClientRect();
                roseTooltip
                  .style('left', (event.clientX - wrapRect.left + 10) + 'px')
                  .style('top', (event.clientY - wrapRect.top - 10) + 'px');
              })
              .on('mouseleave', function () {
                roseTooltip.style('opacity', '0');
              });
          });
          // Etiquetas cardinales
          cardinals.forEach(function (lbl, si) {
            var angle = (si * sectorAngle - 90) * Math.PI / 180;
            var labelR = maxR + 13;
            roseG.append('text')
              .attr('x', Math.cos(angle) * labelR)
              .attr('y', Math.sin(angle) * labelR + 4)
              .attr('text-anchor', 'middle')
              .attr('font-size', '10')
              .attr('font-weight', '700')
              .attr('font-family', 'JetBrains Mono, monospace')
              .attr('fill', roseColors[si])
              .text(lbl);
          });

        } else {
          // X tick labels
          xTicks.forEach(function (t) {
            g.append('text')
              .attr('x', xScale(t.i))
              .attr('y', height + 15)
              .attr('text-anchor', 'middle')
              .attr('font-size', '10')
              .attr('font-family', 'JetBrains Mono, monospace')
              .attr('fill', colors.text)
              .text(t.label);
          });

          var lineData = values.map(function (v, i) { return { i: i, v: v }; });

          // Area fill
          var area = d3.area()
            .defined(function (d) { return d.v != null; })
            .x(function (d) { return xScale(d.i); })
            .y0(height)
            .y1(function (d) { return yScale(d.v); })
            .curve(d3.curveCatmullRom.alpha(0.5));

          g.append('path')
            .datum(lineData)
            .attr('d', area)
            .attr('fill', colors.line + '18');

          if (series.unit === '°C') {
            // Color según la temperatura: un único path con degradado vertical
            // (antes, una línea SVG por lectura: ~1.440 elementos por gráfica).
            var gradId = 'temp-grad-' + item.idx;
            var grad = svgEl.append('defs').append('linearGradient')
              .attr('id', gradId)
              .attr('gradientUnits', 'userSpaceOnUse')
              .attr('x1', 0).attr('x2', 0)
              .attr('y1', yScale(yMax)).attr('y2', yScale(yMin));
            for (var k = 0; k <= 10; k++) {
              var tv = yMax - (yMax - yMin) * k / 10;
              grad.append('stop').attr('offset', (k * 10) + '%').attr('stop-color', tempColor(tv));
            }
            g.append('path')
              .datum(lineData)
              .attr('d', d3.line()
                .defined(function (d) { return d.v != null; })
                .x(function (d) { return xScale(d.i); })
                .y(function (d) { return yScale(d.v); }))
              .attr('fill', 'none')
              .attr('stroke', 'url(#' + gradId + ')')
              .attr('stroke-width', 1.5)
              .attr('stroke-linejoin', 'round')
              .attr('stroke-linecap', 'round');
          } else {
            var line = d3.line()
              .defined(function (d) { return d.v != null; })
              .x(function (d) { return xScale(d.i); })
              .y(function (d) { return yScale(d.v); })
              .curve(d3.curveCatmullRom.alpha(0.5));

            g.append('path')
              .datum(lineData)
              .attr('d', line)
              .attr('fill', 'none')
              .attr('stroke', colors.line)
              .attr('stroke-width', 1.5);
          }

          // Y axis labels (left, max 5 ticks). Rango muy estrecho (p.ej. temp.
          // interior variando 2°C en un día) hace que D3 elija un paso
          // fraccionario (0.5, 0.2...) — redondear siempre a entero con
          // Math.round producía etiquetas duplicadas ("33°/33°", "32°/32°",
          // bug real detectado 2026-08-08). Usamos tantos decimales como
          // pida el paso real entre ticks, no un redondeo fijo.
          var yTicks = yScale.ticks(5);
          var yTickStep = yTicks.length > 1 ? Math.abs(yTicks[1] - yTicks[0]) : 1;
          var yDecimals = yTickStep < 1 ? (yTickStep < 0.2 ? 2 : 1) : 0;
          yTicks.forEach(function (t) {
            var label;
            if (series.unit === '°C') label = t.toFixed(yDecimals) + '°';
            else if (series.unit === '%') label = t.toFixed(yDecimals) + '%';
            else label = t.toFixed(yDecimals);
            g.append('text')
              .attr('x', -4)
              .attr('y', yScale(t) + 4)
              .attr('text-anchor', 'end')
              .attr('font-size', '10')
              .attr('font-family', 'JetBrains Mono, monospace')
              .attr('fill', colors.text)
              .text(label);
          });

          // Tooltip overlay
          var tooltipLine = g.append('line')
            .attr('y1', 0).attr('y2', height)
            .attr('stroke', colors.text)
            .attr('stroke-width', 1)
            .attr('stroke-dasharray', '3,3')
            .attr('opacity', 0)
            .attr('pointer-events', 'none');

          var tooltipDot = g.append('circle')
            .attr('r', 4)
            .attr('fill', colors.line)
            .attr('stroke', colors.text)
            .attr('stroke-width', 1.5)
            .attr('opacity', 0)
            .attr('pointer-events', 'none');

          var tooltipBox = g.append('g').attr('opacity', 0).attr('pointer-events', 'none');
          var tooltipRect = tooltipBox.append('rect')
            .attr('rx', 4).attr('ry', 4)
            .attr('fill', 'var(--surface)')
            .attr('stroke', colors.line)
            .attr('stroke-width', 1);
          var tooltipText = tooltipBox.append('text')
            .attr('font-size', '11')
            .attr('font-family', 'JetBrains Mono, monospace')
            .attr('font-weight', '600')
            .attr('fill', colors.text);

          svgEl.append('rect')
            .attr('width', totalW).attr('height', totalH)
            .attr('fill', 'none')
            .attr('pointer-events', 'all')
            .on('mousemove', function (event) {
              var mx = (event.offsetX || d3.pointer(event, this)[0]) - margin.left;
              var idx0 = Math.round(xScale.invert(mx));
              idx0 = Math.max(0, Math.min(n - 1, idx0));
              var v = values[idx0];
              if (v == null) return;
              var cx = xScale(idx0);
              var cy = yScale(v);
              var labelStr;
              if (series.unit === '°C') labelStr = v.toFixed(1) + '\u00a0°C';
              else if (series.unit === '%') labelStr = Math.round(v) + '%';
              else if (series.unit === 'km/h' || series.unit === 'hPa' || series.unit === 'mm') labelStr = v.toFixed(1) + ' ' + series.unit;
              else labelStr = v.toFixed(1);
              var timeLabel = history[idx0] ? history[idx0].time : '';
              var fullLabel = timeLabel ? timeLabel + '  ' + labelStr : labelStr;
              tooltipLine.attr('x1', cx).attr('x2', cx).attr('opacity', 0.6);
              tooltipDot.attr('cx', cx).attr('cy', cy).attr('opacity', 1);
              tooltipText.text(fullLabel);
              var bbox = tooltipText.node().getBBox();
              var pad = 5;
              var bw = bbox.width + pad * 2;
              var bh = bbox.height + pad * 2;
              var bx = cx + 8;
              if (bx + bw > width) bx = cx - bw - 8;
              var by = Math.max(0, cy - bh / 2);
              if (by + bh > height) by = height - bh;
              tooltipRect.attr('x', bx).attr('y', by).attr('width', bw).attr('height', bh);
              tooltipText.attr('x', bx + pad).attr('y', by + pad + bbox.height - 2);
              tooltipBox.attr('opacity', 1);
            })
            .on('mouseleave', function () {
              tooltipLine.attr('opacity', 0);
              tooltipDot.attr('opacity', 0);
              tooltipBox.attr('opacity', 0);
            });
        }
      });
    });
  }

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
