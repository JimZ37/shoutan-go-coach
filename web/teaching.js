'use strict';

function createTeachingView({ redraw, viewMove }) {
  const byId = id => document.getElementById(id);
  const prefsKey = 'shoutan.teaching.v1';
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(prefsKey)) || {}; } catch {}
  let liberties = prefs.liberties !== false;
  let influence = prefs.influence !== false;
  let change = false;
  let active = '', timer, controller, data;
  const cache = new Map();

  function node(tag, className, label) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (label) n.textContent = label;
    return n;
  }
  function press(id, value) { byId(id).setAttribute('aria-pressed', String(value)); }
  function switchLayer(isLiberties) {
    if (isLiberties) liberties = !liberties;
    else influence = !influence;
    try { localStorage.setItem(prefsKey, JSON.stringify({ liberties, influence })); } catch {}
    redraw();
  }
  function setChange(on) { change = on; redraw(); }
  byId('toggle-liberties').onclick = () => switchLayer(true);
  byId('toggle-influence').onclick = () => switchLayer(false);
  byId('field-position').onclick = () => setChange(false);
  byId('field-change').onclick = () => setChange(true);

  function notes(result) {
    const rows = result.changes.map(item => {
      const row = node('article', 'influence-turn');
      const black = item.color === 'B';
      const header = node('div', 'influence-ply');
      const label = '第 ' + item.ply + ' 手 · ' + (black ? '黑' : '白') + ' ' + (item.move === 'pass' ? '停一手' : item.move);
      header.append(node('i', 'mini-stone ' + (black ? 'black' : 'white')), label);
      row.append(header, node('h3', '', item.title));
      // Quiet moves keep a single line. Detail belongs to a visible shift or a fight.
      if (item.significant || item.tactical || result.changes.length === 1) row.append(node('p', '', item.text));
      if (item.move !== 'pass' || item.focus) {
        const link = node('button', 'text-link', item.focus ? '看 ' + item.focus + ' 的变化' : '对照本手变化');
        link.type = 'button';
        link.onclick = () => viewMove(item.ply, item.focus || item.move);
        row.append(link);
      }
      return row;
    });
    byId('influence-notes').replaceChildren(...rows);
  }
  function fieldValues() { return change ? data?.delta : data?.ownership; }

  async function load(key, position, plies, signal) {
    try {
      const res = await fetch('/api/influence', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ size: position.size, moves: position.moves, plies })
      });
      if (!res.ok) throw new Error();
      const result = await res.json();
      if (signal.aborted || key !== active) return;
      if (result.size !== position.size || result.ownership?.length !== result.size ** 2 ||
          result.delta?.length !== result.ownership.length || !Array.isArray(result.changes)) throw new Error();
      if (cache.size >= 32) cache.delete(cache.keys().next().value);
      cache.set(key, result);
      data = result;
      TeachingBoard.setOwnership(fieldValues(), influence, change);
      notes(result);
    } catch {
      if (signal.aborted || key !== active) return;
      const retry = node('button', 'text-link', '重新分析');
      retry.type = 'button';
      retry.onclick = () => { active = ''; redraw(); };
      byId('influence-notes').replaceChildren('这一手的势力图暂未算出。', retry);
    }
  }

  function render(position, cells, plies) {
    const ply = position?.moves.length ?? 0;
    const key = position && influence ? position.size + '/' + plies + '/' + position.moves.join(',') : '-';
    if (key !== active) {
      clearTimeout(timer);
      controller?.abort();
      active = key;
      data = cache.get(key);
      if (data) notes(data);
      else if (influence && position && ply) {
        byId('influence-notes').textContent = '正在比较第 ' + ply + ' 手前后的棋形…';
        controller = new AbortController();
        const signal = controller.signal;
        timer = setTimeout(() => load(key, position, plies, signal), 160);
      } else {
        byId('influence-notes').textContent = '落下第一子后，可以看它先影响了哪一片空点。';
      }
    }
    press('toggle-liberties', liberties);
    press('toggle-influence', influence);
    press('field-position', !change || !ply);
    press('field-change', change && Boolean(ply));
    byId('field-change').disabled = !ply;
    for (const id of ['influence-panel','field-legend','field-choices']) byId(id).hidden = !influence;
    const last = position?.lastMove;
    const currentLabel = '第 ' + ply + ' 手' + (ply % 2 ? '黑' : '白') + (last === 'pass' ? '停手' : ' ' + last);
    byId('black-key').textContent = change && ply ? '天蓝色 · 黑势增强' : '天蓝色 · 偏黑';
    byId('white-key').textContent = change && ply ? '深红 · 白势增强' : '深红 · 偏白';
    byId('field-caption').textContent = change && ply ? currentLabel + ' 与手前相比，色块明显处变化大，木色处变化小。' : '色块越明显，归属倾向越强。木色表示仍可争夺。';
    byId('estimate-note').textContent = '色块取自 KataGo 对终局归属的估计。读外势时，也看棋子能向哪里接应。' + (position?.size === 24 ? '24 路超出模型训练尺寸，宜看成片变化。' : '');
    TeachingBoard.render({ position, cells, ownership: fieldValues(), showLiberties: liberties, showInfluence: influence, isChange: change });
  }
  return { render, setChange };
}
