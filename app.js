'use strict';
(function () {
const PREFIX = 'csd-sudoku-v1-';
const ROUND_MS = 20 * 60 * 1000, COUNTDOWN_MS = 3000, ERR_S = 30, TIP_S = 60, MAX_ERR = 3, MAX_TIP = 3, MAX_P = 8;
const POINTS = [10, 7, 5, 4, 3, 2, 1, 1];
const DIFFS = { konnyu: 'Könnyű', kozepes: 'Közepes', nehez: 'Nehéz' };
const $ = id => document.getElementById(id);
const store = (s, k, v) => { try { if (v === undefined) return s.getItem(k); s.setItem(k, v); } catch (e) { return null; } };
const myId = store(sessionStorage, 'sp-id') || Math.random().toString(36).slice(2, 10);
store(sessionStorage, 'sp-id', myId);

let peer = null, isHost = false, hostConn = null, view = null, offset = 0, lastMsg = 0, leaving = false;
let room = null; // csak a gazdánál
let sel = -1, noteMode = false, notes = [], notesKey = '', bad = null;
let seen = null, lastCount = 0; // az előző állapot, a változások animálásához
const shownPct = {};

/* ---------- Gazda: hiteles állapot ---------- */
function newPlayer(id, name) {
  return { id, name, conn: null, online: true, seen: Date.now(), score: 0, wins: 0, board: null, errors: 0, tips: 0, status: 'wait', time: 0 };
}
function uniqueName(name, id) {
  let n = name, i = 2;
  while (room.players.some(p => p.id !== id && p.name.toLowerCase() === n.toLowerCase())) n = name + ' ' + i++;
  return n;
}
function cleanName(s) { return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Játékos'; }

function join(conn, msg) {
  const id = String(msg.id || '').slice(0, 20), name = cleanName(msg.name);
  if (!id || id === myId) return null;
  let p = room.players.find(q => q.id === id) ||
          room.players.find(q => !q.online && q.name.toLowerCase() === name.toLowerCase());
  if (!p) {
    if (room.players.length >= MAX_P) {
      const i = room.players.findIndex(q => !q.online && q.score === 0 && q.status !== 'play');
      if (i < 0) { conn.send({ t: 'full' }); return null; }
      room.players.splice(i, 1);
    }
    p = newPlayer(id, uniqueName(name, id));
    room.players.push(p);
  }
  if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch (e) {} }
  p.id = id; p.conn = conn; p.online = true; p.seen = Date.now();
  return p;
}

function startRound(diff) {
  if (!DIFFS[diff] || room.phase === 'play') return;
  room.diff = diff;
  const g = Sudoku.generate(diff);
  room.puzzle = g.puzzle; room.solution = g.solution;
  room.total = g.puzzle.filter(v => !v).length;
  room.round++; room.phase = 'play'; room.results = null;
  room.startAt = Date.now() + COUNTDOWN_MS; room.endsAt = room.startAt + ROUND_MS;
  room.players = room.players.filter(p => p.online || p.score > 0);
  for (const p of room.players) {
    p.board = g.puzzle.slice(); p.errors = 0; p.tips = 0; p.time = 0;
    p.status = p.online ? 'play' : 'wait';
  }
  broadcast();
}

const filled = p => p.board ? p.board.filter((v, i) => v && !room.puzzle[i]).length : 0;

function act(p, msg) {
  if (room.phase !== 'play' || p.status !== 'play') return;
  const now = Date.now(), c = msg.cell;
  if (now < room.startAt || now > room.endsAt || msg.round !== room.round) return;
  if (!Number.isInteger(c) || c < 0 || c > 80 || p.board[c]) return;
  let reply;
  if (msg.t === 'move') {
    const v = msg.val;
    if (!Number.isInteger(v) || v < 1 || v > 9) return;
    if (room.solution[c] === v) { p.board[c] = v; reply = { t: 'fb', cell: c, val: v, ok: true }; }
    else { p.errors++; if (p.errors >= MAX_ERR) p.status = 'out'; reply = { t: 'fb', cell: c, val: v, ok: false }; }
  } else {
    if (p.tips >= MAX_TIP) return;
    p.tips++; p.board[c] = room.solution[c]; reply = { t: 'fb', cell: c, val: p.board[c], ok: true };
  }
  if (p.status === 'play' && filled(p) === room.total) { p.status = 'done'; p.time = now - room.startAt; }
  sendTo(p, reply);
  tick(); broadcast();
}

const adjusted = p => p.time + (p.errors * ERR_S + p.tips * TIP_S) * 1000;

function endRound() {
  if (room.phase !== 'play') return;
  const list = room.players.filter(p => p.status !== 'wait');
  for (const p of list) if (p.status === 'play') p.status = 'dnf';
  list.sort((a, b) => {
    const da = a.status === 'done', db = b.status === 'done';
    if (da !== db) return da ? -1 : 1;
    if (da) return adjusted(a) - adjusted(b) || a.errors - b.errors;
    return filled(b) - filled(a) || a.errors - b.errors;
  });
  room.results = list.map((p, i) => {
    const pts = p.status === 'done' ? POINTS[i] : 0;
    p.score += pts; if (i === 0 && pts) p.wins++;
    return { id: p.id, name: p.name, status: p.status, time: p.status === 'done' ? p.time : null,
             adj: p.status === 'done' ? adjusted(p) : null, errors: p.errors, tips: p.tips, filled: filled(p), total: room.total, pts };
  });
  room.phase = 'res';
  broadcast();
}

function tick() {
  if (!room) return;
  const now = Date.now();
  let changed = false;
  for (const p of room.players) {
    if (p.id !== myId && p.online && now - p.seen > 25000) { p.online = false; changed = true; }
  }
  if (room.phase === 'play') {
    // A rövid ideig megszakadt játékosra 60 mp-ig várunk.
    const busy = room.players.some(p => p.status === 'play' && (p.online || now - p.seen < 60000));
    if (now >= room.endsAt || !busy) { endRound(); return; }
  }
  if (changed) broadcast();
}

function snapshot(p) {
  return {
    t: 'snap', now: Date.now(), code: room.code, phase: room.phase, round: room.round, diff: room.diff,
    startAt: room.startAt, endsAt: room.endsAt, total: room.total, results: room.results,
    you: { id: p.id, board: p.board, puzzle: p.status === 'wait' ? null : room.puzzle, errors: p.errors, tips: p.tips, status: p.status, time: p.time },
    players: room.players.map(q => ({ id: q.id, name: q.name, online: q.online, host: q.id === myId, score: q.score, wins: q.wins,
      errors: q.errors, status: q.status, filled: room.phase === 'play' && q.status !== 'wait' ? filled(q) : 0 }))
  };
}
function sendTo(p, data) {
  if (p.id === myId) receive(data);
  else if (p.conn && p.conn.open) p.conn.send(data);
}
function broadcast() { for (const p of room.players) sendTo(p, snapshot(p)); }

/* ---------- Kapcsolat ---------- */
function setMsg(text, err) { const e = $('home-msg'); e.textContent = text; e.classList.toggle('err', !!err); }
function setConn(text) { $('conn').textContent = text || ''; $('conn').hidden = !text; }
function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
}
function busyButtons(on) { $('b-host').disabled = $('b-join').disabled = on; }

function startHosting(name, tries = 0) {
  busyButtons(true); setMsg('Szoba nyitása…');
  const code = newCode();
  peer = new Peer(PREFIX + code, { debug: 0 });
  peer.on('open', () => {
    isHost = true;
    room = { code, phase: 'lobby', round: 0, diff: 'kozepes', players: [newPlayer(myId, name)], startAt: 0, endsAt: 0, total: 0, results: null, puzzle: null, solution: null };
    busyButtons(false); setMsg(''); broadcast();
    setInterval(tick, 500);
    setInterval(() => broadcast(), 2000);
  });
  peer.on('connection', conn => {
    let p = null;
    conn.on('data', msg => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') { p = join(conn, msg); if (p) broadcast(); return; }
      if (!p || p.conn !== conn) return;
      p.seen = Date.now(); p.online = true;
      if (msg.t === 'move' || msg.t === 'tip') act(p, msg);
      tick();
    });
    conn.on('close', () => { if (p && p.conn === conn) { p.online = false; p.seen = Date.now(); broadcast(); } });
  });
  peer.on('disconnected', () => { if (!leaving && !peer.destroyed) peer.reconnect(); });
  peer.on('error', err => {
    if (room) { setConn('Hálózati hiba a szobaszerverrel. A meglévő kapcsolatok működhetnek tovább.'); setTimeout(() => setConn(''), 5000); return; }
    peer.destroy();
    if (err.type === 'unavailable-id' && tries < 3) return startHosting(name, tries + 1);
    busyButtons(false); setMsg('A szobaszerver nem érhető el. Próbáld újra kicsit később.', true);
  });
}

function joinRoom(code, name) {
  busyButtons(true); setMsg('Csatlakozás…');
  let joined = false, retry = null;
  const fail = text => { busyButtons(false); setMsg(text, true); leaving = true; clearInterval(retry); if (peer) peer.destroy(); peer = null; hostConn = null; };
  leaving = false;
  peer = new Peer(undefined, { debug: 0 });
  const connect = () => {
    if (hostConn) { try { hostConn.close(); } catch (e) {} }
    const conn = peer.connect(PREFIX + code, { reliable: true });
    hostConn = conn; lastMsg = Date.now();
    conn.on('open', () => conn.send({ t: 'hello', id: myId, name }));
    conn.on('data', data => {
      if (conn !== hostConn || !data) return;
      if (data.t === 'full') return fail('A szoba megtelt (legfeljebb 8 játékos).');
      joined = true; lastMsg = Date.now(); setConn(''); receive(data);
    });
    conn.on('close', () => { if (conn === hostConn && joined) { setConn('Megszakadt a kapcsolat, újracsatlakozás…'); lastMsg = 0; } });
  };
  peer.on('open', () => {
    connect();
    setTimeout(() => { if (!joined && !leaving) fail('Nem jött létre közvetlen kapcsolat. Próbálj másik hálózatot (pl. mobilnet helyett wifi).'); }, 15000);
    retry = setInterval(() => {
      if (!joined || leaving) return;
      if (hostConn.open) hostConn.send({ t: 'ping' });
      if (Date.now() - lastMsg > 12000) {
        setConn('Nincs válasz a szoba gazdájától, újracsatlakozás… A gazda lapja legyen nyitva.');
        if (peer.disconnected) peer.reconnect();
        connect();
      }
    }, 4000);
  });
  peer.on('disconnected', () => { if (!leaving && !peer.destroyed) peer.reconnect(); });
  peer.on('error', err => {
    if (joined) return;
    if (err.type === 'peer-unavailable') fail('Nincs ilyen szoba. Ellenőrizd a kódot.');
    else fail('A szobaszerver nem érhető el. Próbáld újra kicsit később.');
  });
}

/* ---------- Kliens ---------- */
function send(msg) {
  msg.round = view.round;
  if (isHost) { const me = room.players.find(p => p.id === myId); if (me) act(me, msg); }
  else if (hostConn && hostConn.open) hostConn.send(msg);
}
let badTimer = null;
function receive(d) {
  if (d.t === 'fb') {
    if (!d.ok) {
      bad = { cell: d.cell, val: d.val };
      clearTimeout(badTimer); badTimer = setTimeout(() => { bad = null; renderBoard(); }, 900);
      renderBoard(); FX.play('bad');
      FX.anim(cells[d.cell], [0, -5, 5, -4, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 260, easing: 'ease-in-out' });
      FX.anim($('errors'), [{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }]);
      return;
    } else {
      // A helyes szám törli a jegyzetjelöléseket a sorban, oszlopban és blokkban.
      notes.forEach((n, i) => { if (i === d.cell) n.clear(); else if (peers(d.cell, i)) n.delete(d.val); });
      saveNotes();
    }
    renderBoard(); return;
  }
  if (d.t !== 'snap') return;
  offset = d.now - Date.now();
  const key = d.code + ':' + d.round;
  if (key !== notesKey) { notesKey = key; loadNotes(); sel = -1; bad = null; noteMode = false; }
  view = d; render(); effects(d);
}
const UNITS = Array.from({ length: 9 }, (_, n) => [
  Array.from({ length: 9 }, (_, k) => n * 9 + k),
  Array.from({ length: 9 }, (_, k) => k * 9 + n),
  Array.from({ length: 9 }, (_, k) => Math.floor(n / 3) * 27 + (n % 3) * 3 + Math.floor(k / 3) * 9 + k % 3)
]).flat();
// Az új és az előző pillanatkép különbségéből dönti el, mit kell megmutatni és lejátszani.
function effects(d) {
  const prev = seen;
  seen = { key: d.code + ':' + d.round, phase: d.phase, status: d.you.status, board: d.you.board ? d.you.board.slice() : null, players: d.players.length };
  if (!prev) return;
  if (d.phase === 'lobby') { if (d.players.length > prev.players) FX.play('join'); return; }
  if (d.phase === 'res') { if (prev.phase === 'play') FX.play(d.results && d.results[0] && d.results[0].id === d.you.id && d.results[0].pts ? 'win' : 'end'); return; }
  if (prev.key !== seen.key || !prev.board || !seen.board) return;
  const fresh = seen.board.map((v, i) => v && !prev.board[i] ? i : -1).filter(i => i >= 0);
  if (fresh.length) {
    fresh.forEach(i => FX.anim(cells[i], [{ transform: 'scale(0.6)', opacity: 0.2 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)' }], { duration: 260 }));
    const done = UNITS.filter(u => u.some(i => fresh.includes(i)) && u.every(i => seen.board[i]));
    done.forEach(u => u.forEach((i, k) => FX.anim(cells[i], [{ filter: 'none' }, { filter: 'brightness(1.1) sepia(1) saturate(4)', transform: 'scale(0.92)' }, { filter: 'none' }], { duration: 360, delay: 120 + k * 35, fill: 'none' })));
    FX.play('ok'); if (done.length) FX.play('unit');
  }
  if (prev.status === 'play' && seen.status === 'done') { FX.play('win'); FX.confetti(); }
  if (prev.status === 'play' && seen.status === 'out') FX.play('out');
}
function loadNotes() {
  let saved = null;
  try { const o = JSON.parse(store(sessionStorage, 'sp-notes')); if (o && o.key === notesKey) saved = o.n; } catch (e) {}
  notes = Array.from({ length: 81 }, (_, i) => new Set(saved ? saved[i] : []));
}
function saveNotes() { store(sessionStorage, 'sp-notes', JSON.stringify({ key: notesKey, n: notes.map(s => [...s]) })); }

const peers = (a, b) => Math.floor(a / 9) === Math.floor(b / 9) || a % 9 === b % 9 ||
  (Math.floor(a / 27) === Math.floor(b / 27) && Math.floor((a % 9) / 3) === Math.floor((b % 9) / 3));

const cells = [], nums = [];
for (let i = 0; i < 81; i++) {
  const b = document.createElement('button');
  b.className = 'cell'; b.setAttribute('role', 'gridcell');
  b.onclick = () => { sel = i; renderBoard(); };
  $('board').appendChild(b); cells.push(b);
}
for (let d = 1; d <= 9; d++) {
  const b = document.createElement('button');
  b.className = 'num'; b.textContent = d; b.onclick = () => enter(d);
  $('pad').appendChild(b); nums.push(b);
}
const canPlay = () => view && view.phase === 'play' && view.you.status === 'play' && Date.now() + offset >= view.startAt;
function enter(d) {
  if (!canPlay() || sel < 0 || view.you.board[sel]) return;
  if (noteMode) { notes[sel].has(d) ? notes[sel].delete(d) : notes[sel].add(d); saveNotes(); renderBoard(); FX.play('note'); }
  else send({ t: 'move', cell: sel, val: d });
}
function erase() { if (canPlay() && sel >= 0) { notes[sel].clear(); saveNotes(); renderBoard(); } }
function toggleNote() { noteMode = !noteMode; renderBoard(); }

function renderBoard() {
  if (!view || view.phase !== 'play') return;
  const you = view.you, hidden = !you.board || Date.now() + offset < view.startAt;
  const selVal = !hidden && sel >= 0 ? you.board[sel] : 0;
  const count = Array(10).fill(0);
  cells.forEach((el, i) => {
    const v = hidden ? 0 : you.board[i];
    if (v) count[v]++;
    let cls = 'cell';
    if (v && you.puzzle[i]) cls += ' given';
    if (sel === i) cls += ' sel';
    else if (selVal && v === selVal) cls += ' same';
    else if (sel >= 0 && peers(sel, i)) cls += ' peer';
    el.textContent = v || '';
    if (bad && bad.cell === i && !v) { cls += ' bad'; el.textContent = bad.val; }
    else if (!v && !hidden && notes[i].size) {
      const box = document.createElement('span'); box.className = 'notes';
      for (let d = 1; d <= 9; d++) {
        const s = document.createElement(d === selVal && notes[i].has(d) ? 'b' : 'span');
        s.textContent = notes[i].has(d) ? d : ''; box.appendChild(s);
      }
      el.appendChild(box);
    }
    el.className = cls;
    el.setAttribute('aria-label', `${Math.floor(i / 9) + 1}. sor ${i % 9 + 1}. oszlop: ${v || 'üres'}`);
  });
  const active = canPlay();
  nums.forEach((b, k) => b.disabled = !active || count[k + 1] === 9);
  $('b-note').disabled = $('b-erase').disabled = !active;
  $('b-note').setAttribute('aria-pressed', noteMode);
  $('b-tip').disabled = !active || you.tips >= MAX_TIP;
  $('b-tip').textContent = `Tipp (${MAX_TIP - you.tips})`;
}

const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function renderClock() {
  if (!view || view.phase !== 'play') return;
  const now = Date.now() + offset, you = view.you, b = $('banner');
  let text = '';
  const count = now < view.startAt ? Math.ceil((view.startAt - now) / 1000) : 0;
  if (count !== lastCount) {
    const c = $('count');
    if (count) { c.textContent = count; FX.play('count'); FX.anim(c, [{ transform: 'scale(1.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]); }
    else {
      c.textContent = '';
      if (lastCount === 1) { FX.play('go'); cells.forEach((el, i) => FX.anim(el, [{ opacity: 0, transform: 'scale(0.95)' }, { opacity: 1, transform: 'scale(1)' }], { delay: (i % 9 + Math.floor(i / 9)) * 25 })); }
    }
    lastCount = count;
  }
  if (count) text = 'Készülj!';
  else if (you.status === 'done') text = `Kész vagy! Idő: ${clock(you.time)}, büntetéssel ${clock(you.time + (you.errors * ERR_S + you.tips * TIP_S) * 1000)}. Várjuk a többieket.`;
  else if (you.status === 'out') text = 'Kiestél: 3 hiba. Várjuk a kör végét.';
  else if (you.status === 'wait') text = 'A kör már fut, a következőtől játszol.';
  b.textContent = text; b.hidden = !text;
  $('timer').textContent = clock(you.status === 'done' ? you.time : now - view.startAt);
}

function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
function label(p) { return p.name + (p.id === view.you.id ? ' (te)' : '') + (p.host ? ' · gazda' : ''); }
function table(node, head, rows) {
  node.textContent = '';
  const tr = el('tr'); head.forEach(h => tr.appendChild(el('th', h))); node.appendChild(tr);
  rows.forEach(r => { const t = el('tr', undefined, r.me ? 'me' : ''); r.cells.forEach(c => t.appendChild(el('td', String(c)))); node.appendChild(t); });
}
const startLabel = () => room.round ? 'Új kör indítása' : 'Kör indítása';
function hostControls(box) {
  if (!isHost) { box.textContent = ''; return; }
  if (!box.firstChild) {
    box.appendChild($('tpl-host').content.cloneNode(true));
    box.querySelectorAll('input').forEach(r => { r.name = 'diff-' + box.id; r.onchange = () => { room.diff = r.value; }; });
    box.querySelector('.start').onclick = e => {
      const btn = e.target, diff = box.querySelector('input:checked').value;
      btn.disabled = true; btn.textContent = 'Feladvány készül…';
      setTimeout(() => { startRound(diff); btn.disabled = false; btn.textContent = startLabel(); }, 50);
    };
  }
  box.querySelectorAll('input').forEach(r => r.checked = r.value === room.diff);
  const start = box.querySelector('.start');
  if (!start.disabled) start.textContent = startLabel();
}

let lastScreen = '';
function render() {
  const screen = { lobby: 'lobby', play: 'game', res: 'results' }[view.phase];
  for (const id of ['home', 'lobby', 'game', 'results']) $(id).hidden = id !== screen;
  const entered = screen !== lastScreen;
  if (entered) {
    lastScreen = screen; window.scrollTo(0, 0);
    FX.anim($(screen), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }]);
  }
  if (view.phase === 'lobby') {
    $('room-code').textContent = view.code;
    const ul = $('lobby-list'); ul.textContent = '';
    view.players.forEach(p => { const li = el('li'); li.append(el('span', label(p)), el('span', p.online ? '' : 'nincs kapcsolat', 'muted')); ul.appendChild(li); });
    hostControls($('lobby-host')); $('lobby-wait').hidden = isHost;
  } else if (view.phase === 'play') {
    const you = view.you;
    $('errors').textContent = `Hibák: ${you.errors} / ${MAX_ERR}`;
    $('errors').className = you.errors ? 'err' : '';
    $('g-code').textContent = `${view.round}. kör · ${DIFFS[view.diff]} · ${view.code}`;
    const ul = $('progress'); ul.textContent = '';
    view.players.forEach(p => {
      const pct = view.total ? Math.round(100 * p.filled / view.total) : 0;
      const state = { done: 'kész', out: 'kiesett', wait: 'következő körtől' }[p.status] || `${pct}%`;
      const li = el('li'), bar = el('div', undefined, 'bar'), i = el('i');
      const from = (shownPct[p.id] || 0) / 100;
      i.style.transform = `scaleX(${pct / 100})`; bar.appendChild(i);
      if (pct !== shownPct[p.id]) FX.anim(i, [{ transform: `scaleX(${from})` }, { transform: `scaleX(${pct / 100})` }], { duration: 300 });
      shownPct[p.id] = pct;
      li.append(el('span', label(p)), el('span', `${state} · ${p.errors} hiba${p.online ? '' : ' · nincs kapcsolat'}`, 'muted'), bar);
      ul.appendChild(li);
    });
    $('b-end').hidden = !isHost;
    renderBoard(); renderClock();
  } else {
    $('res-title').textContent = `${view.round}. kör vége · ${DIFFS[view.diff]}`;
    table($('t-round'), ['#', 'Név', 'Idő + büntetés', 'Hiba', 'Tipp', 'Pont'],
      (view.results || []).map((r, i) => ({ me: r.id === view.you.id, cells: [i + 1, r.name,
        r.status === 'done' ? clock(r.adj) : `${r.status === 'out' ? 'kiesett' : 'nem végzett'} (${r.filled}/${r.total})`, r.errors, r.tips, r.pts] })));
    table($('t-total'), ['#', 'Név', 'Körgyőzelem', 'Pont'],
      view.players.slice().sort((a, b) => b.score - a.score || b.wins - a.wins)
        .map((p, i) => ({ me: p.id === view.you.id, cells: [i + 1, p.name, p.wins, p.score] })));
    hostControls($('res-host')); $('res-wait').hidden = isHost;
    if (entered) $('t-round').querySelectorAll('tr').forEach((tr, i) => FX.anim(tr, [{ opacity: 0, transform: 'translateX(-12px)' }, { opacity: 1, transform: 'none' }], { delay: i * 70 }));
  }
}

/* ---------- Gombok, billentyűk ---------- */
function getName() {
  const n = cleanName($('name').value);
  if (!$('name').value.trim()) { setMsg('Előbb írd be a neved.', true); $('name').focus(); return null; }
  store(localStorage, 'sp-name', n); return n;
}
function needPeer() { if (window.Peer) return true; setMsg('A többjátékos modul nem töltődött be. Ellenőrizd az internetkapcsolatot és frissítsd az oldalt.', true); return false; }
$('b-host').onclick = () => { const n = getName(); if (n && needPeer()) startHosting(n); };
$('b-join').onclick = () => {
  const n = getName(); if (!n || !needPeer()) return;
  const c = $('code').value.trim().toUpperCase();
  if (c.length !== 5) return setMsg('A szobakód 5 karakter.', true);
  joinRoom(c, n);
};
$('b-copy').onclick = () => {
  const url = location.origin + location.pathname + '#' + view.code, b = $('b-copy');
  const done = () => { b.textContent = 'Kimásolva'; setTimeout(() => b.textContent = 'Meghívólink másolása', 1500); };
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => window.prompt('Meghívólink:', url));
  else window.prompt('Meghívólink:', url);
};
$('b-note').onclick = toggleNote;
$('b-erase').onclick = erase;
$('b-tip').onclick = () => {
  if (!canPlay()) return;
  if (sel < 0 || view.you.board[sel]) { $('banner').textContent = 'Előbb jelölj ki egy üres mezőt.'; $('banner').hidden = false; return; }
  send({ t: 'tip', cell: sel });
};
$('b-end').onclick = () => { if (confirm('Befejezed a kört mindenkinek? Aki még nem végzett, 0 pontot kap.')) endRound(); };
document.addEventListener('keydown', e => {
  if (!view || view.phase !== 'play' || e.ctrlKey || e.metaKey) return;
  const move = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (move) { e.preventDefault(); sel = sel < 0 ? 0 : (sel + move + 81) % 81; renderBoard(); }
  else if (/^[1-9]$/.test(e.key)) enter(+e.key);
  else if (e.key === 'n' || e.key === 'N') toggleNote();
  else if (e.key === 'Backspace' || e.key === 'Delete') erase();
});
const soundLabel = () => { $('b-sound').textContent = FX.on ? 'Hang: be' : 'Hang: ki'; $('b-sound').setAttribute('aria-label', FX.on ? 'Hangok kikapcsolása' : 'Hangok bekapcsolása'); };
$('b-sound').onclick = () => { FX.toggle(); soundLabel(); };
soundLabel();
$('b-theme').onclick = () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  store(localStorage, 'sp-theme', root.dataset.theme);
};
const theme = store(localStorage, 'sp-theme'); if (theme) document.documentElement.dataset.theme = theme;
$('name').value = store(localStorage, 'sp-name') || '';
$('code').value = location.hash.slice(1).toUpperCase().slice(0, 5);
if ($('code').value) setMsg('Meghívót kaptál: írd be a neved, majd Csatlakozás.');

let started = false;
setInterval(() => {
  renderClock();
  const s = view && view.phase === 'play' && Date.now() + offset >= view.startAt;
  if (s !== started) { started = s; renderBoard(); }
}, 250);
window.addEventListener('beforeunload', e => { if (isHost && room && room.players.length > 1) { e.preventDefault(); e.returnValue = ''; } });
let lock = null;
document.addEventListener('click', () => {
  if (view && navigator.wakeLock && (!lock || lock.released)) navigator.wakeLock.request('screen').then(l => lock = l, () => {});
});
})();
