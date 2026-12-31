(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // Память телефона. Если браузер её запретил, страница всё равно работает.
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* не страшно */ }
    },
  };

  /* ---------- Счётчик ---------- */

  const PAUSE = 2000; // повторные касания в течение 2 секунд не считаются
  let completed = store.get('completed', 0);
  let target = store.get('target', 4); // 0 = без ограничения
  let beforeReset = 0;
  let lastPress = -Infinity;

  const isDone = () => target > 0 && completed >= target;

  function render() {
    const done = isDone();
    $('press').classList.toggle('done', done);
    $('number').textContent = completed;
    $('label').textContent = done ? `сделано ${completed} из ${target}`
      : target > 0 ? `сделано из ${target}` : 'сделано';
    $('press').setAttribute('aria-label', `Сделано ракаатов: ${completed}${target > 0 ? ` из ${target}` : ''}. Коснитесь, чтобы отметить ракаат`);
    $('hint').textContent = done ? 'Все ракааты отмечены. Нажмите ↺ вверху, чтобы начать заново'
      : completed === 0 ? 'Касайтесь кольца один раз в каждом ракаате' : '';

    $('targets').classList.toggle('hidden', completed > 0);
    $('help-open').classList.toggle('hidden', completed > 0);
    for (const b of $('targets').children) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.target) === target));
      b.disabled = completed > 0;
    }
    $('undo').disabled = completed === 0 && beforeReset === 0;
    $('reset').disabled = completed === 0;
    store.set('completed', completed);
    store.set('target', target);
  }

  function press() {
    const now = performance.now();
    if (isDone() || now - lastPress < PAUSE) return;
    lastPress = now;
    completed += 1;
    beforeReset = 0;
    render();
    const flash = $('flash');
    flash.classList.remove('go');
    void flash.offsetWidth; // перезапускаем анимацию
    flash.classList.add('go');
  }

  $('press').addEventListener('pointerdown', (e) => { if (e.isPrimary) press(); });
  $('press').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); press(); }
  });
  $('undo').addEventListener('click', () => {
    if (completed > 0) completed -= 1;
    else { completed = beforeReset; beforeReset = 0; }
    lastPress = -Infinity;
    render();
  });
  $('reset').addEventListener('click', () => {
    beforeReset = completed;
    completed = 0;
    lastPress = -Infinity;
    render();
  });
  $('targets').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { target = Number(b.dataset.target); render(); }
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ---------- Инструкция ---------- */

  // Уже открыто с рабочего стола: рассказывать про иконку не нужно.
  $('install').hidden = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  $('help-open').addEventListener('click', () => $('help').showModal());
  $('help').addEventListener('close', () => store.set('seenHelp3', true));

  /* ---------- Экран не гаснет ---------- */

  let lock = null;
  let asking = false;

  function showLock(state) {
    const text = {
      on: 'Экран не погаснет',
      tap: 'Коснитесь здесь, чтобы экран не гас',
      no: 'Экран может погаснуть: увеличьте автоблокировку в настройках',
    };
    $('lock').textContent = text[state];
    $('lock').dataset.state = state;
  }

  async function keepAwake(byTouch) {
    if (!('wakeLock' in navigator)) return showLock('no');
    if (lock || asking || document.visibilityState !== 'visible') return;
    asking = true;
    try {
      const l = await navigator.wakeLock.request('screen');
      lock = l;
      showLock('on');
      l.addEventListener('release', () => {
        if (lock === l) lock = null;
        showLock('tap');
        keepAwake(false); // сразу просим снова, если страница ещё на экране
      });
    } catch {
      // Safari может требовать касания; если отказал и после него, честно говорим об этом.
      showLock(byTouch ? 'no' : 'tap');
    } finally { asking = false; }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    keepAwake(false);
    if (compassOn) locate();
  });
  // Любое касание экрана тоже включает удержание, если его ещё нет.
  document.addEventListener('click', () => keepAwake(true));

  /* ---------- Кибла ---------- */

  const KAABA = { lat: 21.4225, lon: 39.8262 };
  const rad = Math.PI / 180;
  const norm = (a) => ((a % 360) + 360) % 360;
  const turn = (from, to) => norm(to - from + 180) - 180;

  function bearing(lat, lon) {
    const a = lat * rad, b = KAABA.lat * rad, d = (KAABA.lon - lon) * rad;
    return norm(Math.atan2(Math.sin(d) * Math.cos(b),
      Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / rad);
  }

  let compassOn = false;
  let qibla = null;        // направление на Каабу от истинного севера
  let declination = 0;     // поправка: браузер отдаёт магнитный север
  let heading = null;      // куда смотрит верх экрана, от магнитного севера
  let poor = false;
  let rotation = 0;
  let problem = '';
  let savedPlace = false;

  function usePlace(lat, lon) {
    qibla = bearing(lat, lon);
    declination = window.magneticDeclination(lat, lon);
    drawCompass();
  }

  function locate() {
    const old = store.get('place', null);
    if (old && qibla === null) { savedPlace = true; usePlace(old.lat, old.lon); }
    if (!navigator.geolocation) {
      if (!old) { problem = 'Телефон не отдаёт геопозицию'; drawCompass(); }
      return;
    }
    navigator.geolocation.getCurrentPosition((p) => {
      const { latitude: lat, longitude: lon } = p.coords;
      savedPlace = false;
      problem = '';
      store.set('place', { lat, lon });
      usePlace(lat, lon);
    }, (err) => {
      if (qibla === null) {
        problem = err.code === 1 ? 'Разрешите геопозицию и нажмите ещё раз' : 'Место не определено, нажмите ещё раз';
        compassOn = false;
      }
      drawCompass();
    }, { enableHighAccuracy: false, timeout: 20000, maximumAge: 300000 });
  }

  function onOrientation(e) {
    let h = null;
    if (typeof e.webkitCompassHeading === 'number') {
      if (e.webkitCompassAccuracy < 0) return;
      h = e.webkitCompassHeading;
      poor = e.webkitCompassAccuracy > 20;
    } else if (e.absolute && e.alpha !== null) {
      h = 360 - e.alpha;
    }
    if (h === null) return;
    const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    heading = norm(h + angle);
    drawCompass();
  }

  let frame = 0;
  function drawCompass() {
    if (!frame) frame = requestAnimationFrame(paintCompass);
  }

  function paintCompass() {
    frame = 0;
    const ready = compassOn && qibla !== null && heading !== null;
    if (ready) {
      rotation += turn(rotation, qibla - (heading + declination));
      $('bezel').style.transform = `rotate(${rotation}deg)`;
    }
    // Неточному компасу не верим: Кааба не загорается.
    const aligned = ready && !poor && Math.abs(turn(0, rotation)) <= 3;
    $('ring').classList.toggle('ready', ready);
    $('ring').classList.toggle('aligned', aligned);
    $('qibla').classList.toggle('aligned', aligned);
    $('qibla').classList.toggle('ask', !compassOn);

    $('qibla').textContent = !compassOn ? (problem || 'Включить компас')
      : ready ? (poor ? 'Компас неточен: подвигайте телефоном восьмёркой'
        : aligned ? 'Кибла прямо'
        : `Кибла ${Math.round(qibla) % 360}°${savedPlace ? ' (по прошлому месту)' : ''}`)
      : problem || 'Ищу киблу…';
  }

  async function startCompass(auto) {
    if (compassOn) return;
    problem = '';
    const D = window.DeviceOrientationEvent;
    if (!D) { problem = 'В этом браузере нет компаса'; return drawCompass(); }
    if (typeof D.requestPermission === 'function') {
      try {
        if (await D.requestPermission() !== 'granted') throw new Error('denied');
      } catch {
        if (auto) return; // без касания не разрешили: остаётся кнопка «Включить компас»
        problem = 'Нет доступа к датчикам: закройте страницу, откройте снова и разрешите';
        return drawCompass();
      }
    }
    if (compassOn) return;
    compassOn = true;
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(type, onOrientation);
    store.set('compass', true);
    locate();
    drawCompass();
    setTimeout(() => {
      if (heading === null && compassOn && !problem) {
        problem = 'Компас не отвечает на этом телефоне';
        drawCompass();
      }
    }, 15000);
  }

  $('qibla').addEventListener('click', () => startCompass(false));

  /* ---------- Запуск ---------- */

  render();
  if (!store.get('seenHelp3', false)) $('help').showModal(); // при первом открытии
  drawCompass();
  showLock('tap');
  keepAwake(false);
  // Если компас уже включали, пробуем включить его сами. iPhone может всё равно попросить касание.
  if (store.get('compass', false) && window.DeviceOrientationEvent) startCompass(true);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
