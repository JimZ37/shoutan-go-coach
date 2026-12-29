'use strict';

const { play, parsePoint, coordinate, adjacentGroups, region, explain, diagnose } = require('./rules.cjs');
const { describeShift } = require('./influence.cjs');

const side = turn => turn === 'B' ? '黑' : '白';

// Read both sides of the contact. A forcing move can also be a rescue or self-atari.
function readMove(p, move, next = play(p, move)) {
  const { size, turn } = p;
  const base = { move, color:turn };
  if (move === 'pass') return { ...base, title:'停手', reason:next.finished ? '双方连续停手，开始数子。' : '让对方先走，检查交界处还有没有能争的空点。' };
  const point = parsePoint(move, size);
  const before = p.board.flat(), after = next.board.flat();
  const id = n => coordinate(n, size);
  const anchor = group => id(group.members.values().next().value);
  const own = region(after, size, point);
  const air = [...own.border].filter(n => !after[n]);
  const friends = adjacentGroups(before, size, point, after[point]).sort((a,b) => a.liberties.length - b.liberties.length);
  const enemies = adjacentGroups(before, size, point, 3 - after[point]).sort((a,b) => a.liberties.length - b.liberties.length);
  const captured = next.captures[turn] - p.captures[turn];
  const attacks = enemies.filter(g => g.liberties.length === 2);
  const weak = friends.find(g => g.liberties.length <= 2 && g.liberties.length < air.length);
  const foe = side(next.turn);
  const effects = [];
  if (captured) effects.push(`提走 ${captured} 颗${foe}子，腾出 ${anchor(enemies[0])} 一带的空间`);
  for (const target of attacks.slice(0,2)) {
    const exit = id(target.liberties.find(n => n !== point));
    effects.push(`把${foe}棋 ${anchor(target)} 这串逼到只剩 ${exit} 一口气`);
  }
  const attack = effects.length > 0;
  if (weak) effects.push(`让己方 ${anchor(weak)} 从 ${weak.liberties.length} 口气增至 ${air.length} 口`);
  if (friends.length > 1) effects.push(`把 ${anchor(friends[0])} 和 ${anchor(friends[1])} 接成一串，消除这里的断点`);
  const defense = weak || friends.length > 1;
  const risk = air.length === 1;
  if (risk) {
    const exit = id(air[0]);
    const canTake = legalLine(next,[exit]).length > 0;
    effects.push(`自己这串只剩 ${exit} 一口气，` + (canTake
      ? `${foe}棋接着走 ${exit} 就能提掉这 ${own.members.size} 子`
      : `${foe}棋受棋规限制，暂时不能在 ${exit} 回提`));
  }
  if (effects.length) {
    const double = attacks.length >= 2;
    let title = weak ? '防守 · 解围' : '防守 · 连接';
    if (attack) title = captured ? '进攻 · 提子' : '进攻 · 打吃';
    if (double) title = '双打吃';
    if (attack && defense) title = '攻守兼顾';
    if (risk) title = '留意反击';
    let reason = effects.join('，') + '。';
    if (double) reason += '对方若只顾一边，另一串仍受威胁。';
    else if (attacks.length && !risk) {
      const target = attacks[0];
      const exit = id(target.liberties.find(n => n !== point));
      if (legalLine(next,['pass',exit]).length === 2) {
        reason += `若${foe}棋停手，${side(turn)}棋就能走 ${exit} 提掉这 ${target.members.size} 子。`;
      }
    }
    return { ...base, title, reason, tactical:true, dual:!risk && (double || (attack && Boolean(defense))) };
  }
  if (enemies.length) {
    const target = enemies[0];
    const exits = target.liberties.filter(n => n !== point);
    const trade = friends.length ? `同时接上己方 ${anchor(friends[0])}，整串有 ${air.length} 口气` : `新子有 ${air.length} 口气`;
    const purpose = enemies.length > 1 ? `卡住 ${anchor(target)} 与 ${anchor(enemies[1])} 的联络点` : `压缩${foe}棋 ${anchor(target)} 的出路`;
    return { ...base, title:enemies.length > 1 ? '进攻 · 阻断联络' : '进攻 · 紧气', tactical:true,
      reason:`${purpose}，${anchor(target)} 从 ${target.liberties.length} 口气减到 ${exits.length} 口。${trade}。` };
  }
  if (friends.length) {
    const from = friends[0];
    const gain = air.length - from.liberties.length;
    const exits = air.filter(n => !from.liberties.includes(n)).map(id);
    return { ...base, title:gain > 0 ? '防守 · 向外长' : '补强联络',
      reason:`接上 ${anchor(from)}，整串由 ${from.liberties.length} 口气变为 ${air.length} 口。` +
        (exits.length ? `新添的气在 ${exits.join('、')}。` : '这手占了自己的一口气，要算清交换的代价。') };
  }
  return readSpacing(p, move, point, before, after[point], air.length);
}

function readSpacing(p, move, point, before, color, liberties) {
  const {size, turn} = p;
  const foe = turn === 'B' ? '白' : '黑';
  const base = {move, color:turn};
  const id = n => coordinate(n,size);
  const x = point % size, y = Math.floor(point / size);
  const near = before.flatMap((stone, n) => {
    const distance = Math.abs(n % size - x) + Math.abs(Math.floor(n / size) - y);
    return stone && distance <= 4 ? [{ stone, n, distance }] : [];
  }).sort((a,b) => a.distance - b.distance);
  const ally = near.find(a => a.stone === color);
  const rival = near.find(a => a.stone !== color);
  if (rival && (!ally || rival.distance < ally.distance)) {
    return { ...base, title:'逼近 · 限制展开', reason:`从 ${move} 逼近${foe}棋 ${id(rival.n)}，争夺两子之间的空间。` +
      (ally ? `附近有 ${id(ally.n)} 接应，可以一边施压一边联络。` : '附近缺少己方接应，先给新子留出向外走的路。') };
  }
  if (ally && ally.distance > 2) return { ...base, title:'展开 · 相互接应', reason:`与己方 ${id(ally.n)} 遥相呼应，向 ${move} 一侧拓展。两子之间还有空隙，要留意对方切入。` };
  const local = explain(p, move);
  const corner = (x < size/2 ? '左' : '右') + (y < size/2 ? '上' : '下');
  const a = Math.min(x+1, size-x), b = Math.min(y+1, size-y);
  let reason = local.reason;
  if (!ally && Math.min(a,b) === 1) reason = `贴着最外一线，只有 ${liberties} 口气，向外发展的选择较少。`;
  else if (!ally && Math.max(a,b) <= 5 && size === 24) {
    if (a === 3 && b === 3) reason = `先在${corner}角扎根，借两条边围空。对方若从外侧压住，向中央发展就得多花一手。`;
    else if (Math.min(a,b) <= 3) reason = `先照应${corner}角的${a < b ? corner[0] : corner[1]}边。以后从${a < b ? corner[1] : corner[0]}边补一子，两边就能互相接应。`;
    else reason = `从${corner}角向${corner[0]}边和${corner[1]}边展开，角里仍留有对方侵入的空间。`;
    return { ...base, title:local.title, reason, corner };
  }
  return { ...base, title:local.title, reason };
}

function continuation(p, line) {
  if (!line.length) return '';
  let state = play(p, line[0]);
  const steps = [];
  const first = readMove(p,line[0],state);
  for (const move of line.slice(1,3)) {
    const next = play(state, move);
    const note = readMove(state, move, next);
    const player = side(state.turn) + '棋';
    const playAt = move === 'pass' ? '停手' : '走 ' + move;
    if (note.corner) {
      if (!steps.length) steps.push(`若${player}${playAt} 抢${note.corner}角，`);
      else {
        const shared = first.corner && [...first.corner].find(edge => note.corner.includes(edge));
        const purpose = shared ? `让两角遥相呼应，接下来可沿${shared}边展开` : '先占一处大场，等对方靠近再决定守哪一边';
        steps.push(`${player}可${playAt} 占${note.corner}角，${purpose}。`);
      }
    } else {
      const action = note.reason.split('。')[0] + '。';
      steps.push((steps.length ? player + '可' : '若' + player) + playAt + '，' + action);
    }
    state = next;
  }
  if (steps.length) return steps.join('').replace(/，$/, '，先检查原来的落点有没有受到直接威胁。');
  if (state.finished) return '双方停手后按盘面数子。';
  if (line[0] === 'pass') return '若对方继续落子，先检查边界处的断点。';
  const cells = state.board.flat();
  const own = region(cells, p.size, parsePoint(line[0], p.size));
  const exits = [...own.border].filter(n => !cells[n]).map(n => coordinate(n, p.size));
  return `先看 ${exits.slice(0,3).join('、')} 这些气点。对方若来紧气，优先找能和同伴连上的方向。`;
}

function candidateLesson(p, candidate) {
  const { move, winrate } = candidate;
  const pv = legalLine(p, candidate.pv?.[0] === move ? candidate.pv : [move]);
  const note = readMove(p, move);
  return { ...explain(p, move), move, winrate, title:note.title, summary:note.reason, pv, plan:continuation(p, pv) };
}

function lossFor(turn, before, after) {
  const drop = turn === 'B' ? before - after : after - before;
  return drop > 0.05 + 1e-12 ? drop : 0;
}

function correction(p, move, before, after, ply) {
  const drop = lossFor(p.turn, before.winrate, after.winrate);
  if (!drop) return null;
  const next = play(p, move);
  const choices = (before.candidates ?? []).filter(c => c.move !== move && c.move !== 'pass' &&
    (p.turn === 'B' ? c.winrate > after.winrate : c.winrate < after.winrate));
  if (before.bestMove === 'pass' && move !== 'pass') choices.unshift({ move:'pass', winrate:before.winrate, pv:before.pv });
  const candidates = choices.slice(0,3).map(c => candidateLesson(p,c));
  // A second, shallower search can disagree with the original first choice.
  // Keep the warning and a comparison line without claiming a proven mistake.
  const best = before.bestMove === move ? null : candidates[0];
  const reply = after.bestMove;
  const line = legalLine(next, after.pv?.[0] === reply ? after.pv : [reply], 5);
  const lesson = best ? diagnose(p, move, line[0], best.move) : {
    reason:readMove(p, move, next).reason + '手前和手后的估值有分歧，暂时无法确认更好的替代。',
    reflection:'看清对方下一手能拿走什么，再决定自己最想留下什么。'
  };
  if (before.ownership && after.ownership) {
    const shift = describeShift(p, next, move, ply, before.ownership, after.ownership);
    if (shift.significant && shift.focus) lesson.reason += shift.text.split('。')[0] + '。';
  }
  const pv = [move,...line];
  let fix = '回到手前，先检查被打吃的棋能否获救，再比较附近的连接点。';
  if (best) fix = `建议${best.move === 'pass' ? '停一手' : '改走 ' + best.move}。${best.summary}`;
  else if (candidates.length) fix = `可试下 ${candidates[0].move} 作对照。${candidates[0].summary}`;
  else if (line[1] && line[1] !== 'pass') fix = `保留这手时，若对方${reply === 'pass' ? '停手' : '走 ' + reply}，可用 ${line[1]} 应对。`;
  else if (next.finished) fix = '回到停手前，检查边界和死活，再决定是否结束对局。';
  return { move, color:p.turn, before:before.winrate, after:after.winrate, drop, hasBetterMove:Boolean(best), candidates,
    ...lesson, consequence:continuation(p,pv), fix, pv };
}

// A principal variation is illustrative. Replay every move with the same rules
// as the real board, stopping before an illegal or post-game continuation.
function legalLine(position, line, limit = 6) {
  const moves = [];
  let current = position;
  for (const move of (Array.isArray(line) ? line : []).slice(0, limit)) {
    if (current.finished) break;
    try { current = play(current, move); } catch { break; }
    moves.push(move);
  }
  return moves;
}

function attention(position, groups) {
  if (position.finished) return [];
  const cells = position.board.flat();
  const own = position.turn === 'B' ? 1 : 2;
  return groups.filter(group => group.liberties.length === 1).map(group => {
    const anchor = group.stones[0];
    const color = cells[parsePoint(anchor, position.size)] === 1 ? 'B' : 'W';
    const friendly = cells[parsePoint(anchor, position.size)] === own;
    return {
      anchor, color, liberty: group.liberties[0], stones: group.stones.length, friendly,
      text: (color === 'B' ? '黑棋 ' : '白棋 ') + anchor + ' 这串 ' + group.stones.length +
        ' 子只剩 ' + group.liberties[0] + ' 一口气。' +
        (friendly ? '先比较长出、连接或提掉对手能否解围。' : '可以先检查最后一口气是否能提子，留意劫与对方反击。'),
    };
  }).sort((a, b) => Number(b.friendly) - Number(a.friendly) || b.stones - a.stones);
}

function lineFrames(position, history, line, snapshot) {
  const frames = [snapshot(position, history)];
  let current = position;
  const moves = history.slice();
  for (const move of legalLine(position, line)) {
    const note = readMove(current, move);
    current = play(current, move);
    moves.push(move);
    frames.push({ ...snapshot(current, moves.slice()), previewNote: note });
  }
  return frames;
}

module.exports = { legalLine, attention, lineFrames, readMove, continuation, candidateLesson, lossFor, correction };
