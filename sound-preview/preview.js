(() => {
  'use strict';
  const LASER = [
    [0, 'Default Blaster', 'Default', 0],
    [301, 'Pulse Blaster', 'Realistic', 15], [302, 'Retro Laser', 'Realistic', 50], [303, 'Plasma Cannon', 'Realistic', 120], [304, 'Starfighter', 'Realistic', 220], [305, 'Hyperion Heavy', 'Realistic', 350],
    [306, 'Rubber Duck', 'Silly', 400], [307, 'Cartoon Boing', 'Silly', 550], [308, 'Kazoo', 'Silly', 700], [309, 'Cat Meow', 'Silly', 850], [310, 'Slide Whistle', 'Silly', 1000],
    [311, 'Sleigh Bells', 'Holiday', 750], [312, 'Snowball Throw', 'Holiday', 1100], [315, 'Christmas Bells', 'Holiday', 1300], [313, 'Jingle Bells', 'Holiday', 1500], [314, 'Santa Ho-Ho-Ho', 'Holiday', 2000],
  ];
  const BOOM = [
    [0, 'Default Boom', 'Default', 0],
    [501, 'Rock Blast', 'Realistic', 25], [502, 'Pickaxe Crack', 'Realistic', 60], [503, 'Meteor Impact', 'Realistic', 140], [504, 'Deep Boom', 'Realistic', 240], [505, 'Thunderous Blast', 'Realistic', 350],
    [506, 'Duck Squeak Burst', 'Silly', 400], [507, 'Balloon Pop', 'Silly', 550], [508, 'Cartoon Splat', 'Silly', 700], [509, 'Whoopee Cushion', 'Silly', 850], [510, 'Dog Woof-Woof', 'Silly', 1000],
    [511, 'Sleigh Bell Burst', 'Holiday', 750], [512, 'Snow Crunch', 'Holiday', 1100], [513, 'Ice Shatter', 'Holiday', 1400], [514, 'Nutcracker Crunch', 'Holiday', 1700], [515, 'Santa Ho Ho Ho', 'Holiday', 2000],
  ];
  const cache = new Map();
  let current = null;
  function get(file) {
    if (!cache.has(file)) { const a = new Audio('/assets/sfx/' + file + '.mp3'); a.preload = 'auto'; cache.set(file, a); }
    return cache.get(file);
  }
  function play(file, btn) {
    if (current) { try { current.pause(); current.currentTime = 0; } catch (e) {} }
    document.querySelectorAll('button.playing').forEach((b) => b.classList.remove('playing'));
    const a = get(file);
    current = a;
    try { a.currentTime = 0; } catch (e) {}
    btn.classList.add('playing');
    a.onended = () => btn.classList.remove('playing');
    const p = a.play();
    if (p && p.catch) p.catch(() => { btn.classList.remove('playing'); document.getElementById('status').textContent = 'Could not play ' + file; });
  }
  const list = document.getElementById('list');
  function section(title, note) {
    const h = document.createElement('h2'); h.textContent = title; list.appendChild(h);
    const p = document.createElement('p'); p.textContent = note; list.appendChild(p);
  }
  function group(label) { const h = document.createElement('h3'); h.textContent = label; list.appendChild(h); }
  function card(id, name, type, price, buttons) {
    const c = document.createElement('div'); c.className = 'card';
    const m = document.createElement('div'); m.className = 'meta';
    const n = document.createElement('div'); n.className = 'nm'; n.textContent = name; m.appendChild(n);
    const s = document.createElement('div'); s.className = 'sub';
    s.textContent = (id ? '#' + id + ' · ' : '') + type + (id ? ' · ' + price + ' AST' : ' · free');
    m.appendChild(s); c.appendChild(m);
    const wrap = document.createElement('div'); wrap.className = 'pair';
    buttons.forEach(([label, file, aria]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.dataset.file = file; b.setAttribute('aria-label', aria);
      b.addEventListener('click', () => play(file, b));
      wrap.appendChild(b);
    });
    c.appendChild(wrap); list.appendChild(c);
  }
  section('Laser Sounds', 'Played when you fire. Each set comes with a matching ship-hit sound.');
  ['Default', 'Realistic', 'Silly', 'Holiday'].forEach((t) => {
    const items = LASER.filter((x) => x[2] === t);
    if (!items.length) return;
    group(t + (t === 'Default' ? '' : ' (' + items.length + ')'));
    items.forEach(([id, name, type, price]) => card(id, name, type, price, [
      ['▶ Laser', 'laser_' + id, 'Play ' + name + ' laser sound'],
      ['▶ Hit', 'damage_' + id, 'Play ' + name + ' ship hit sound'],
    ]));
  });
  section('Asteroid Explosion Sounds', 'Played when an asteroid is destroyed. Bought separately from laser sounds.');
  ['Default', 'Realistic', 'Silly', 'Holiday'].forEach((t) => {
    const items = BOOM.filter((x) => x[2] === t);
    if (!items.length) return;
    group(t + (t === 'Default' ? '' : ' (' + items.length + ')'));
    items.forEach(([id, name, type, price]) => card(id, name, type, price, [
      ['▶ Play', 'boom_' + id, 'Play ' + name + ' explosion sound'],
    ]));
  });
  // Preload everything (small files) so taps play instantly.
  const files = [];
  LASER.forEach(([id]) => files.push('laser_' + id, 'damage_' + id));
  BOOM.forEach(([id]) => files.push('boom_' + id));
  let done = 0;
  Promise.all(files.map((f) => fetch('/assets/sfx/' + f + '.mp3').then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error(f))).then(() => { done++; get(f); }).catch(() => {})))
    .then(() => { document.getElementById('status').textContent = done + ' of ' + files.length + ' sounds loaded. Tap a button to play.'; });
})();
