'use strict';

const columns = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

function coordinate(point, size) {
  return columns[point % size] + (size - Math.floor(point / size));
}

function parsePoint(move, size) {
  const match = typeof move === 'string' && /^([A-HJ-Z])([1-9]\d?)$/i.exec(move.trim());
  if (match) {
    const x = columns.indexOf(match[1].toUpperCase());
    const y = size - Number(match[2]);
    if (x < size && y >= 0 && y < size) return y * size + x;
  }
  throw new Error('这个坐标不在棋盘上。请点选棋盘上的交叉点。');
}

function neighbors(point, size) {
  const result = [];
  if (point >= size) result.push(point - size);
  if (point < size * (size - 1)) result.push(point + size);
  if (point % size > 0) result.push(point - 1);
  if (point % size < size - 1) result.push(point + 1);
  return result;
}

// A region works for a connected string of stones or a connected patch of empty board.
function region(cells, size, start) {
  const members = new Set([start]);
  const border = new Set();
  for (const point of members) {
    for (const next of neighbors(point, size)) {
      if (cells[next] === cells[start]) members.add(next);
      else border.add(next);
    }
  }
  return {members, border};
}

function adjacentGroups(cells, size, point, color) {
  const groups = [];
  for (const next of neighbors(point, size)) {
    if (cells[next] !== color || groups.some(group => group.members.has(next))) continue;
    const group = region(cells, size, next);
    group.liberties = [...group.border].filter(id => cells[id] === 0);
    groups.push(group);
  }
  return groups;
}

function position(moves = [], size = 24) {
  if (!Array.isArray(moves)) throw new Error('棋谱应按先后顺序记录落子。');
  if (!Number.isInteger(size) || size < 2 || size > columns.length) throw new Error('棋盘大小无效。');
  const board = Array.from({length: size}, () => Array(size).fill(0));
  return moves.reduce(play, {
    size, board, turn: 'B', captures: {B: 0, W: 0}, passes: 0, finished: false,
    history: new Set(['0'.repeat(size * size)])
  });
}

function stoneGroups(state) {
  const cells = state.board.flat();
  const seen = new Set();
  const groups = [];
  for (let point = 0; point < cells.length; point++) {
    if (!cells[point] || seen.has(point)) continue;
    const { members, border } = region(cells, state.size, point);
    for (const member of members) seen.add(member);
    groups.push({
      stones: [...members].map(id => coordinate(id, state.size)),
      liberties: [...border].filter(id => !cells[id]).map(id => coordinate(id, state.size)),
    });
  }
  return groups;
}

function isPass(move) {
  return typeof move === 'string' && move.trim().toLowerCase() === 'pass';
}

function play(state, move) {
  if (state.finished) throw new Error('双方已经连续停手，这一局已结束。');
  const {size, turn} = state;
  const nextTurn = turn === 'B' ? 'W' : 'B';
  if (isPass(move)) {
    const passes = state.passes + 1;
    return {...state, turn: nextTurn, passes, finished: passes === 2};
  }
  const point = parsePoint(move, size);
  const cells = state.board.flat();
  if (cells[point]) throw new Error('这个交叉点已经有棋子了，请选一个空点。');
  const stone = turn === 'B' ? 1 : 2;
  cells[point] = stone;
  let removed = 0;
  for (const enemy of adjacentGroups(cells, size, point, 3 - stone)) {
    if (enemy.liberties.length) continue;
    for (const id of enemy.members) cells[id] = 0;
    removed += enemy.members.size;
  }
  const own = region(cells, size, point);
  if (![...own.border].some(id => cells[id] === 0)) {
    throw new Error('这里是禁入点。落下后己方一口气也没有，也提不掉对方的棋子。');
  }
  const key = cells.join('');
  if (state.history.has(key)) {
    throw new Error('打劫时不能这样回提，因为会重现之前的棋形。请先在别处走一手。');
  }
  const board = state.board.map((_, row) => cells.slice(row * size, (row + 1) * size));
  return {
    size, board, turn: nextTurn, captures: {...state.captures, [turn]: state.captures[turn] + removed},
    passes: 0, finished: false, history: new Set(state.history).add(key)
  };
}

function score(state, komi = 7.5, deadStones = []) {
  const cells = state.board.flat();
  if (!Array.isArray(deadStones)) throw new Error('终局判定需要一组死子坐标。');
  const dead = new Set();
  for (const move of deadStones) {
    const id = parsePoint(move, state.size);
    if (!cells[id]) throw new Error('终局死子坐标指向了空点。');
    if (!dead.has(id)) {
      for (const stone of region(cells, state.size, id).members) dead.add(stone);
    }
  }
  for (const id of dead) cells[id] = 0;
  const points = [0, 0, komi];
  const seen = new Set();
  for (let id = 0; id < cells.length; id++) {
    if (cells[id]) {
      points[cells[id]]++;
    } else if (!seen.has(id)) {
      const space = region(cells, state.size, id);
      for (const empty of space.members) seen.add(empty);
      const colors = new Set([...space.border].map(next => cells[next]));
      if (colors.size === 1) points[[...colors][0]] += space.members.size;
    }
  }
  const [, black, white] = points;
  return {black, white, winner: black === white ? 'draw' : black > white ? 'B' : 'W', margin: Math.abs(black - white)};
}

function lesson(title, reason, reflection) {
  return {title, reason, reflection};
}

function anchor(group, size) {
  return coordinate(group.members.values().next().value, size);
}

function explainLocal(state, move, next) {
  if (isPass(move)) {
    if (next.finished) return lesson('双方停手数子', '对手上一手已经停手。这次停手会结束本局。数子时先移除判死的棋串，再计算各方的活子和各自围住的空点。', '知道自己还有什么要守，也知道何时已经足够。');
    return lesson('停一手，检查边界', '这一手把落子的机会交给对方。停手前，沿着双方交界找一圈，看看还有没有能救的棋或能争的空点。', '能动手是一种自由，知道为何收手也是。');
  }
  const {size, turn} = state;
  const point = parsePoint(move, size);
  const here = coordinate(point, size);
  const before = state.board.flat();
  const after = next.board.flat();
  const color = after[point];
  const own = region(after, size, point);
  const liberties = [...own.border].filter(id => after[id] === 0);
  const captured = next.captures[turn] - state.captures[turn];
  if (captured) {
    return lesson('收掉最后一口气', `${here} 原是对方紧贴棋串的最后一个空点。下在这里能提走 ${captured} 颗棋子，腾出的交叉点又成了空点。`, '找到不可替代的一点，比在每个方向都用力更有效。');
  }
  const friends = adjacentGroups(before, size, point, color);
  const rescued = friends.find(group => group.liberties.length === 1);
  if (rescued && liberties.length > 1) {
    return lesson('让被围的棋喘口气', `${anchor(rescued, size)} 所在的棋串只剩 ${here} 一口气。沿这里长出一子，连成的整串棋现在共有 ${liberties.length} 口气。`, '困境里最宝贵的收获，有时只是让下一步重新有得选。');
  }
  if (liberties.length === 1) {
    return lesson('先认清这手的代价', `下在 ${here} 后，这串棋只剩 ${coordinate(liberties[0], size)} 一口气。试着找出对手从那里收紧包围时，别处有没有补偿。`, '愿意付出代价之前，先把代价看清楚。');
  }
  const pressured = adjacentGroups(after, size, point, 3 - color).find(group => group.liberties.length === 1);
  if (pressured) {
    return lesson('打吃，逼出一个选择', `${here} 占去对方一口气，${anchor(pressured, size)} 所在的棋串只剩 ${coordinate(pressured.liberties[0], size)} 这一个出口。这种只剩一口气的局面叫「打吃」。`, '施加压力的用意，在于先看见对方接下来有哪些选择。');
  }
  if (friends.length > 1) {
    return lesson('把分开的棋接成一串', `${here} 两侧的 ${anchor(friends[0], size)} 和 ${anchor(friends[1], size)} 原先分属两串。填上这个空点，它们就能共享 ${liberties.length} 口气。`, '联络让一处的余地，也成为另一处的退路。');
  }
  if (friends.length) {
    return lesson('沿着自己的棋长一手', `${here} 紧挨己方 ${anchor(friends[0], size)}，落子就能接上。沿整串棋的上下左右数一圈，可找到 ${liberties.length} 个不同的空点，这些就是它的气。`, '向外多走一步时，仍能借到身后同伴的力量。');
  }
  const enemies = adjacentGroups(after, size, point, 3 - color);
  if (enemies.length) {
    return lesson('贴住对方，观察气的变化', `${here} 紧挨对方 ${anchor(enemies[0], size)}，占去了它原来的一口气。自己的新子有 ${liberties.length} 口气，可以和对方对照着数。`, '靠近之前先看双方的余地，勇气才有方向。');
  }
  const x = point % size, y = Math.floor(point / size);
  const xLine = Math.min(x + 1, size - x), yLine = Math.min(y + 1, size - y);
  const corner = (x < size / 2 ? '左' : '右') + (y < size / 2 ? '上' : '下');
  const near = before.map((value, id) => {
    const dx = Math.abs(id % size - x), dy = Math.abs(Math.floor(id / size) - y);
    return {value, id, dx, dy, distance: dx + dy};
  }).filter(p => p.value === color).sort((a,b) => a.distance - b.distance)[0];
  if (near && near.distance === 2) {
    const neighbor = coordinate(near.id, size);
    if (near.dx && near.dy) {
      return lesson('斜着照应自己的棋', `${here} 和己方 ${neighbor} 斜对角相望。它们还没有连成一串，中间有两个可以接应的交叉点，看看对手会先碰哪边。`, '相互照应可以从留出另一条路开始。');
    }
    const gap = coordinate((point + near.id) / 2, size);
    return lesson('跳一步，留出接应', `从己方 ${neighbor} 隔着 ${gap} 跳到 ${here}，比紧挨着走多伸出一格。中间仍有空隙，下一手记得观察对手会不会切进来。`, '留一点间隔，能走得更远，也要担起照看间隔的责任。');
  }
  if (Math.min(xLine, yLine) === 1) {
    return lesson('看清边线这一点', `${here} 落在棋盘最外一线。这颗棋有 ${liberties.length} 口气，可以从这里检查边上还剩哪些空点要争。`, '边界既能借力，也限制了转身的余地。');
  }
  if (size === 24 && xLine <= 5 && yLine <= 5) {
    const distances = `${here} 在${corner}角，从${corner[0]}边数是第 ${xLine} 线，从${corner[1]}边数是第 ${yLine} 线。`;
    if (xLine === 4 && yLine === 4) {
      return lesson('从四四位向两边展开', distances + '这个位置叫「四四」。沿两条边都能向外走，角里还留着空间，以后要留意对手从更靠角的地方进入。', '能向外伸展的时候，也要记得回头看看身后的空隙。');
    }
    if (Math.min(xLine, yLine) === 3 && Math.max(xLine, yLine) === 4) {
      return lesson('小目，先照看角的一侧', distances + '一边三线、一边四线的位置叫「小目」。它偏向三线这一侧，下一手可以从另一侧补棋，让两颗子一同照看角部。', '承认一颗子的照看有远有近，才知道同伴该从哪里来。');
    }
    if (xLine === 3 && yLine === 3) {
      return lesson('三三，先在角部立足', distances + '这个位置叫「三三」。离两条盘边都近，照看角部较直接。若还想向中央发展，需要后续棋子接应。', '有了安身之处，才有余力把眼光放远。');
    }
    return lesson('借两条盘边经营角部', distances + '附近有两条盘边可借，观察对手从哪一侧靠近，再决定守角或沿边展开。', '先看清脚下的边界，再决定力量要朝哪里用。');
  }
  if (xLine <= 3 && yLine <= 3) {
    return lesson('借两条边经营角部', `${here} 在${corner}角，从最近的两条边向内数分别是第 ${xLine}、第 ${yLine} 线。角上有两条天然边界，接下来只需重点照看朝棋盘内侧的方向。`, '先找到可以依靠的边界，再决定把力量放到哪里。');
  }
  if (Math.min(xLine, yLine) <= (size === 24 ? 4 : 3)) {
    const side = xLine < yLine ? (x < size / 2 ? '左' : '右') : (y < size / 2 ? '上' : '下');
    return lesson('沿边留出发展的空间', `${here} 位于${side}边第 ${Math.min(xLine, yLine)} 线，身后有盘边，面前还有向中央伸展的空点。观察对手从哪侧靠近，再决定守边或向外走。`, '给自己留两个方向，眼前的一步就不必押上全部。');
  }
  if (size === 24) {
    if (xLine === 12 && yLine === 12) {
      return lesson('从四个中央点中落一子', `盘心在 M12、M13、N12、N13 围成的小方格里。${here} 是其中靠${corner}的交叉点，离四条盘边都远，往哪边接应要看周围怎样发展。`, '站在中央能看见各个方向，也需要辨清哪里最值得去。');
    }
    return lesson('在盘内留一个接应点', `${here} 从最近的盘边往里数是第 ${Math.min(xLine, yLine)} 线，上下左右目前都留着空点。看看周围的棋朝哪边走，再决定从这里向哪里接应。`, '一处留白的价值，也取决于接下来谁会需要它。');
  }
  if (size === 9 && !before.some(Boolean)) {
    if (x === 4 && y === 4) {
      return lesson('天元，四边等距', 'E5 是棋盘正中，叫作「天元」。从这里向上下左右各走四格都到盘边。这一子可以等白棋先表明方向，再决定向哪边发展。', '有时，第一步的价值就在于第二步仍有选择。');
    }
    if (x === 4 || y === 4) {
      const side = x === 4 ? (y < 4 ? '上' : '下') : (x < 4 ? '左' : '右');
      return lesson(`朝${side}边靠一格`, `${here} 紧挨天元 E5，比天元向${side}边近一格。想照看${side}边时已经先走了一步，想转向中央时，补在 E5 就能与它连成一串。`, '选定一个方向，也可以给自己留下一条转身的路。');
    }
    const horizontal = coordinate(y * size + 4, size);
    const vertical = coordinate(4 * size + x, size);
    return lesson(`照看${corner}角的四四位`, `从${corner}角的两条盘边往里数，${here} 都在第四线上，所以叫「四四」。它与天元 E5 斜邻，往角上可以展开，想靠近中央时，${horizontal} 和 ${vertical} 都是接应点。`, '兼顾两处的起点，往往在它们之间。');
  }
  return lesson('先在中央建立支点', `${here} 离最近的盘边也有 ${Math.min(xLine, yLine) - 1} 格，四个方向目前都留着空点。以后哪侧发生接触，这颗子就可能从中央接应。`, '有些棋的价值，要等周围的局势发生变化才显出来。');
}

function explain(state, move, pv = []) {
  const next = play(state, move);
  const result = explainLocal(state, move, next);
  if (!Array.isArray(pv) || String(pv[0]).toLowerCase() !== move.trim().toLowerCase()) return result;
  const steps = [];
  let current = next;
  for (const continuation of pv.slice(1, 3)) {
    if (current.finished) break;
    const side = current.turn === 'B' ? '黑棋' : '白棋';
    try {
      current = play(current, continuation);
    } catch {
      break;
    }
    steps.push(side + (isPass(continuation) ? '停一手' : '下 ' + coordinate(parsePoint(continuation, state.size), state.size)));
  }
  if (steps.length) result.reason += '一种可能的接法是' + steps.join('，再由') + '。';
  return result;
}

function diagnose(state, move, reply, better) {
  const next = play(state, move);
  const {size} = state;
  const actual = isPass(move) ? '停手' : coordinate(parsePoint(move, size), size);
  const opponent = next.turn === 'W' ? '白棋' : '黑棋';
  if (!next.finished && reply && !isPass(reply)) {
    const replyPoint = parsePoint(reply, size);
    const response = coordinate(replyPoint, size);
    const answered = play(next, reply);
    const before = next.board.flat(), after = answered.board.flat();
    const removed = answered.captures[next.turn] - next.captures[next.turn];
    if (removed) {
      const lost = before.findIndex((stone, i) => stone && !after[i]);
      return {
        reason: `你选择 ${actual} 后，${opponent}可以走 ${response}，一手提掉 ${removed} 颗棋子。看看 ${coordinate(lost, size)}，对方落下前，它所在的棋串只剩最后一口气。`,
        reflection: '先从对手的位置看一眼，常常能发现自己最舍不得失去的东西。'
      };
    }
    const enemy = next.turn === 'W' ? 1 : 2;
    const threatened = adjacentGroups(after, size, replyPoint, enemy).find(group => group.liberties.length === 1);
    if (threatened) {
      return {
        reason: `你选择 ${actual} 后，${opponent}可以从 ${response} 紧一口气。届时 ${anchor(threatened, size)} 所在的棋串只剩 ${coordinate(threatened.liberties[0], size)} 一个出口，需要马上权衡救棋的代价。`,
        reflection: '真正昂贵的一步，有时是让下一步只剩下一个选择。'
      };
    }
  }
  if (isPass(move)) {
    return {
      reason: next.finished ? '对方刚刚停过一手，你再停手就直接结束了这一局。回到停手前，看看棋盘上还有哪里值得先补。' : '这手停着把行动机会交给了对方。回到停手前，试着在推荐点落子，再数周围棋串多了或少了几口气。',
      reflection: '收手之前，值得再辨认一次哪些事已经完成。'
    };
  }
  const point = parsePoint(move, size);
  const after = next.board.flat();
  const own = region(after, size, point);
  const liberties = [...own.border].filter(id => !after[id]);
  if (liberties.length === 1) {
    return {
      reason: `落在 ${actual} 后，整串棋只剩 ${coordinate(liberties[0], size)} 一口气。下一回合就可能要转回来救它，使别处的机会溜走。`,
      reflection: '每走一步，也要给未来的自己留一条路。'
    };
  }
  const alternative = better && !isPass(better) ? coordinate(parsePoint(better, size), size) : null;
  const adjacentCount = neighbors(point, size).length;
  if (alternative && adjacentCount < 4 && own.members.size === 1 && state.board.flat().filter(Boolean).length < size) {
    const other = play(state, alternative).board.flat();
    const group = region(other, size, parsePoint(alternative, size));
    const otherLiberties = [...group.border].filter(id => !other[id]).length;
    if (otherLiberties > liberties.length) return {
      reason: `${actual} 在${adjacentCount === 2 ? '角尖' : '最外一线'}，身旁总共只有 ${adjacentCount} 个交叉点，此时有 ${liberties.length} 口气。若改走 ${alternative}，这颗棋所在的一串立即有 ${otherLiberties} 口气，往外发展的方向也更多。`,
      reflection: '角落能替你守住背后，也会挡住你的去路。开局时，给未来多留一个方向。'
    };
  }
  if (alternative && reply && !isPass(reply) && coordinate(parsePoint(reply, size), size) === alternative) {
    return {
      reason: `你选择 ${actual} 后，${opponent}可以抢先占据 ${alternative}。把顺序倒过来，自己先占这个点，再看双方的落脚处有什么变化。`,
      reflection: '同一个位置，轮到谁先走，就会开出不同的路。'
    };
  }
  const recommendation = alternative ? '先走 ' + alternative : '此时停手';
  return {
    reason: `${actual} 落下后，这串棋有 ${liberties.length} 口气。引擎推演双方后续应对后，更看好${recommendation}。回到上一手比较两者，看看你把主动下棋的机会用在了哪里。`,
    reflection: '一颗子眼前站得住，仍值得追问，此刻整盘棋最需要它在哪里。'
  };
}

function replyNote(state, move, pv = []) {
  const next = play(state, move);
  const lesson = explainLocal(state, move, next);
  if (isPass(move)) return { move, reason: lesson.reason };
  const id = parsePoint(move, state.size);
  const cells = next.board.flat();
  const enemy = 3 - cells[id];
  const inContact = adjacentGroups(cells, state.size, id, enemy);
  const friendly = adjacentGroups(state.board.flat(), state.size, id, cells[id]);
  const urgent = next.captures[state.turn] > state.captures[state.turn] ||
    [...inContact, ...friendly].some(group => group.liberties.length <= 2);
  if (urgent) return { move, ...explain(state, move, pv) };
  return { move, reason: inContact.length ? lesson.reason : lesson.title + '。' };
}

module.exports = {position, play, score, explain, diagnose, replyNote, coordinate, parsePoint, adjacentGroups, region, stoneGroups};
