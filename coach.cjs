'use strict';

const { position, play, score, stoneGroups } = require('./rules.cjs');
const { buildReview } = require('./review.cjs');
const { describeShift } = require('./influence.cjs');
const { legalLine, attention, lineFrames, readMove, continuation, candidateLesson, correction, lossFor } = require('./learning.cjs');

function inputError(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function canonicalMove(move) {
  if (typeof move !== 'string') throw inputError('请选择棋盘上的交叉点，或者停一手。');
  const point = move.trim().toUpperCase();
  return point === 'PASS' ? 'pass' : point;
}

function snapshot(p, moves, finalScore = null) {
  const groups = stoneGroups(p);
  return {
    size: p.size, moves, board: p.board, turn: p.turn, captures: p.captures, finished: p.finished,
    lastMove: moves.at(-1) ?? null, score: finalScore, groups, attention: attention(p, groups),
    mistake: null, coachNote: null,
  };
}

// Keep the evaluation the learner saw when they asked for hints or retried a move.
function createCoach(analyze, estimateDead) {
  const cache = new Map();
  async function remember(key, compute) {
    if (cache.has(key)) return cache.get(key);
    const pending = compute();
    if (cache.size >= 1200) cache.delete(cache.keys().next().value);
    cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      if (cache.get(key) === pending) cache.delete(key);
      throw error;
    }
  }

  function evaluate(moves, size, includeCandidates = moves.length % 2 === 0) {
    return remember(size + ':' + includeCandidates + ':' + moves.join(','), () => analyze(moves, size, { includeCandidates }));
  }

  function ownershipAt(moves, size) {
    const history = moves.join(',');
    return remember('ownership:' + size + ':' + history, async () => {
      // Reuse the root search for a hint or played move, including one in flight.
      const analysis = await (cache.get(size + ':true:' + history) || evaluate(moves, size, false));
      return analysis.ownership;
    });
  }

  async function influence(moves, size, plies) {
    if (plies !== 1 && plies !== 2) throw inputError('请选择最近一手或两手来比较势力。');
    const first = Math.max(0, moves.length - plies);
    const start = moves.slice(0, first);
    // An empty display has no stones to teach from. Once the first stone is
    // played, compare against KataGo's estimate of that exact pre-move turn,
    // including any opening pass and the model's existing preference.
    const blank = moves.every(move => move === 'pass') ? Array(size * size).fill(0) : null;
    let previous = position(start, size);
    let ownership = blank ?? await ownershipAt(start, size);
    let delta = [];
    const changes = [];
    for (let index = first; index < moves.length; index++) {
      const move = moves[index];
      const next = play(previous, move);
      const after = blank ?? await ownershipAt(moves.slice(0, index + 1), size);
      changes.push(describeShift(previous, next, move, index + 1, ownership, after));
      if (index === moves.length - 1) delta = after.map((value, id) => value - ownership[id]);
      previous = next;
      ownership = after;
    }
    return { size, ownership, changes, delta };
  }

  async function finalScore(p, moves) {
    if (!p.finished) return null;
    return remember('end:' + p.size + ':' + moves.join(','), async () => {
      const deadStones = await estimateDead(moves, p.size);
      return { ...score(p, 7.5, deadStones), deadStones };
    });
  }

  function candidates(p, analysis) {
    return analysis.candidates.filter(c => c.move !== 'pass').slice(0,3).map(c => candidateLesson(p,c));
  }

  async function whiteReply(p, moves, analysis, playerNote) {
    const move = analysis.bestMove;
    const next = play(p, move);
    const nextMoves = [...moves, move];
    const note = readMove(p, move, next);
    const pv = legalLine(p, analysis.pv?.[0] === move ? analysis.pv : [move]);
    return { ...snapshot(next, nextMoves, await finalScore(next, nextMoves)),
      coachNote: { ...note, adaptive:true, playerNote, plan:note.tactical ? continuation(p,pv) : '' } };
  }

  return async function handle(action, body, progress) {
    if (!body || !Array.isArray(body.moves)) throw inputError('缺少本局棋谱，请刷新棋盘后重试。');
    const { size = 24 } = body;
    if (size !== 24 && size !== 9) throw inputError('请选择二十四路棋盘，或继续已保存的九路棋局。');
    const moves = body.moves.map(canonicalMove);
    let p;
    try { p = position(moves, size); } catch (error) { throw inputError(error.message); }
    if (action === 'preview') {
      if (!Array.isArray(body.line) || !body.line.length || body.line.length > 6) throw inputError('请选择一条最多六手的候选变化。');
      const line = body.line.map(canonicalMove);
      const frames = lineFrames(p, moves, line, snapshot);
      if (frames.length < 2) throw inputError('这条变化的第一手在当前局面无法落子。');
      const last = frames.at(-1);
      if (last.finished) last.score = await finalScore(position(last.moves, size), last.moves);
      return { frames };
    }
    if (action === 'influence') return influence(moves, size, body.plies ?? 1);
    if (action === 'export') {
      if (!moves.length) throw inputError('请先落一手棋，再导出复盘。');
      const start = body.variationStart;
      if (start !== undefined && (!Number.isInteger(start) || start < 0 || start > moves.length)) throw inputError('推演起点无效。');
      return buildReview(moves, size, evaluate, await finalScore(p, moves), progress, start);
    }
    if (action === 'state') {
      const state = snapshot(p, moves, await finalScore(p, moves));
      if (moves.length) {
        const prior = position(moves.slice(0,-1), size);
        state.coachNote = readMove(prior, moves.at(-1), p);
        if (moves.length > 1) state.coachNote.playerNote = readMove(position(moves.slice(0,-2),size), moves.at(-2), prior);
      }
      return state;
    }
    if (p.finished) throw inputError('双方已连续停手。可以悔棋回到局中。');
    if (action === 'reply') {
      if (p.turn !== 'W') throw inputError('现在轮到黑棋。');
      return whiteReply(p, moves, await evaluate(moves, size), readMove(position(moves.slice(0,-1),size), moves.at(-1), p));
    }
    if (action === 'hints') {
      const analysis = await evaluate(moves, size, true);
      return { size, candidates: candidates(p, analysis), winrate: analysis.winrate, bestMove: analysis.bestMove };
    }
    const manual = body.manual === true;
    if (!manual && p.turn !== 'B') throw inputError('请先让白棋应手。');
    if (action !== 'turn') throw inputError('未知操作。');

    const move = canonicalMove(body.move);
    let played;
    try { played = play(p, move); } catch (error) { throw inputError(error.message); }
    const nextMoves = [...moves, move];
    // Reuse the displayed hint estimate. Free-play positions only need a
    // candidate search when the move actually triggers a warning.
    const before = await (cache.get(size + ':true:' + moves.join(',')) || evaluate(moves, size, !manual));
    const end = await finalScore(played, nextMoves);
    const after = end ? { winrate:end.winner === 'B' ? 1 : end.winner === 'W' ? 0 : 0.5 }
      : await evaluate(nextMoves, size, false);
    if (lossFor(p.turn, before.winrate, after.winrate)) {
      const choices = manual && !before.candidates?.length ? await evaluate(moves,size,true) : before;
      const mistake = correction(p,move,{ ...choices, winrate:before.winrate },after,nextMoves.length);
      return { ...snapshot(played, nextMoves, end), mistake, coachNote:readMove(p,move,played) };
    }
    const note = readMove(p,move,played);
    if (manual || played.finished) return { ...snapshot(played, nextMoves, end), coachNote:note };
    return whiteReply(played,nextMoves,after,note);
  };
}

module.exports = { createCoach };
