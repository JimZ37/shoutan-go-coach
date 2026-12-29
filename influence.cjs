'use strict';

const { coordinate, parsePoint, adjacentGroups, region } = require('./rules.cjs');

const colorName = color => color === 'B' ? '黑棋' : '白棋';
function edgeDepth(x, y, size) {
  return Math.min(x, y, size - 1 - x, size - 1 - y);
}

function area(x, y, size) {
  const col = Math.min(2, Math.floor(x * 3 / size));
  const row = Math.min(2, Math.floor(y * 3 / size));
  return [['左上', '上边', '右上'], ['左边', '中央', '右边'], ['左下', '下边', '右下']][row][col];
}

// Measure only points empty both before and after. A stone simply appearing
// or disappearing on its intersection is not evidence of outside influence.
// Require several nearby points to shift together, not one noisy estimate.
function strongestPatches(previous, current, before, after, size, moveId, allowDistant) {
  const local = new Map(), distant = new Map();
  const radius = size === 9 ? 4 : 5;
  for (let id = 0; id < current.length; id++) {
    if (previous[id] || current[id]) continue;
    const delta = after[id] - before[id];
    if (Math.abs(delta) < 0.20) continue;
    const x = id % size, y = Math.floor(id / size), sign = Math.sign(delta);
    const distance = moveId === null ? Infinity : Math.abs(x - moveId % size) + Math.abs(y - Math.floor(moveId / size));
    const nearMove = distance <= radius;
    if (!nearMove) {
      if (!allowDistant) continue;
      // A remote, vacant corner may oscillate whenever the turn switches,
      // particularly on 24 lines. Only discuss a distant, identifiable fight.
      let black = false, white = false;
      for (let row = Math.max(0, y-3); row <= Math.min(size-1, y+3); row++) {
        for (let col = Math.max(0, x-3); col <= Math.min(size-1, x+3); col++) {
          if (Math.abs(row - y) + Math.abs(col - x) > 3) continue;
          const stone = current[row * size + col];
          if (stone === 1) black = true;
          if (stone === 2) white = true;
        }
      }
      if (!black || !white) continue;
    }
    let count = 0, sumBefore = 0, sumAfter = 0;
    for (let row = Math.max(0, y-1); row <= Math.min(size-1, y+1); row++) {
      for (let col = Math.max(0, x-1); col <= Math.min(size-1, x+1); col++) {
        const nearby = row * size + col;
        if (previous[nearby] || current[nearby] || (after[nearby] - before[nearby]) * sign < 0.16) continue;
        count++;
        sumBefore += before[nearby];
        sumAfter += after[nearby];
      }
    }
    if (count < 3 || Math.abs(sumAfter - sumBefore) / count < 0.24) continue;
    const strength = Math.abs(sumAfter - sumBefore) / Math.sqrt(count);
    const strongest = nearMove ? local : distant;
    const best = strongest.get(sign);
    if (!best || strength > best.strength || (strength === best.strength && distance < best.distance)) {
      strongest.set(sign, { id, x, y, distance, strength, sign, before: sumBefore / count, after: sumAfter / count });
    }
  }
  return [...(local.size ? local : distant).values()].sort((a, b) => b.strength - a.strength || a.distance - b.distance);
}

function describeShift(previous, next, move, ply, before, after) {
  const { size, turn: color } = previous;
  const note = { ply, color, move, focus: null, significant: false, weight: 0 };
  const name = colorName(color);
  const previousCells = previous.board.flat(), cells = next.board.flat();
  if (move === 'pass') {
    if (next.finished) return { ...note, title: '双方连续停手',
      text: '第二次停手结束本局，棋子位置没变。势力图保留引擎的估计，终局面板可查看数子结果。' };
    const opponent = colorName(next.turn);
    if (!cells.some(Boolean)) return { ...note, title: name + '停一手', text: '盘上还没有棋子，' + opponent + '可以先选落点。' };
    const [patch] = strongestPatches(previousCells, cells, before, after, size, null, true);
    if (!patch) return { ...note, title: name + '停一手', text: '棋子位置没变，轮到' + opponent + '先走。附近空点的归属估计变化很小。' };
    const focus = coordinate(patch.id, size);
    return { ...note, significant: true, weight: patch.strength, focus, title: '停手后再看' + area(patch.x, patch.y, size),
      text: '棋子位置没变，轮到' + opponent + '先走。与停手前相比，' + focus + ' 一带的估计向' + colorName(patch.sign > 0 ? 'B' : 'W') + '偏移。' };
  }
  const moveId = parsePoint(move, size);
  const x = moveId % size, y = Math.floor(moveId / size);
  if (!previousCells.some(Boolean)) {
    return { ...note, focus: move, title: area(x, y, size) + '落下第一子', text: '先看 ' + move + ' 周围哪些空点染上了颜色。等对手靠近，两边的分界才会逐渐清楚。' };
  }
  const [patch, other] = strongestPatches(previousCells, cells, before, after, size, moveId, ply > size);
  const captured = next.captures[color] - previous.captures[color];
  const opposite = colorName(color === 'B' ? 'W' : 'B');
  const ownColor = cells[moveId];
  const enemyInAtari = adjacentGroups(cells, size, moveId, 3 - ownColor).find(group => group.liberties.length === 1);
  const connections = adjacentGroups(previousCells, size, moveId, ownColor);
  let tactic = '';
  if (captured) {
    const own = region(cells, size, moveId);
    const liberties = [...own.border].filter(id => cells[id] === 0);
    if (captured === 1 && own.members.size === 1 && liberties.length === 1) {
      return { ...note, significant: true, weight: 5, focus: coordinate(liberties[0], size), title: '劫形里的势还会变',
        text: name + '提了一颗子，' + move + ' 自己也只剩 ' + coordinate(liberties[0], size) + ' 一口气。留意下一次能否回提，眼前的颜色还会变。' };
    }
    tactic = name + '提走了 ' + captured + ' 子。';
  }
  if (!patch) {
    let focus = move;
    const own = region(cells, size, moveId);
    const liberties = [...own.border].filter(id => cells[id] === 0);
    const opponentsClose = previousCells.some((stone, id) => stone === 3 - ownColor &&
      Math.abs(x - id % size) + Math.abs(y - Math.floor(id / size)) <= 2);
    let title = '落点附近的势变化不大';
    if (enemyInAtari) {
      focus = coordinate(enemyInAtari.liberties[0], size);
      title = '先看被打吃的' + opposite;
      tactic += opposite + ' ' + coordinate(enemyInAtari.members.values().next().value, size) + ' 这串只剩 ' + focus + ' 一口气。';
    } else if (liberties.length === 1) {
      focus = coordinate(liberties[0], size);
      title = name + '只剩一口气';
      tactic += move + ' 这串棋只剩 ' + focus + ' 一口气，先看对手从这里提子会怎样。';
    } else if (connections.length) {
      title = name + '接在一起，共有 ' + liberties.length + ' 口气';
      if (opponentsClose) {
        // Among this stone's liberties, find a point one step closer to the
        // centre. This is a direction to inspect, not an engine recommendation.
        const center = (size - 1) / 2;
        const distanceToCenter = id => (id % size - center) ** 2 + (Math.floor(id / size) - center) ** 2;
        const outward = liberties.filter(id => Math.abs(x - id % size) + Math.abs(y - Math.floor(id / size)) === 1 &&
          distanceToCenter(id) < distanceToCenter(moveId)).sort((a,b) => distanceToCenter(a) - distanceToCenter(b))[0];
        if (outward !== undefined) {
          focus = coordinate(outward, size);
          tactic += focus + ' 是这串棋朝中央的一口气。对方若占住它，还有哪条路能向外走？';
        }
      }
    }
    return { ...note, focus, title, tactical: opponentsClose || captured > 0 || liberties.length === 1,
      text: tactic + '附近空点的归属估计变化不大。' };
  }
  const gaining = patch.sign > 0 ? 'B' : 'W';
  const toward = colorName(gaining);
  const away = colorName(gaining === 'B' ? 'W' : 'B');
  const focus = coordinate(patch.id, size);
  const sector = area(patch.x, patch.y, size);
  let title = sector + '一带更偏向' + toward;
  let text = focus + ' 周围几个空点，' + toward + '比上一手更有机会争到。';
  if (patch.after * patch.sign < -0.12) {
    title = sector + '的' + away + '优势变薄';
    text = focus + ' 附近仍偏向' + away + '，但这一带的颜色变淡了，' + toward + '多了一点争夺的余地。';
  } else if (patch.before * patch.sign < -0.12 && patch.after * patch.sign > 0.12) {
    text = focus + ' 附近原先偏向' + away + '，现在这片空点更偏向' + toward + '。';
  }
  const contact = previousCells.some((stone, id) => stone === 3 - ownColor &&
    Math.abs(x - id % size) + Math.abs(y - Math.floor(id / size)) <= 4);
  if (!contact && !captured && ply <= Math.ceil(size / 2)) {
    // A free corner in the opening is worth showing on the board, but seldom
    // needs a paragraph or a place among a full game's turning points.
    return { ...note, focus, title, text };
  }
  const depth = edgeDepth(patch.x, patch.y, size);
  const otherDepth = other && edgeDepth(other.x, other.y, size);
  if (enemyInAtari && patch.distance <= 5) {
    const stone = coordinate(enemyInAtari.members.values().next().value, size);
    tactic += opposite + ' ' + stone + ' 这串只剩 ' + coordinate(enemyInAtari.liberties[0], size) + ' 一口气。它往外逃时，有自己的棋能接应吗？';
  } else if (other && other.strength >= patch.strength * 0.65 && Math.abs(depth - otherDepth) >= 2 &&
             patch.distance <= 6 && other.distance <= 6) {
    const outside = otherDepth > depth;
    tactic += '同时，' + coordinate(other.id, size) + ' 一带向' + away + '偏移。'
      + (outside ? toward + '沿边有了争夺空间。再往中央看，' + away + '哪颗子能来接应？'
        : '靠边一侧给' + away + '留下了空间，' + toward + '的变化集中在朝中央的一侧。');
  } else if (patch.distance <= 5 && gaining === color) {
    if (depth >= edgeDepth(x, y, size) + 1) {
      tactic += '这片空点在 ' + move + ' 朝中央的一侧。往这个方向走，下一颗己方棋能在哪里接应？';
    } else if (connections.length >= 2) {
      tactic += move + ' 把原先分开的棋直接连在了一起，可以从连成的整串往外找接应。';
    } else if (depth < 3) {
      tactic += '变化贴着盘边。再往中央看一线，那里还有同样深的颜色吗？';
    }
  }
  if (!tactic && patch.distance > 5) {
    tactic = '这里离落点 ' + move + ' 较远，可以等下一手再看这片颜色是否稳住。';
  } else if (!tactic && contact) {
    tactic = '在推演里沿 ' + focus + ' 这一侧试一手，看看哪串棋先需要补气。';
  }
  return { ...note, significant: true, weight: patch.strength + (contact ? 0.5 : 0), focus, title, text: text + tactic };
}

module.exports = { describeShift };
