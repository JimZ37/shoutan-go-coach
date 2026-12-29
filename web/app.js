'use strict';

const $ = id => document.getElementById(id);
const columns = 'ABCDEFGHJKLMNOPQRSTUVWXY';
const defaultSize = 24;
const storageKey = 'shoutan.games.v2';
const legacyKey = 'shoutan.go9.v1';
let game = null;
let reviewBoard = null;
let hints = null;
let busy = '';
let pendingMove = '';
let activePoint = '';
let boardSize = 0;
let selected = '';
let showCandidates = false;
let original = null;
let lessonBoard = null;
let shiftFocus = null;
let linePreview = null;
let exporting = null;
let exportUrl = '';
let failedAction = null;
const variationKey = 'shoutan.variation.v1';
const cells = new Map();
const teaching = createTeachingView({ redraw: renderBoard, viewMove: viewInfluenceMove });
const visiblePosition = () => lessonBoard ?? reviewBoard ?? game;
const boardCandidates = () => lessonBoard || !showCandidates ? [] : game?.mistake?.candidates ?? hints?.candidates ?? [];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function button(label, handler, css = 'primary', symbol = '') {
  const b = el('button', css);
  b.type = 'button';
  b.disabled = Boolean(busy);
  if (symbol) b.append(icon(symbol));
  b.append(label);
  b.addEventListener('click', handler);
  return b;
}
const percent = value => (value * 100).toFixed(1) + '%';
const moveName = move => move === 'pass' ? '停一手' : move;
function showError(message) {
  const line = $('error');
  line.replaceChildren(message);
  if (message && failedAction) {
    const retryAction = el('button', 'text-link', '重试这次操作');
    retryAction.onclick = () => run(failedAction.status, failedAction.task);
    line.append(retryAction);
  }
  line.hidden = !message;
  if (message) line.scrollIntoView({ block: 'nearest' });
}
async function api(action, moves, extra = {}) {
  const r = await fetch('/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000), body: JSON.stringify({ size:game?.size ?? defaultSize, moves, ...extra }) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || '教练没有完成这次分析，请重试。');
  return data;
}
async function run(status, task) {
  if (busy) return;
  busy = status;
  failedAction = null;
  showError('');
  render();
  const started = Date.now();
  const ticker = setInterval(() => { $('turn-label').textContent = status + ' · ' + Math.floor((Date.now() - started) / 1000) + ' 秒'; }, 1000);
  try {
    await task();
  } catch (error) {
    failedAction = { status, task };
    showError(error instanceof TypeError ? '暂时连接不到本地教练。请检查练习室已启动，然后重试。' : error.message);
  } finally {
    clearInterval(ticker);
    busy = '';
    pendingMove = '';
    render();
  }
}
function readSave(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function savedFor(size) {
  const stored = readSave(storageKey)?.games?.[size];
  const saved = stored ?? (size === 9 ? readSave(legacyKey) : null);
  if (!Array.isArray(saved?.moves) || (stored && stored.size !== size)) return null;
  return saved;
}
function save() {
  const { size, moves, mistake, coachNote } = game;
  try {
    if (original) {
      localStorage.setItem(variationKey, JSON.stringify({size, base:original.game.moves, originMoves:original.baseBoard.moves, moves, mistake, redo:original.redo ?? []}));
      $('save-status').hidden = true;
      return;
    }
    const games = readSave(storageKey)?.games ?? {};
    games[size] = { size, moves, mistake, coachNote };
    localStorage.setItem(storageKey, JSON.stringify({ activeSize:size, games }));
    $('save-status').hidden = true;
  } catch {
    $('save-status').textContent = '浏览器暂时无法保存棋局。离开前请导出复盘。';
    $('save-status').hidden = false;
  }
}
async function loadBoard(size) {
  const saved = savedFor(size);
  const moves = saved?.moves ?? [];
  const next = await api('state', moves, {size});
  if (next.size !== size || next.board.length !== size) throw new Error('当前服务的棋盘尺寸不匹配，请重新打开新版围棋教练。');
  let prior = null;
  if (moves.length && saved.mistake?.move === moves.at(-1) && moves.length % 2 === 1 && Array.isArray(saved.mistake.candidates)) {
    prior = await api('state', moves.slice(0,-1), {size});
    next.mistake = saved.mistake;
  } else if (saved?.coachNote?.adaptive && saved.coachNote.color && saved.coachNote.move === moves.at(-1) && moves.length % 2 === 0) {
    next.coachNote = saved.coachNote;
  }
  game = next;
  linePreview = null;
  lessonBoard = shiftFocus = null;
  reviewBoard = prior;
  hints = null;
  selected = '';
}
function restore() {
  const active = readSave(storageKey)?.activeSize;
  return run('正在打开棋盘', async () => {
    await loadBoard(active === 9 && savedFor(9) ? 9 : defaultSize);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(variationKey) || sessionStorage.getItem(variationKey)); } catch {}
    if (saved?.size === game.size && JSON.stringify(saved.base) === JSON.stringify(game.moves) && Array.isArray(saved.moves)) {
      try {
        const variation = await api('state', saved.moves);
        const main = reviewBoard ?? game;
        const baseBoard = Array.isArray(saved.originMoves) && JSON.stringify(saved.originMoves) !== JSON.stringify(main.moves)
          ? await api('state', saved.originMoves) : main;
        const prior = saved.moves.length && saved.mistake?.move === saved.moves.at(-1) && Array.isArray(saved.mistake.candidates)
          ? await api('state', saved.moves.slice(0,-1)) : null;
        if (prior) variation.mistake = saved.mistake;
        original = {game, reviewBoard, hints, selected, baseBoard, redo:Array.isArray(saved.redo) ? saved.redo : []};
        setGame(variation);
        reviewBoard = prior;
      } catch {
        showError('已恢复指导棋局。上次推演暂时无法恢复，可以重新进入自弈。');
      }
    }
  });
}
function toggleVariation() {
  if (!game || busy) return;
  if (original) {
    ({game, reviewBoard, hints, selected} = original);
    original = null;
    try { sessionStorage.removeItem(variationKey); localStorage.removeItem(variationKey); } catch {}
  } else {
    original = {game, reviewBoard, hints, selected, baseBoard:visiblePosition(), redo:[]};
    game = original.baseBoard;
    hints = game === original.reviewBoard ? {candidates:original.game.mistake.candidates} : lessonBoard ? null : hints;
    if (game.mistake) game = {...game, mistake:null};
    reviewBoard = null;
    save();
  }
  lessonBoard = shiftFocus = null;
  linePreview = null;
  showError('');
  render();
}
function switchBoard(size) {
  return run('正在切换棋盘', async () => {
    await loadBoard(size);
    save();
  });
}
function setGame(next) {
  game = next;
  lessonBoard = shiftFocus = null;
  linePreview = null;
  reviewBoard = null;
  hints = null;
  selected = '';
  save();
}
function revealReply() {
  if (original || !game?.coachNote?.adaptive || game.mistake || lessonBoard) return;
  const point = cells.get(game.lastMove);
  if (!point) return;
  point.scrollIntoView({ block:'nearest', inline:'nearest' });
}
function nextTurn(move) {
  if (!playable() || (move !== 'pass' && !cells.get(move)?.classList.contains('can-play'))) return;
  pendingMove = move;
  run('教练正在读棋', async () => {
    const prior = game;
    const next = await api('turn', game.moves, { move, manual:Boolean(original) });
    if (original) original.redo = [];
    setGame(next);
    if (next.mistake) {
      reviewBoard = prior;
      $('coach-title').scrollIntoView({ block:'nearest' });
    }
  }).then(revealReply);
}
function playable() { return game && !busy && !lessonBoard && !game.finished && !game.mistake && (original || game.turn === 'B'); }
function requestHints() {
  if (!playable()) return;
  return run('正在分析候选点', async () => {
    hints = await api('hints', game.moves);
    selected = '';
  });
}
function acceptMove() {
  if (game.finished || original) {
    setGame({ ...game, mistake: null });
    render();
  } else {
    run('教练正在应手', async () => setGame(await api('reply', game.moves))).then(revealReply);
  }
}
function retry() {
  const alternatives = game.mistake.candidates;
  setGame(reviewBoard);
  if (alternatives.length) hints = { candidates:alternatives, bestMove:alternatives[0].move };
  render();
  $('board-title').scrollIntoView({ block: 'nearest' });
}
function undo() {
  if (busy || lessonBoard) return;
  if (game?.mistake) return retry();
  if (game?.moves.length) run('正在悔棋', async () => {
    const count = original || game.moves.length % 2 === 1 ? 1 : 2;
    const next = await api('state', game.moves.slice(0,-count));
    if (original) original.redo = [game.moves.at(-1), ...(original.redo ?? [])];
    setGame(next);
  });
}
function redo() {
  if (!original?.redo?.length || busy || lessonBoard) return;
  return run('正在恢复这一手', async () => {
    const next = await api('state', [...game.moves, original.redo[0]]);
    original.redo = original.redo.slice(1);
    setGame(next);
  });
}
function reset() {
  run('正在开启新局', async () => {
    setGame(await api('state', [], {size:defaultSize}));
    setZoom(false);
  });
}
function setupBoard(size) {
  cells.clear();
  $('coordinates').replaceChildren();
  $('board').replaceChildren();
  boardSize = size;
  activePoint = columns[Math.floor((size-1)/2)] + Math.ceil(size/2);
  const lines = size - 1;
  const padding = size === 9 ? 9 : 3.8;
  const spacing = (100 - 2*padding)/lines;
  const goban = $('goban');
  goban.style.setProperty('--inset', padding + '%');
  goban.style.setProperty('--hit-inset',(padding-spacing/2) + '%');
  goban.style.setProperty('--size',size);
  goban.dataset.size = size;
  goban.setAttribute('aria-label',size + ' 路棋盘');
  $('board').setAttribute('aria-rowcount',size);
  $('board').setAttribute('aria-colcount',size);
  $('size-label').textContent = size + ' × ' + size;
  $('room-name').textContent = (size === 9 ? '九路' : '二十四路') + '练习室';
  const ns = 'http://www.w3.org/2000/svg';
  const lattice = $('lattice');
  lattice.setAttribute('viewBox','0 0 ' + lines + ' ' + lines);
  const path = document.createElementNS(ns,'path');
  let grid = '';
  for (let n = 0; n <= lines; n++) grid += 'M0 ' + n + 'H' + lines + 'M' + n + ' 0V' + lines;
  path.setAttribute('d',grid);
  lattice.replaceChildren(path);
  const offset = size === 9 ? 2 : 3;
  const stars = [[offset,offset],[offset,lines-offset],[lines-offset,offset],[lines-offset,lines-offset]];
  if (size % 2) stars.push([lines/2,lines/2]);
  for (const [x,y] of stars) {
    const star = document.createElementNS(ns,'circle');
    star.setAttribute('cx',x); star.setAttribute('cy',y); star.setAttribute('r',.079);
    lattice.append(star);
  }
  function coordinate(text, x, y) {
    const mark = el('span', 'coord', text);
    mark.style.left = x + '%';
    mark.style.top = y + '%';
    $('coordinates').append(mark);
  }
  for (let n = 0; n < size; n++) {
    const along = padding + n*spacing;
    const edge = padding * .43;
    coordinate(columns[n], along, edge); coordinate(columns[n], along, 100-edge);
    coordinate(size-n, edge, along); coordinate(size-n, 100-edge, along);
    const row = el('div', 'board-row');
    row.setAttribute('role', 'row');
    for (let col = 0; col < size; col++) {
      const move = columns[col] + (size-n);
      const b = el('button','point');
      b.type = 'button';
      b.setAttribute('role','gridcell');
      b.dataset.move = move;
      b.tabIndex = move === activePoint ? 0 : -1;
      row.append(b);
      cells.set(move,b);
    }
    $('board').append(row);
  }
  setZoom(false);
}
function bindBoard() {
  $('board').addEventListener('click',event => {
    const b = event.target.closest('.point');
    if (!b) return;
    if (event.pointerType === 'touch' && b.clientWidth < 28 && !$('board-window').classList.contains('zoomed')) {
      setZoom(true,b.dataset.move);
      return;
    }
    nextTurn(b.dataset.move);
  });
  $('board').addEventListener('focusin', e => {
    const move = e.target.dataset.move;
    if (!move) return;
    cells.get(activePoint).tabIndex = -1;
    activePoint = move;
    cells.get(move).tabIndex = 0;
  });
  $('board').addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
    const move = e.target.dataset.move;
    if (!move) return;
    let col = columns.indexOf(move[0]);
    let rank = Number(move.slice(1));
    switch (e.key) {
      case 'ArrowLeft': col--; break;
      case 'ArrowRight': col++; break;
      case 'ArrowDown': rank--; break;
      case 'ArrowUp': rank++; break;
      default: return;
    }
    const next = cells.get(columns[col] + String(rank));
    if (next) {
      e.preventDefault();
      next.focus({ preventScroll:true });
      next.scrollIntoView({ block:'nearest', inline:'nearest' });
    }
  });
}
function renderBoard() {
  const visible = visiblePosition();
  const size = visible?.size ?? defaultSize;
  if (boardSize !== size) setupBoard(size);
  const candidates = boardCandidates();
  for (const [move, b] of cells) {
    const color = visible?.board[size-Number(move.slice(1))][columns.indexOf(move[0])] ?? 0;
    const index = candidates.findIndex(c => c.move === move);
    const last = (pendingMove || visible?.lastMove) === move;
    const wrong = !lessonBoard && game?.mistake?.move === move;
    const dead = Boolean(visible?.score?.deadStones?.includes(move));
    const placing = pendingMove === move;
    const arriving = color && !b.querySelector(color === 2 ? '.stone.white' : '.stone.black');
    const canPlay = !color && playable();
    b.className = 'point' + (canPlay ? ' can-play' : '') + (move === selected ? ' peek' : '');
    b.tabIndex = move === activePoint ? 0 : -1;
    b.setAttribute('aria-disabled', String(!canPlay));
    const description = [move, color === 1 ? '黑棋' : color === 2 ? '白棋' : '空点'];
    const children = [];
    if (color || placing) children.push(el('span','stone ' + (color === 2 || (placing && game.turn === 'W') ? 'white' : 'black') + (dead ? ' dead' : '') + (last ? ' last' : '') + (placing ? ' pending' : '') + (arriving ? ' just-played' : '')));
    if (dead) description.push('教练判定的死子');
    if (wrong) { children.push(el('span','mistake-marker','×')); description.push('刚才的落点'); }
    if (index >= 0) {
      children.push(el('span','marker mark-' + index, index + 1));
      children.push(el('span','board-rate',percent(candidates[index].winrate)));
      description.push('候选 ' + (index+1) + ' 黑棋预计胜率 ' + percent(candidates[index].winrate));
    }
    b.replaceChildren(...children);
    if (last) description.push('最近一手');
    b.setAttribute('aria-label',description.join('，'));
    b.title = description.join(' · ');
  }
  const plies = !original && !lessonBoard && !reviewBoard && visible?.moves.length > 1 && visible.moves.length % 2 === 0 ? 2 : 1;
  teaching.render(visible, cells, plies);
  if (shiftFocus && shiftFocus.position === visible) cells.get(shiftFocus.move)?.classList.add('shift-focus');
}

async function viewInfluenceMove(ply, move) {
  if (busy || !game) return;
  if (linePreview) {
    shiftFocus = {position:visiblePosition(), move};
    teaching.setChange(true);
    return locate(move);
  }
  if (ply !== visiblePosition().moves.length) {
    await run('正在回看这手棋', async () => {
      lessonBoard = await api('state', game.moves.slice(0, ply));
    });
    if (visiblePosition().moves.length !== ply) return;
  }
  shiftFocus = {position:visiblePosition(), move};
  teaching.setChange(true);
  const cell = cells.get(move);
  if (!cell) return;
  if (cell.clientWidth < 26 || $('board-window').classList.contains('zoomed')) setZoom(true, move);
  cell.focus({preventScroll:true});
  cell.scrollIntoView({block:'nearest', inline:'nearest'});
}
function viewHistory(ply) {
  if (!game || busy || ply < 0 || ply > game.moves.length) return;
  return run('正在回看棋谱', async () => {
    const next = await api('state', game.moves.slice(0, ply));
    linePreview = null;
    lessonBoard = next;
    shiftFocus = null;
  });
}
function showLine(candidate) {
  if (busy) return;
  const base = reviewBoard ?? game;
  return run('正在准备候选变化', async () => {
    const { frames } = await api('preview', base.moves, { line:candidate.pv?.length ? candidate.pv : [candidate.move] });
    linePreview = { frames, index:1, candidate };
    lessonBoard = frames[1];
    shiftFocus = null;
    teaching.setChange(false);
  }).then(() => {
    if (linePreview?.candidate === candidate) locate(lessonBoard.lastMove);
  });
}
function stepLine(index) {
  if (busy || !linePreview || index < 0 || index >= linePreview.frames.length) return;
  linePreview.index = index;
  lessonBoard = linePreview.frames[index];
  shiftFocus = null;
  render();
  if (index) locate(lessonBoard.lastMove);
}
function exploreVisible() {
  if (busy || !lessonBoard) return;
  if (!original) return toggleVariation();
  original.redo = [];
  setGame(lessonBoard);
  render();
}
function renderNavigation() {
  const line = $('line-controls');
  line.hidden = !linePreview;
  line.replaceChildren();
  if (linePreview) {
    const { index, frames, candidate } = linePreview;
    const back = button('上一步', () => stepLine(index - 1), 'secondary');
    const next = button('下一步', () => stepLine(index + 1), 'secondary');
    back.disabled = Boolean(busy || index === 0);
    next.disabled = Boolean(busy || index === frames.length - 1);
    line.append(el('strong', '', moveName(candidate.move) + (candidate === game.mistake ? ' 实战推演 · ' : ' 候选演示 · ') + index + ' / ' + (frames.length - 1)), back, next,
      button('结束演示', closeLessonBoard, 'text-link'));
  }
  const ply = visiblePosition()?.moves.length ?? 0;
  $('history-controls').hidden = Boolean(linePreview || !game?.moves.length);
  $('history-position').textContent = '第 ' + ply + ' / ' + (game?.moves.length ?? 0) + ' 手';
  $('history-first').disabled = $('history-back').disabled = Boolean(busy || !ply);
  $('history-next').disabled = Boolean(busy || ply >= (game?.moves.length ?? 0));
  $('history-live').disabled = Boolean(busy || !lessonBoard);
}
function lineStepButtons() {
  const { index, frames } = linePreview;
  const actions = el('div', 'line-step-buttons');
  const back = button('上一步', () => stepLine(index - 1), 'secondary');
  const next = button('下一步', () => stepLine(index + 1), 'secondary');
  back.disabled = Boolean(busy || index === 0);
  next.disabled = Boolean(busy || index === frames.length - 1);
  actions.append(back, el('span', '', index + ' / ' + (frames.length - 1)), next);
  return actions;
}
function highlight(move) {
  selected = move;
  document.querySelectorAll('.point.peek,.option.peek').forEach(item => item.classList.remove('peek'));
  if (cells.has(move)) cells.get(move).classList.add('peek');
  [...document.querySelectorAll('.option')].find(b => b.dataset.move === move)?.classList.add('peek');
}
function updateZoomLabel() {
  const enlarged = $('board-window').classList.contains('zoomed');
  $('zoom').setAttribute('aria-pressed',enlarged);
  $('zoom-label').textContent = enlarged ? '查看全盘' : '放大棋盘';
  const touchOverview = matchMedia('(pointer:coarse)').matches && (cells.values().next().value?.clientWidth ?? 40) < 28;
  $('zoom-note').textContent = enlarged ? '拖动查看局部，点交叉点落子' : touchOverview ? '轻点放大该处，再点一次落子' : '横纵各 ' + boardSize + ' 线 · 坐标跳过 I';
}
function setZoom(enlarged, move) {
  const frame = $('board-window');
  frame.classList.toggle('zoomed',enlarged);
  if (enlarged) {
    const target = cells.get(move) ?? cells.get(activePoint);
    if (target) {
      const box = target.getBoundingClientRect();
      const view = frame.getBoundingClientRect();
      frame.scrollLeft += box.left + box.width/2 - view.left - frame.clientWidth/2;
      frame.scrollTop += box.top + box.height/2 - view.top - frame.clientHeight/2;
    }
  } else {
    frame.scrollTo(0,0);
  }
  updateZoomLabel();
}
function locate(move) {
  highlight(move);
  const cell = cells.get(move);
  if (!cell) {
    if (!game.mistake) $('pass').focus();
    return;
  }
  if (cell.clientWidth < 26 || $('board-window').classList.contains('zoomed')) setZoom(true,move);
  cell.focus({ preventScroll:true });
  TeachingBoard.selectGroup(move);
  cell.scrollIntoView({ block:'center', inline:'nearest' });
}
function bindZoom() {
  const frame = $('board-window');
  $('zoom').addEventListener('click',() => setZoom(!frame.classList.contains('zoomed'),selected || game?.lastMove));
  new ResizeObserver(updateZoomLabel).observe(frame);
  // Native touch scrolling handles panning; mouse dragging needs a scroll origin.
  let drag = null;
  let suppressClick = false;
  frame.addEventListener('pointerdown',event => {
    suppressClick = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || !frame.classList.contains('zoomed')) return;
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,left:frame.scrollLeft,top:frame.scrollTop};
  });
  frame.addEventListener('pointermove',event => {
    if (!drag || !event.buttons || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!suppressClick && Math.hypot(dx,dy) < 5) return;
    suppressClick = true;
    frame.setPointerCapture(event.pointerId);
    frame.scrollTo(drag.left - dx,drag.top - dy);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    frame.addEventListener(type,() => { drag = null; });
  }
  frame.addEventListener('click',event => {
    if (suppressClick) {
      event.stopPropagation();
      suppressClick = false;
    }
  },true);
}
function options(rows) {
  const list = el('div','options');
  rows.forEach((c, index) => {
    const b = el('article','option' + (selected === c.move ? ' peek' : ''));
    b.dataset.move = c.move;
    b.title = c.move === 'pass' ? '停一手' : '在棋盘上查看 ' + c.move;
    const head = el('span','option-header');
    const num = el('span','number mark-' + index, index+1);
    head.append(num, el('strong','',moveName(c.move) + (c.title ? ' · ' + c.title : '')), el('span','rate',percent(c.winrate)));
    b.append(head,el('span','option-reason',c.summary || c.reason));
    if (c.plan) b.append(el('span','option-plan','后续思路　' + c.plan));
    const details = el('details', 'candidate-details');
    details.append(el('summary', '', c.plan ? '展开棋理' : '为什么这样下'));
    if (c.reason !== c.summary) details.append(el('p', '', c.reason));
    details.append(el('small', '', c.reflection));
    const actions = el('div', 'candidate-actions');
    actions.append(button('定位 ' + moveName(c.move), () => locate(c.move), 'text-link'),
      button('演示后续', () => showLine(c), 'secondary'));
    b.append(details, actions);
    b.addEventListener('mouseenter', () => highlight(c.move));
    b.addEventListener('focus', () => highlight(c.move));
    list.append(b);
  });
  return list;
}
function hintButton() {
  const b = button('提示下一步',requestHints,'primary action-wide','bulb');
  const label = el('span','button-label');
  label.append(...b.childNodes);
  b.append(label,icon('arrow'));
  b.id = 'hints';
  return b;
}
function renderCoach() {
  const body = $('coach-body');
  const title = (text) => el('h3','',text);
  const para = (text,css='') => el('p',css,text);
  const m = game?.mistake;
  const note = game?.coachNote;
  let content;
  if (!game) {
    content = [title('打开练习棋盘'), busy ? para('正在连接本地教练…') : button('重新连接', restore)];
  } else if (linePreview) {
    const { index, frames, candidate } = linePreview;
    const note = frames[index].previewNote;
    content = [title(index ? '第 ' + index + ' 步 · ' + (lessonBoard.moves.length % 2 ? '黑 ' : '白 ') + moveName(lessonBoard.lastMove) : '落子前'),
      para(note?.reason || candidate.reason),para('这是引擎给出的一种可能接法。用棋盘上方的上一步、下一步观察气与势如何变化。','note'),
      button('从这里自由推演', exploreVisible),button(candidate === m ? '返回失误讲解' : '返回候选比较', closeLessonBoard, 'text-link')];
    if (note?.reflection) content.splice(2, 0, para(note.reflection, 'reflect'));
    content.unshift(lineStepButtons());
  } else if (lessonBoard && (!m || lessonBoard !== game)) {
    content = [title('回看第 ' + lessonBoard.moves.length + ' 手'),para(lessonBoard.coachNote?.reason || '点棋子看气点，比较双方的联络和发展方向。'),button('从这里自由推演',exploreVisible),button('返回当前棋局',closeLessonBoard,'text-link')];
  } else if (m) {
    const actions = el('div','two-actions');
    actions.append(button('回到这手重下',retry),button(game.finished ? '接受终局' : '保留这手继续',acceptMove,'secondary'));
    const white = m.color === 'W';
    const warning = para('警示 · ' + (white ? '白棋 ' : '黑棋 ') + percent(white ? 1-m.before : m.before) + ' → ' + percent(white ? 1-m.after : m.after) + '　下降 ' + (m.drop*100).toFixed(1) + ' 个百分点','metrics');
    warning.setAttribute('role','alert');
    content = [title(moveName(m.move) + (m.hasBetterMove === false ? ' 这手需要复查' : ' 这手下错了')), warning,para(m.reason),
      ...(m.consequence ? [para('可能后果　' + m.consequence)] : []),
      ...(m.pv?.length > 1 ? [button('演示这手的后果', () => showLine(m), 'text-link')] : []),
      ...(m.fix ? [para(m.fix,'note')] : []),para(m.reflection,'reflect'),actions,
      ...(lessonBoard ? [para('棋盘显示错着后的局面。回到手前可以比较候选。','note')] :
        [para((m.move === 'pass' ? '刚才你选择停一手。' : '× 标出刚才的落点。') + (m.candidates.length ? '候选显示黑棋胜率' + (white ? '，越低对白棋越有利。' : '。') : '现在回看落子前的局面。'),'note'),options(m.candidates)])];
  } else if (game.finished) {
    const s = game.score;
    const dead = s.deadStones?.length || 0;
    content = [title('练习收棋'),para('黑棋 ' + s.black + ' 点，白棋 ' + s.white + ' 点（含贴点）。' + (s.winner === 'draw' ? '双方持平。' : (s.winner === 'B' ? '黑' : '白') + '棋领先 ' + s.margin + ' 点。')),
      para(dead ? '棋盘上的 × 标出教练判定的 ' + dead + ' 颗死子，已从计分中移除。对死活有疑问，可以悔棋续下。' : '本局没有额外判死的棋子。可以悔棋，看看收官前还有哪里值得补一手。','note'),
      original ? button('返回指导棋局',toggleVariation) : game.size === 9 ? button('返回二十四路',() => switchBoard(defaultSize)) : button('新开一局',() => $('reset-dialog').showModal())];
  } else if (game.turn === 'W' && !original) {
    content = [title('轮到白棋应手'),para('接着这盘棋，请教练走下一手。'),button('让教练应手',acceptMove)];
  } else if (hints) {
    const rows = hints.candidates;
    const copy = rows.length ? (game.turn === 'W' ? '现在选白棋走法，黑棋胜率越低越有利于白棋。' : '选择一种思路，点「演示后续」在棋盘逐步看接法。') + '百分比统一为黑棋预计胜率。' : '当前没有可推荐的落子点，可以选择停一手。';
    content = [title(rows.length === 3 ? '三个候选落点' : '下一手的选择'),para(copy)];
    if (hints.bestMove === 'pass') content.push(para('教练此刻建议停一手。','note'));
    content.push(options(rows));
    if (!game.moves.length && rows.length > 1) content.push(para('空棋盘只列不同的棋形。旋转棋盘或照镜子能重合的走法，只需学一次。','hint-caption'));
    if (game.size === 24) content.push(para('24 路估值用于粗略比较，接近的百分比可以视作同一档。','hint-caption'));
  } else if (note) {
    content = [];
    const notes = !original && note.playerNote ? [note.playerNote,note] : [note];
    for (const item of notes) {
      const headline = (item.color === 'B' ? '黑 ' : '白 ') + moveName(item.move) + ' · ' + (item.title || '本手点评');
      const row = el('article','move-note');
      row.append(el('strong','',headline), para((item.dual ? '巧在一手两用。' : '') + item.reason));
      if (item.plan) row.append(para('接下来　' + item.plan,'note'));
      content.push(row);
    }
    content.push(hintButton());
  } else if (original) {
    content = [title(game.turn === 'B' ? '请落黑子' : '请落白子'),para('双方都由你落子。悔棋可逐手撤回，返回指导棋局会收起这条变化。'),hintButton()];
  } else {
    content = [title('下一手，落在哪里？'),para('请教练标出三个候选点，比较每一手的预计胜率，看看这样下的理由。'),hintButton()];
  }
  const attention = visiblePosition()?.attention ?? [];
  if (attention.length && !game?.finished && !m) {
    const urgent = el('div', 'attention-note');
    urgent.append(el('strong', '', '先看这口气'));
    attention.slice(0, 2).forEach(item => {
      urgent.append(el('p', '', item.text), button('查看 ' + item.anchor + ' 棋串', () => locate(item.anchor), 'text-link'));
    });
    content.unshift(urgent);
  }
  body.replaceChildren(...content);
  body.setAttribute('aria-busy', String(Boolean(busy)));
  if (busy) body.prepend(para(busy + '…', 'analysis-status'));
}
function render() {
  renderBoard();
  $('toggle-candidates').setAttribute('aria-pressed', String(showCandidates));
  renderNavigation();
  $('self-play').disabled = Boolean(!game || busy);
  $('self-play').setAttribute('aria-pressed',String(Boolean(original)));
  $('self-play').textContent = original ? '返回指导棋局' : '自弈推演';
  $('white-owner').textContent = original ? '你' : '教练';
  $('goban').dataset.turn = game?.turn ?? 'B';
  $('room-help').textContent = linePreview ? '逐步演示候选接法，观察每一手的气与势。' : lessonBoard ? '正在回看棋谱，可以从这一手进入自由推演。' : original ? '自弈推演中，你控制黑白双方。' : '你执黑棋，教练执白棋。点选交叉点，开始你的下一手。';
  const legacy = savedFor(9);
  $('legacy-game').hidden = !legacy?.moves.length || game?.size === 9;
  $('legacy-game').disabled = Boolean(busy || original);
  if (legacy?.moves.length) {
    const ended = !legacy.mistake && legacy.moves.length >= 2 && legacy.moves.slice(-2).every(m => m === 'pass');
    $('legacy-game').textContent = ended ? '回看旧九路棋局' : '继续旧九路棋局';
  }
  $('new-label').textContent = original ? '重回推演起点' : game?.size === 9 ? '返回二十四路' : '新开一局';
  const turn = $('turn-label');
  turn.dataset.warning = String(Boolean(game?.mistake));
  turn.textContent = busy || (!game ? '等待连接' : game.mistake ? '复盘第 ' + game.moves.length + ' 手' : game.finished ? '已收棋' : game.turn === 'W' ? '轮到教练执白' : '轮到你执黑');
  $('undo').disabled = Boolean(busy || !game?.moves.length);
  if (original && !busy && !game.mistake) turn.textContent = game.finished ? '推演已收棋' : game.turn === 'W' ? '自弈 · 轮到白棋' : '自弈 · 轮到黑棋';
  if (lessonBoard && !busy) turn.textContent = '回看第 ' + lessonBoard.moves.length + ' 手';
  if (linePreview && !busy) turn.textContent = '候选演示 · 第 ' + linePreview.index + ' 步';
  $('board-preview').hidden = !lessonBoard && !reviewBoard;
  $('preview-label').textContent = linePreview ? (linePreview.candidate === game.mistake ? '正在演示这手的后果' : '正在演示候选变化') : lessonBoard ? '棋盘显示第 ' + lessonBoard.moves.length + ' 手走完的局面' : reviewBoard ? '棋盘显示错着落子前的局面' : '';
  $('preview-action').textContent = lessonBoard ? (reviewBoard ? '返回错着前' : '返回当前棋局') : '看错着后的变化';
  $('preview-action').disabled = Boolean(busy);
  if (lessonBoard) $('undo').disabled = true;
  $('redo').hidden = !original;
  $('redo').disabled = Boolean(busy || lessonBoard || !original?.redo?.length);
  $('export-game').disabled = Boolean(exporting || !game?.moves.length);
  $('export-game').textContent = original ? '导出推演复盘' : '导出全局复盘';
  $('pass').disabled = !playable();
  $('mobile-hint').disabled = !playable();
  $('new-game').disabled = Boolean(busy);
  $('record-count').textContent = '共 ' + (game?.moves.length ?? 0) + ' 手';
  const candidates = boardCandidates();
  const links = $('board-candidates');
  links.hidden = !candidates.length;
  links.replaceChildren(...candidates.map((c,index) => {
    const b = button(moveName(c.move) + '　' + percent(c.winrate),() => locate(c.move),'');
    b.prepend(el('span','number mark-' + index,index+1));
    b.title = '定位 ' + moveName(c.move) + '，黑棋预计胜率 ' + percent(c.winrate);
    return b;
  }));
  const record = $('record-body');
  if (game?.moves.length) {
    const list = el('ol','history-list');
    game.moves.forEach((move,i) => {
      const item = el('li');
      const link = button((i%2 ? '白 ' : '黑 ') + moveName(move), () => viewHistory(i + 1), 'record-move');
      if (!linePreview && visiblePosition()?.moves.length === i + 1) link.setAttribute('aria-current','step');
      item.append(link);
      list.append(item);
    });
    record.replaceChildren(el('p','capture-count','黑棋提子 ' + game.captures.B + '　·　白棋提子 ' + game.captures.W),list);
  } else {
    record.textContent = '落下第一手后，这里会记下双方的走法。';
  }
  renderCoach();
}

bindBoard();
bindZoom();
function closeLessonBoard() {
  if (busy) return;
  if (linePreview) selected = linePreview.candidate.move;
  linePreview = null;
  lessonBoard = shiftFocus = null;
  render();
}
$('preview-action').addEventListener('click', () => {
  if (busy) return;
  if (lessonBoard) return closeLessonBoard();
  if (reviewBoard) {
    lessonBoard = game;
    render();
    teaching.setChange(true);
  }
});
$('self-play').addEventListener('click',toggleVariation);
$('toggle-candidates').addEventListener('click', () => {
  showCandidates = !showCandidates;
  render();
});
$('redo').addEventListener('click',redo);
$('history-first').addEventListener('click', () => viewHistory(0));
$('history-back').addEventListener('click', () => viewHistory(visiblePosition().moves.length - 1));
$('history-next').addEventListener('click', () => viewHistory(visiblePosition().moves.length + 1));
$('history-live').addEventListener('click', closeLessonBoard);
$('guide-open').addEventListener('click',() => $('guide-dialog').showModal());
$('export-game').addEventListener('click', async () => {
  if (exporting || !game?.moves.length) return;
  const source = { size:game.size, moves:game.moves.slice() };
  if (original) {
    let common = 0;
    while (common < source.moves.length && original.game.moves[common] === source.moves[common]) common++;
    source.variationStart = Math.min(common, original.baseBoard.moves.length);
  }
  const controller = new AbortController();
  exporting = controller;
  $('cancel-export').hidden = false;
  $('download-review').hidden = true;
  render();
  const status = $('export-status');
  const total = source.moves.length;
  status.textContent = '正在整理这 ' + total + ' 手，可继续练棋…';
  try {
    const response = await fetch('/api/export', { method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal, body:JSON.stringify(source) });
    if (!response.ok) throw new Error((await response.json()).error);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '', result;
    function updateStatus(line) {
      if (!line.trim()) return;
      const update = JSON.parse(line);
      if (update.error) throw new Error(update.error);
      if (typeof update.filename === 'string' && typeof update.report === 'string') result = update;
      else status.textContent = '正在整理第 ' + update.done + ' / ' + total + ' 手，可继续练棋';
    }
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) updateStatus(line);
    }
    if (buffer.trim()) updateStatus(buffer);
    if (!result?.report) throw new Error('导出中断，请重试。');
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    exportUrl = URL.createObjectURL(new Blob([result.report], {type:'text/markdown;charset=utf-8'}));
    const download = $('download-review');
    download.href = exportUrl;
    download.download = result.filename;
    $('review-privacy').hidden = false;
    download.hidden = false;
    status.textContent = total + ' 手复盘已完成，已保存到本机「围棋复盘」文件夹。';
  } catch (error) {
    status.textContent = controller.signal.aborted ? '已取消本次导出，可随时重新导出。' : '导出未完成，可重试。' + error.message;
  } finally {
    exporting = null;
    $('cancel-export').hidden = true;
    render();
  }
});
$('cancel-export').addEventListener('click', () => exporting?.abort());
$('legacy-game').addEventListener('click',() => switchBoard(9));
$('new-game').addEventListener('click',() => {
  if (original) {
    original.redo = [];
    setGame(original.baseBoard.mistake ? {...original.baseBoard, mistake:null} : original.baseBoard);
    render();
    return;
  }
  if (game?.size === 9) return switchBoard(defaultSize);
  if (game?.moves.length) $('reset-dialog').showModal();
  else reset();
});
$('reset-dialog').addEventListener('close',() => {
  if ($('reset-dialog').returnValue === 'reset') reset();
  $('reset-dialog').returnValue = '';
});
$('undo').addEventListener('click',undo);
$('pass').addEventListener('click',() => nextTurn('pass'));
$('mobile-hint').addEventListener('click',async () => {
  if (!hints) await requestHints();
  if (hints && matchMedia('(max-width:1040px)').matches) $('coach-body').scrollIntoView({ block:'start' });
});
restore();
