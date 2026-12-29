'use strict';

const { position, play, parsePoint, stoneGroups } = require('./rules.cjs');
const { describeShift } = require('./influence.cjs');
const { candidateLesson, correction, lossFor, readMove } = require('./learning.cjs');

const rate = n => (n * 100).toFixed(1) + '%';
const label = move => move === 'pass' ? '停一手' : move;

async function buildReview(moves, size, evaluate, finalScore, progress = () => {}, variationStart) {
  const history = [];
  const rows = [], lessons = [], shifts = [], comparisons = [];
  let p = position([], size);
  progress(0);
  let before = await evaluate([], size);
  for (const [index, move] of moves.entries()) {
    const next = play(p, move);
    history.push(move);
    const after = next.finished ? {
      winrate: finalScore.winner === 'B' ? 1 : finalScore.winner === 'W' ? 0 : 0.5
    } : await evaluate(history.slice(), size, next.turn === 'B' || (variationStart !== undefined && history.length >= variationStart));
    if (before.ownership && after.ownership) {
      const shift = describeShift(p, next, move, index + 1, before.ownership, after.ownership);
      if (shift.significant) shifts.push(shift);
    }
    const learner = p.turn === 'B' || (variationStart !== undefined && index >= variationStart);
    const loss = lossFor(p.turn, before.winrate, after.winrate);
    const note = readMove(p,move,next);
    const heading = '### 第 ' + (index + 1) + ' 手 · ' + (p.turn === 'B' ? '黑 ' : '白 ') + label(move);
    if (learner && loss) {
      const mistake = correction(p,move,before,after,index+1);
      lessons.push(heading, '本方下降 ' + (loss * 100).toFixed(1) + ' 个百分点。黑棋估计胜率从 ' +
        rate(before.winrate) + ' 到 ' + rate(after.winrate) + '。' + mistake.reason, mistake.consequence);
      const best = mistake.candidates[0];
      if (best) lessons.push('可比较 ' + label(best.move) + '。' + best.summary + best.plan);
      else lessons.push(mistake.fix);
      lessons.push(mistake.reflection,'');
    } else if (learner && note.dual) {
      lessons.push(heading, '巧在一手两用。' + note.reason, '');
    }
    if (before.candidates?.length && (loss || index === moves.length - 1)) {
      comparisons.push('### 第 ' + (index + 1) + ' 手前 · ' + (p.turn === 'B' ? '黑' : '白') + '棋选择', '');
      for (const c of before.candidates.slice(0,3)) {
        const lesson = candidateLesson(p,c);
        comparisons.push('- ' + label(c.move) + '，黑棋估计胜率 ' + rate(c.winrate) + '。' + lesson.summary + lesson.plan +
          ' 参考变化 ' + lesson.pv.map((move, offset) => ((index + offset) % 2 ? '白 ' : '黑 ') + label(move)).join(' → '));
      }
      comparisons.push('');
    }
    rows.push('| ' + [index + 1, p.turn === 'B' ? '黑' : '白', label(move), next.captures[p.turn] - p.captures[p.turn],
      rate(before.winrate), rate(after.winrate), label(before.bestMove)].join(' | ') + ' |');
    p = next;
    before = after;
    progress(index + 1);
  }
  const status = finalScore ? '已终局。黑 ' + finalScore.black + ' 点，白 ' + finalScore.white + ' 点。判定死子：' + (finalScore.deadStones.join('、') || '无') : '进行中，轮到' + (p.turn === 'B' ? '黑' : '白') + '棋。';
  const players = variationStart === undefined ? '学习者执黑，KataGo 执白。' : '自弈推演。与指导棋局共用前 ' + variationStart + ' 手，此后黑白均由学习者落子。';
  const highlights = shifts.sort((a, b) => b.weight - a.weight).slice(0, 4).sort((a, b) => a.ply - b.ply);
  const influenceNotes = highlights.map(s => '- 第 ' + s.ply + ' 手 · ' + (s.color === 'B' ? '黑' : '白') +
    ' ' + label(s.move) + '（观察 ' + s.focus + '）　' + s.title + '。' + s.text);
  const columns = 'ABCDEFGHJKLMNOPQRSTUVWXY';
  const board = ['   ' + columns.slice(0, size).split('').join(' '), ...p.board.map((row, index) =>
    String(size - index).padStart(2) + ' ' + row.map(stone => ['·','●','○'][stone]).join(' '))];
  const sgfMoves = moves.map((move, index) => {
    const id = move === 'pass' ? null : parsePoint(move, size);
    const point = id === null ? '' : String.fromCharCode(97 + id % size, 97 + Math.floor(id / size));
    return ';' + (index % 2 ? 'W' : 'B') + '[' + point + ']';
  }).join('');
  const groups = stoneGroups(p).map(group => '- ' + group.stones.join('、') + '，共 ' + group.liberties.length + ' 口气，气点 ' + group.liberties.join('、'));
  return ['# 手谈 · ' + (variationStart === undefined ? '全局复盘' : '自弈推演复盘'), '', size + ' 路，中国数子规则，白贴 7.5 点。' + players + status,
    '坐标从左到右跳过 I，从下往上数。共 ' + moves.length + ' 手，黑提 ' + p.captures.B + ' 子，白提 ' + p.captures.W + ' 子。',
    '胜率均从黑棋视角估算，终局行使用实战计分结果。' + (size === 24 ? '24 路超出轻量模型的训练尺寸，细微差异只作参考。' : ''), '',
    '## ' + (variationStart === undefined ? '黑棋' : '双方') + '值得复看的选择', '', ...(lessons.length ? lessons : ['按本次估值，学习者没有单手胜率下降超过 5 个百分点的情况。']), '',
    '## 势力的变化', '', '以下比较每一手前后附近空点的预计归属，帮助观察势力朝哪里发展。', '',
    ...(influenceNotes.length ? influenceNotes : ['本局暂未选出明显的局部势力转折。']), '',
    '## 关键手的候选与参考变化', '', ...comparisons, '',
    '## 当前盘面与气数', '', '● 黑棋，○ 白棋，· 空点。盘面保留实战棋子，包括终局判死子。', '', '```text', ...board, '```', '', ...groups, '',
    '## 完整实战棋谱', '', '| 手数 | 执子 | 实战落点 | 本手提子 | 手前黑胜率 | 手后黑胜率 | 引擎手前首选 |',
    '| --- | --- | --- | --- | --- | --- | --- |', ...rows, '',
    '## 可还原棋谱', '', '```sgf', '(;GM[1]FF[4]CA[UTF-8]SZ[' + size + ']KM[7.5]RU[Chinese]' + sgfMoves + ')', '```', '',
    '```json', JSON.stringify({ size, moves, variationStart }, null, 2), '```', '',
    '## 给复盘教练的问题', '', '我从零开始学围棋。请结合盘面核验以上有限搜索估计，从全局找出我的布局方向、攻防转换和最值得重下的两三手。用实战手数和坐标说明得失，比较双方的气、联络与外势。每处给出可在棋盘复现的短变化，再用一句贴合棋理的体会解释取舍。最后给我一个下局能实际练习的目标。', ''].join('\n');
}

module.exports = { buildReview };
