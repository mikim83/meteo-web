(function () {
  'use strict';

  var THEME_KEY = 'meteo-theme';
  var savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === 'light' || (!savedTheme && matchMedia('(prefers-color-scheme: light)').matches)) {
    document.body.classList.add('theme-light');
  }

  var MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function fmtDate(dateStr) {
    var p = dateStr.split('-');
    return p[2] + ' ' + MONTH_NAMES[parseInt(p[1], 10) - 1] + ' ' + p[0];
  }

  function fetchMeta() {
    return fetch('historico_meta.json').then(function (r) { return r.json(); });
  }

  var yearDaysCache = {};
  function fetchYearDays(year) {
    if (yearDaysCache[year]) return Promise.resolve(yearDaysCache[year]);
    return fetch('historico_' + year + '.json')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        yearDaysCache[year] = data.days || [];
        return yearDaysCache[year];
      });
  }

  function renderRecords(records) {
    var el = document.getElementById('hist-records-grid');
    var section = document.getElementById('hist-records');
    if (!records || !records.hottest) return;

    var hottest = records.hottest, coldest = records.coldest;
    var windiest = records.windiest, rainiest = records.rainiest;
    var mostHumid = records.mostHumid, driest = records.driest;

    var cards = [
      { title: '🔥 Día más caluroso', value: hottest.tmax.toFixed(1) + '\u00a0°C', sub: fmtDate(hottest.date) + (hottest.tmax_time ? ' · ' + hottest.tmax_time : '') },
      { title: '❄️ Día más frío', value: coldest.tmin.toFixed(1) + '\u00a0°C', sub: fmtDate(coldest.date) + (coldest.tmin_time ? ' · ' + coldest.tmin_time : '') },
    ];
    if (windiest) cards.push({ title: '💨 Racha más fuerte', value: windiest.wmax.toFixed(1) + ' km/h', sub: fmtDate(windiest.date) });
    if (rainiest && rainiest.rain > 0) cards.push({ title: '🌧️ Día más lluvioso', value: rainiest.rain.toFixed(1) + ' mm', sub: fmtDate(rainiest.date) });
    if (mostHumid) cards.push({ title: '💧 Más húmedo (media)', value: mostHumid.havg.toFixed(0) + '%', sub: fmtDate(mostHumid.date) });
    if (driest) cards.push({ title: '🏜️ Más seco (media)', value: driest.havg.toFixed(0) + '%', sub: fmtDate(driest.date) });

    el.innerHTML = cards.map(function (c) {
      return '<div class="history-card"><div class="history-card-title">' + c.title + '</div>' +
        '<div class="hist-record-value">' + c.value + '</div>' +
        '<div class="history-card-subtitle">' + c.sub + '</div></div>';
    }).join('');
    section.hidden = false;
  }

  function renderOnThisDay(matches) {
    var el = document.getElementById('hist-onthisday-grid');
    var section = document.getElementById('hist-onthisday');
    if (!matches || !matches.length) return;

    el.innerHTML = matches.map(function (d) {
      var year = d.date.slice(0, 4);
      var rainTxt = d.rain != null && d.rain > 0 ? ' · 🌧️ ' + d.rain.toFixed(1) + ' mm' : '';
      var maxTimeTxt = d.tmax_time ? ' (' + d.tmax_time + ')' : '';
      var minTimeTxt = d.tmin_time ? ' (' + d.tmin_time + ')' : '';
      return '<div class="hist-otd-card"><div class="hist-otd-year">' + year + '</div>' +
        '<div class="hist-otd-temps"><span class="hist-otd-max">↑' + d.tmax.toFixed(1) + '°' + maxTimeTxt + '</span> <span class="hist-otd-min">↓' + d.tmin.toFixed(1) + '°' + minTimeTxt + '</span></div>' +
        '<div class="hist-otd-extra">media ' + d.tavg.toFixed(1) + '°' + rainTxt + '</div></div>';
    }).join('');
    section.hidden = false;
  }

  // Cada marca lleva su texto en data-tip. Se elige tocando, arrastrando el dedo
  // sin levantarlo (o con el ratón o las flechas) y se escribe encima de la caja.
  function setTip(el, text) { el.setAttribute('data-tip', text); }

  function selectable(wrap, initial) {
    var read = wrap.previousElementSibling;
    if (!read || !read.classList.contains('history-readout')) {
      read = document.createElement('p');
      read.className = 'history-readout';
      wrap.parentNode.insertBefore(read, wrap);
      wrap.tabIndex = 0;
      wrap.setAttribute('role', 'slider');
      wrap.setAttribute('aria-label', wrap.parentNode.querySelector('.hist-title').textContent);
      wrap.setAttribute('aria-valuemin', '0');
      var at = function (e) {
        var hit = document.elementFromPoint(e.clientX, e.clientY);
        var mark = hit && hit.closest('[data-tip]');
        if (mark && wrap.contains(mark)) wrap._select(mark);
      };
      wrap.addEventListener('pointerdown', at);
      wrap.addEventListener('pointermove', at);
      wrap.addEventListener('keydown', function (e) {
        var marks = Array.prototype.slice.call(wrap.querySelectorAll('[data-tip]'));
        var i = marks.indexOf(wrap.querySelector('[data-tip].on'));
        var to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: marks.length - 1 }[e.key];
        if (to === undefined || !marks.length) return;
        e.preventDefault();
        wrap._select(marks[Math.max(0, Math.min(marks.length - 1, to))]);
      });
    }
    wrap._select = function (mark) {
      var marks = Array.prototype.slice.call(wrap.querySelectorAll('[data-tip]'));
      marks.forEach(function (m) { m.classList.toggle('on', m === mark); });
      read.textContent = mark.getAttribute('data-tip');
      wrap.setAttribute('aria-valuemax', marks.length - 1);
      wrap.setAttribute('aria-valuenow', marks.indexOf(mark));
      wrap.setAttribute('aria-valuetext', read.textContent);
    };
    // Si el dibujo no cabe, deslizar en horizontal desplaza en vez de seleccionar
    wrap.classList.toggle('can-scroll', wrap.scrollWidth > wrap.clientWidth + 1);
    var all = wrap.querySelectorAll('[data-tip]');
    if (all.length) wrap._select(initial || all[all.length - 1]);
  }

  function innerWidthOf(wrap) {
    var style = getComputedStyle(wrap);
    return wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }

  function svgEl(tag, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  var lastMonthly = null;
  function drawMonthlyTempSvg(months, wide) {
    var wrap = document.getElementById('hist-monthly-chart');
    lastMonthly = [months, wide];
    var padL = 34, padB = 26, padT = 22, H = 250, BASE = H - padB;
    // A tamaño real (1 unidad = 1 px) para que el texto no encoja
    var W = Math.floor(Math.max(innerWidthOf(wrap), padL + months.length * (wide ? 6 : 20), 280));
    var tMin = Math.floor((Math.min.apply(null, months.map(function (m) { return m.tmin; })) - 6) / 5) * 5;
    var tMax = Math.ceil((Math.max.apply(null, months.map(function (m) { return m.tmax; })) + 1) / 5) * 5;
    var y = function (t) { return BASE - (t - tMin) / (tMax - tMin) * (BASE - padT); };
    var barW = (W - padL) / months.length;
    var x = function (i) { return padL + i * barW + barW / 2; };
    var path = function (key) {
      return 'M' + padL + ' ' + y(months[0][key]).toFixed(1) +
        months.map(function (m, i) { return 'L' + x(i).toFixed(1) + ' ' + y(m[key]).toFixed(1); }).join('') +
        'L' + W + ' ' + y(months[months.length - 1][key]).toFixed(1);
    };
    var area = path('tmax') + 'L' + W + ' ' + BASE + 'L' + padL + ' ' + BASE + 'Z';

    var svg = '<defs><path id="hm-r" d="' + path('tmax') + '"/><clipPath id="hm-c"><path d="' + area + '"/></clipPath></defs>';
    var step = tMax - tMin > 30 ? 10 : 5;
    for (var t = tMin; t <= tMax; t += step) {
      svg += '<line class="hist-grid-line" x1="' + padL + '" x2="' + W + '" y1="' + y(t) + '" y2="' + y(t) + '"/>' +
        '<text class="hist-axis-label" x="' + (padL - 5) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + t + '°</text>';
    }
    svg += '<path class="land" d="' + area + '"/><g clip-path="url(#hm-c)">';
    for (var k = 1; k <= 12; k++) svg += '<use class="contour" href="#hm-r" y="' + k * 14 + '"/>';
    svg += '</g><use class="ridge" href="#hm-r"/><path class="ridge wet" d="' + path('tmin') + '"/><path class="hist-avg-line" d="' + path('tavg') + '"/>';

    var labelStep = Math.max(1, Math.ceil(28 / barW));
    months.forEach(function (m, i) {
      var tip = m.label + ': ↑' + m.tmax.toFixed(1) + '° · media ' + m.tavg.toFixed(1) + '° · ↓' + m.tmin.toFixed(1) + '°';
      var g = '<g class="hist-col" data-tip="' + tip + '"><rect class="hist-col-hit" x="' + (padL + i * barW) + '" y="4" width="' + barW + '" height="' + (H - 4) + '"/>';
      g += '<circle class="hist-avg-dot" cx="' + x(i) + '" cy="' + y(m.tavg) + '" r="2.5"/>';
      if (barW >= 26) {
        g += '<text class="hist-bar-value" x="' + x(i) + '" y="' + (y(m.tmax) - 8) + '" text-anchor="middle">' + Math.round(m.tmax) + '°</text>' +
          '<text class="hist-bar-value wet" x="' + x(i) + '" y="' + (y(m.tmin) + 16) + '" text-anchor="middle">' + Math.round(m.tmin) + '°</text>';
      }
      if (i % labelStep === 0) g += '<text class="hist-axis-label" x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + m.label + '</text>';
      svg += g + '</g>';
    });

    wrap.innerHTML = '<svg class="hist-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + svg + '</svg>';
    selectable(wrap);
  }

  function renderMonthlyTempChart(months) {
    var section = document.getElementById('hist-monthly');
    var select = document.getElementById('hist-monthly-year');
    if (!months.length) return;

    var years = Array.from(new Set(months.map(function (m) { return m.key.slice(0, 4); }))).sort();
    select.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('') +
      '<option value="all">Todos los años</option>';
    select.value = years[years.length - 1];

    function render() {
      if (select.value === 'all') {
        drawMonthlyTempSvg(months, true);
      } else {
        var yearMonths = months.filter(function (m) { return m.key.slice(0, 4) === select.value; })
          .map(function (m) { return Object.assign({}, m, { label: MONTH_NAMES[parseInt(m.key.slice(5, 7), 10) - 1] }); });
        drawMonthlyTempSvg(yearMonths, false);
      }
    }

    select.onchange = render;
    section.hidden = false; // antes de dibujar: hace falta conocer el ancho
    render();
    var lastWidth = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth === lastWidth || !lastMonthly) return;
      lastWidth = window.innerWidth;
      drawMonthlyTempSvg(lastMonthly[0], lastMonthly[1]);
    });
  }

  // La estación solo tiene registro de lluvia desde esta fecha; antes los
  // ficheros dan 0, que no significa "no llovió".
  var RAIN_SINCE = '2026-06-25';

  function fmtMm(v) {
    return v.toFixed(1).replace('.', ',') + ' mm';
  }

  // items: [{ axis, tip, rain }] · rain = null si no hay datos
  function drawRainSvg(items, minBarW) {
    var wrap = document.getElementById('hist-rain-chart');
    var avail = innerWidthOf(wrap);
    var padL = 44, padB = 28, padT = 24, H = 250;
    // El SVG se dibuja a tamaño real (1 unidad = 1 px) para que el texto no encoja
    var W = Math.floor(Math.max(avail, padL + items.length * minBarW, 280));
    var rMax = Math.max.apply(null, items.map(function (it) { return it.rain || 0; })) || 1;
    var scaleY = function (r) { return H - padB - (r / rMax) * (H - padB - padT); };
    var barW = (W - padL) / items.length;
    var gap = Math.min(barW * 0.2, 10);

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'hist-svg hist-rain-svg' });
    svg.style.width = W + 'px';
    var steps = 4;
    for (var i = 0; i <= steps; i++) {
      var r = (i / steps) * rMax;
      var y = scaleY(r);
      svg.appendChild(svgEl('line', { x1: padL, x2: W, y1: y, y2: y, class: 'hist-grid-line' }));
      var lbl = svgEl('text', { x: 0, y: y + 4, class: 'hist-axis-label' });
      lbl.textContent = (rMax < 8 ? r.toFixed(1).replace('.', ',') : Math.round(r)) + ' mm';
      svg.appendChild(lbl);
    }

    // Etiquetas del eje X: una de cada N si no caben todas
    var labelStep = Math.max(1, Math.ceil((items[0].axis.length > 3 ? 48 : items[0].axis.length > 2 ? 23 : 18) / barW));
    items.forEach(function (it, idx) {
      var x = padL + idx * barW;
      var cx = x + barW / 2;
      var g = svgEl('g', { class: 'hist-col' });
      g.appendChild(svgEl('rect', { x: x, y: padT, width: barW, height: H - padT, class: 'hist-col-hit' }));
      if (it.rain > 0) {
        var y = scaleY(it.rain);
        g.appendChild(svgEl('rect', { x: x + gap / 2, y: y, width: barW - gap, height: (H - padB) - y, rx: 2, class: 'hist-rain-bar' }));
        var txt = it.rain < 10 ? it.rain.toFixed(1).replace('.', ',') : String(Math.round(it.rain));
        if (barW >= txt.length * 7 + 2) {
          var vlbl = svgEl('text', { x: cx, y: y - 5, class: 'hist-bar-value', 'text-anchor': 'middle' });
          vlbl.textContent = txt;
          g.appendChild(vlbl);
        }
      }
      if (idx % labelStep === 0) {
        var xlbl = svgEl('text', { x: cx, y: H - 8, class: 'hist-axis-label', 'text-anchor': 'middle' });
        xlbl.textContent = it.axis;
        g.appendChild(xlbl);
      }
      setTip(g, it.tip + ': ' + (it.rain == null ? 'sin datos' : fmtMm(it.rain)));
      svg.appendChild(g);
    });

    wrap.innerHTML = '';
    wrap.appendChild(svg);
    // Por defecto, la última barra con lluvia
    var cols = svg.querySelectorAll('.hist-col'), wet = null;
    items.forEach(function (it, i) { if (it.rain > 0) wet = cols[i]; });
    selectable(wrap, wet);
  }

  function renderRainChart(months) {
    var section = document.getElementById('hist-rain');
    var yearSel = document.getElementById('hist-rain-year');
    var monthSel = document.getElementById('hist-rain-month');
    var totalEl = document.getElementById('hist-rain-total');
    months = months.filter(function (m) { return m.key >= RAIN_SINCE.slice(0, 7); });
    if (!months.some(function (m) { return m.rain > 0; })) return;

    var years = Array.from(new Set(months.map(function (m) { return m.key.slice(0, 4); }))).sort();
    yearSel.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('') +
      '<option value="all">Todos los años</option>';
    yearSel.value = years[years.length - 1];

    function monthNum(m) { return parseInt(m.key.slice(5, 7), 10); }
    function yearMonths() {
      return months.filter(function (m) { return m.key.slice(0, 4) === yearSel.value; });
    }
    function fillMonths() {
      var previous = monthSel.value;
      monthSel.hidden = yearSel.value === 'all';
      monthSel.innerHTML = '<option value="all">Todo el año</option>' + yearMonths().map(function (m) {
        return '<option value="' + monthNum(m) + '">' + MONTH_NAMES[monthNum(m) - 1] + '</option>';
      }).join('');
      monthSel.value = previous;
      if (!monthSel.value) monthSel.value = 'all';
    }
    function showTotal(label, items) {
      var total = items.reduce(function (sum, it) { return sum + (it.rain || 0); }, 0);
      totalEl.textContent = 'Total ' + label + ': ' + fmtMm(total) + ' · registro de lluvia desde el ' + fmtDate(RAIN_SINCE);
    }

    var request = 0;
    var last = null;
    function draw(label, items, minBarW) {
      last = { items: items, minBarW: minBarW };
      showTotal(label, items);
      drawRainSvg(items, minBarW);
    }

    function render() {
      var current = ++request;
      var year = yearSel.value;
      if (year === 'all') {
        draw('registrado', months.map(function (m) { return { axis: m.label, tip: m.label, rain: m.rain }; }), 6);
        return;
      }
      if (monthSel.value === 'all') {
        var byMonth = {};
        yearMonths().forEach(function (m) { byMonth[monthNum(m)] = m.rain; });
        draw(year, MONTH_NAMES.map(function (name, i) {
          return { axis: name, tip: name + ' ' + year, rain: byMonth[i + 1] == null ? null : byMonth[i + 1] };
        }), 20);
        return;
      }
      var month = parseInt(monthSel.value, 10);
      var prefix = year + '-' + (month < 10 ? '0' : '') + month;
      fetchYearDays(year).then(function (days) {
        if (current !== request) return;
        var byDate = {};
        days.forEach(function (d) { byDate[d.date] = d.rain; });
        var count = new Date(Date.UTC(parseInt(year, 10), month, 0)).getUTCDate();
        var items = [];
        for (var day = 1; day <= count; day++) {
          var date = prefix + '-' + (day < 10 ? '0' : '') + day;
          items.push({ axis: String(day), tip: fmtDate(date), rain: date < RAIN_SINCE || byDate[date] == null ? null : byDate[date] });
        }
        draw(MONTH_NAMES[month - 1] + ' ' + year, items, 7);
      }).catch(function () {
        if (current !== request) return;
        last = null;
        totalEl.textContent = '';
        document.getElementById('hist-rain-chart').innerHTML = '<p class="inc-empty">No se han podido cargar los datos de ' + year + '.</p>';
      });
    }

    yearSel.onchange = function () { fillMonths(); render(); };
    monthSel.onchange = render;
    var lastWidth = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth === lastWidth || !last) return;
      lastWidth = window.innerWidth;
      drawRainSvg(last.items, last.minBarW);
    });

    section.hidden = false; // antes de dibujar: hace falta conocer el ancho
    fillMonths();
    render();
  }

  function renderExtremes(extremes) {
    var el = document.getElementById('hist-extremes-grid');
    var section = document.getElementById('hist-extremes');
    if (!extremes) return;

    var heatStreak = extremes.heatStreak, coldStreak = extremes.coldStreak, rainStreak = extremes.rainStreak;

    var cards = [];
    if (heatStreak) cards.push({ title: '🥵 Ola de calor más larga', value: heatStreak.len + ' días', sub: fmtDate(heatStreak.start) + ' – ' + fmtDate(heatStreak.end) + ' (≥30°C)' });
    if (coldStreak) cards.push({ title: '🥶 Racha de frío más larga', value: coldStreak.len + ' días', sub: fmtDate(coldStreak.start) + ' – ' + fmtDate(coldStreak.end) + ' (≤10°C máx.)' });
    if (rainStreak) cards.push({ title: '🌦️ Racha de lluvia más larga', value: rainStreak.len + ' días', sub: fmtDate(rainStreak.start) + ' – ' + fmtDate(rainStreak.end) });
    cards.push({ title: '🌴 Noches tropicales', value: extremes.tropicalNights, sub: 'días con mínima ≥20\u00a0°C (total histórico)' });
    cards.push({ title: '🧊 Días de helada', value: extremes.frostDays, sub: 'días con mínima <0\u00a0°C (total histórico)' });
    cards.push({ title: '🔥 Días muy calurosos', value: extremes.hotDays, sub: 'días con máxima ≥35\u00a0°C (total histórico)' });

    el.innerHTML = cards.map(function (c) {
      return '<div class="history-card"><div class="history-card-title">' + c.title + '</div>' +
        '<div class="hist-record-value">' + c.value + '</div>' +
        '<div class="history-card-subtitle">' + c.sub + '</div></div>';
    }).join('');
    section.hidden = false;
  }

  var HEATWAVE_TMAX = 34;
  var HEATWAVE_MIN_DAYS = 3;
  var COORDS = { lat: 41.4911, lon: 2.1401 };
  var TIMEZONE = 'Europe/Madrid';

  // Ventana de Open-Meteo (últimos 6 días + próximos 7, modelo ecmwf_ifs) para
  // rellenar temperaturas de días recientes cuyo dato de estación aún esté
  // incompleto. El día de HOY, en cambio, se marca como "ola de calor" o no
  // según heatwave_status.json (fuente oficial AEMET/Meteocat), igual que el
  // hero de index.html — no según este umbral local — para que ambos
  // coincidan siempre. Ver fetchHeatwaveStatusForToday() más abajo.
  var forecastCache = null;
  function fetchForecastTmax() {
    if (forecastCache) return Promise.resolve(forecastCache);
    var params = new URLSearchParams({
      latitude: COORDS.lat,
      longitude: COORDS.lon,
      daily: 'temperature_2m_max',
      timezone: TIMEZONE,
      past_days: 6,
      forecast_days: 7,
      models: 'ecmwf_ifs'
    });
    return fetch('https://api.open-meteo.com/v1/forecast?' + params.toString())
      .then(function (r) { if (!r.ok) throw new Error('no forecast'); return r.json(); })
      .then(function (data) {
        var map = {};
        (data.daily && data.daily.time || []).forEach(function (dateStr, idx) {
          var t = data.daily.temperature_2m_max[idx];
          if (t != null) map[dateStr] = t;
        });
        forecastCache = map;
        return map;
      })
      .catch(function () {
        forecastCache = {};
        return {};
      });
  }

  function isNextCalendarDay(a, b) {
    return (Date.parse(b) - Date.parse(a)) === 86400000;
  }

  function todayLocalStr() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: TIMEZONE });
  }

  var heatwaveStatusCache = null;
  function fetchHeatwaveStatusForToday() {
    if (heatwaveStatusCache) return Promise.resolve(heatwaveStatusCache);
    return fetch('heatwave_status.json?t=' + Date.now())
      .then(function (r) { if (!r.ok) throw new Error('no status'); return r.json(); })
      .then(function (data) { heatwaveStatusCache = data; return data; })
      .catch(function () { return null; });
  }

  // Aplica sobre `heatwaveDates` (mutándolo) el estado oficial de HOY, si lo
  // hay, sustituyendo lo que diga el umbral local solo para la fecha de hoy.
  function applyOfficialStatusForToday(heatwaveDates, status) {
    if (!status) return heatwaveDates;
    var todayStr = todayLocalStr();
    if (status.active) heatwaveDates[todayStr] = true;
    else delete heatwaveDates[todayStr];
    return heatwaveDates;
  }

  function computeHeatwaveDates(days) {
    var sorted = days.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    var hot = {};
    var i = 0;
    while (i < sorted.length) {
      if (sorted[i].tmax >= HEATWAVE_TMAX) {
        var j = i;
        while (j + 1 < sorted.length && sorted[j + 1].tmax >= HEATWAVE_TMAX && isNextCalendarDay(sorted[j].date, sorted[j + 1].date)) j++;
        if (j - i + 1 >= HEATWAVE_MIN_DAYS) {
          for (var k = i; k <= j; k++) hot[sorted[k].date] = true;
        }
        i = j + 1;
      } else {
        i++;
      }
    }
    return hot;
  }

  function colorForTemp(t) {
    // Escala fija -5..40°C: azul -> verde -> amarillo -> naranja -> rojo
    var domain = [-5, 5, 15, 25, 35, 40];
    var colors = [
      [58, 116, 191],   // azul
      [77, 171, 168],   // verde azulado
      [140, 191, 90],   // verde
      [230, 200, 70],   // amarillo
      [224, 138, 60],   // naranja
      [196, 60, 60],    // rojo
    ];
    var clamped = Math.max(domain[0], Math.min(domain[domain.length - 1], t));
    var i = 0;
    while (i < domain.length - 2 && clamped > domain[i + 1]) i++;
    var t0 = domain[i], t1 = domain[i + 1];
    var frac = t1 > t0 ? (clamped - t0) / (t1 - t0) : 0;
    var c0 = colors[i], c1 = colors[i + 1];
    var rgb = c0.map(function (v, idx) { return Math.round(v + (c1[idx] - v) * frac); });
    return 'rgb(' + rgb.join(',') + ')';
  }

  function renderHeatmapYear(year) {
    var wrap = document.getElementById('hist-heatmap-chart');
    wrap.innerHTML = '<p class="inc-empty">Cargando…</p>';

    Promise.all([fetchYearDays(year), fetchForecastTmax(), fetchHeatwaveStatusForToday()]).then(function (results) {
      var yearDays = results[0];
      var forecastTmax = results[1] || {};
      var heatwaveStatus = results[2];
      var byDate = {};
      yearDays.forEach(function (d) { byDate[d.date] = { date: d.date, tmax: d.tmax, tmin: d.tmin, source: 'estación' }; });
      Object.keys(forecastTmax).forEach(function (dateStr) {
        if (dateStr.slice(0, 4) !== year) return;
        var existing = byDate[dateStr];
        byDate[dateStr] = { date: dateStr, tmax: forecastTmax[dateStr], tmin: existing ? existing.tmin : null, source: 'Open-Meteo' };
      });
      var mergedDays = Object.keys(byDate).map(function (k) { return byDate[k]; });
      var heatwaveDates = applyOfficialStatusForToday(computeHeatwaveDates(mergedDays), heatwaveStatus);

      var yearNum = parseInt(year, 10);
      var jan1 = new Date(Date.UTC(yearNum, 0, 1));
      var isLeap = (yearNum % 4 === 0 && yearNum % 100 !== 0) || yearNum % 400 === 0;
      var totalDays = isLeap ? 366 : 365;
      var firstWeekday = (jan1.getUTCDay() + 6) % 7; // lunes=0 .. domingo=6

      var cell = 12, gap = 3, colW = cell + gap;
      var totalCols = Math.ceil((totalDays + firstWeekday) / 7);
      var padL = 26, padT = 16;
      var W = padL + totalCols * colW + 6, H = padT + 7 * colW + 6;

      var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'hist-svg hist-heatmap-svg hist-heatmap-year' });

      var DOW = ['L', '', 'X', '', 'V', '', ''];
      DOW.forEach(function (lbl, row) {
        if (!lbl) return;
        var t = svgEl('text', { x: 0, y: padT + row * colW + cell, class: 'hist-axis-label' });
        t.textContent = lbl;
        svg.appendChild(t);
      });

      var lastMonthLabeled = -1;
      for (var i = 0; i < totalDays; i++) {
        var date = new Date(Date.UTC(yearNum, 0, 1 + i));
        var dateStr = date.toISOString().slice(0, 10);
        var col = Math.floor((i + firstWeekday) / 7);
        var row = (i + firstWeekday) % 7;
        var d = byDate[dateStr];

        if (date.getUTCDate() === 1 && date.getUTCMonth() !== lastMonthLabeled) {
          lastMonthLabeled = date.getUTCMonth();
          var mLbl = svgEl('text', { x: padL + col * colW, y: 10, class: 'hist-axis-label' });
          mLbl.textContent = MONTH_NAMES[date.getUTCMonth()];
          svg.appendChild(mLbl);
        }

        var isHeatwave = d && heatwaveDates[d.date];
        var cellClass = d ? 'hist-heatmap-cell' : 'hist-heatmap-cell hist-heatmap-cell-empty';
        if (isHeatwave) cellClass += ' hist-heatmap-cell-heatwave';
        var rect = svgEl('rect', {
          x: padL + col * colW, y: padT + row * colW, width: cell, height: cell,
          fill: d ? colorForTemp(d.tmax) : 'transparent',
          rx: 2,
          class: cellClass,
        });
        var minTxt = d && d.tmin != null ? ' · ↓' + d.tmin.toFixed(1) + '°' : '';
        var tipText = d ? (fmtDate(d.date) + ': ↑' + d.tmax.toFixed(1) + '°' + minTxt + (isHeatwave ? ' · 🔥 ola de calor' : '')) : fmtDate(dateStr);
        setTip(rect, tipText);
        if (dateStr === todayLocalStr()) rect.setAttribute('data-today', '');
        svg.appendChild(rect);
      }

      wrap.innerHTML = '';
      wrap.appendChild(svg);
      selectable(wrap, svg.querySelector('[data-today]'));
    }).catch(function () {
      wrap.innerHTML = '<p class="inc-empty">No se han podido cargar los datos de ' + year + '.</p>';
    });
  }

  function renderHeatmap(years, currentYear) {
    var section = document.getElementById('hist-heatmap');
    var select = document.getElementById('hist-heatmap-year');
    if (!years.length) return;

    select.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('');
    // Si la estación no ha dado aún datos del año en curso, el último que haya
    select.value = years.indexOf(currentYear) >= 0 ? currentYear : years[years.length - 1];

    select.onchange = function () { renderHeatmapYear(select.value); };
    renderHeatmapYear(select.value);
    section.hidden = false;
  }

  function renderYearSummary(yearSummaries) {
    var el = document.getElementById('hist-years-grid');
    var section = document.getElementById('hist-years');
    if (!yearSummaries || !yearSummaries.length) return;

    el.innerHTML = yearSummaries.map(function (g) {
      // El año en que empieza el registro de lluvia solo tiene una parte
      var since = RAIN_SINCE.slice(0, 4);
      var rain = g.year < since ? 'lluvia sin registro' :
        g.rain.toFixed(0) + ' mm' + (g.year === since ? ' desde el 25 jun' : '');
      return '<div class="history-card"><div class="history-card-title">' + g.year + '</div>' +
        '<div class="hist-record-value">' + g.tavg.toFixed(1) + '\u00a0°C media</div>' +
        '<div class="history-card-subtitle">↑' + g.tmax.toFixed(1) + '° · ↓' + g.tmin.toFixed(1) + '° · 🌧️ ' + rain + ' · ' + g.n + (g.n === 1 ? ' día' : ' días') + '</div></div>';
    }).join('');
    section.hidden = false;
  }

  fetchMeta().then(function (meta) {
    if (!meta || !meta.years || !meta.years.length) return;
    yearDaysCache[meta.currentYear] = meta.days || [];
    renderOnThisDay(meta.onThisDay);
    renderRecords(meta.records);
    renderExtremes(meta.extremes);
    renderHeatmap(meta.years, meta.currentYear);
    renderMonthlyTempChart(meta.months || []);
    renderRainChart(meta.months || []);
    renderYearSummary(meta.yearSummaries);
  }).catch(function (err) {
    console.error('Error cargando historico_meta.json', err);
  });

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
    });
  }
})();
