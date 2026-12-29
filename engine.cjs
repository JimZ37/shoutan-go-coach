'use strict';

const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { createInterface } = require('node:readline');

const engineDir = path.join(process.versions.electron && __dirname.endsWith('app.asar')
  ? process.resourcesPath : __dirname, 'engine');
const columns = 'ABCDEFGHJKLMNOPQRSTUVWXY';
const scoringChildren = new Set();
const workers = new Map();
let sequence = 0;

function executable(size) {
  if (size !== 9 && size !== 24) throw new Error('本地引擎支持 9 路和 24 路棋盘。');
  return path.join(engineDir, size === 9 ? 'katago.exe' : 'katago-bs50.exe');
}

function boardBuffer(size) {
  return `maxBoardXSizeForNNBuffer=${size},maxBoardYSizeForNNBuffer=${size}`;
}

function isPoint(move, size) {
  return typeof move === 'string' && /^[A-HJ-Y][1-9]\d?$/.test(move) &&
    columns.indexOf(move[0]) < size && Number(move.slice(1)) <= size;
}

function start(size) {
  const child = spawn(executable(size), [
    'analysis', '-config', 'analysis.cfg', '-model', 'model.bin.gz', '-quit-without-waiting',
    '-override-config', boardBuffer(size),
  ], { cwd: engineDir, windowsHide: true, stdio: 'pipe' });
  const pending = new Map();
  let lastLog = '';
  const worker = { child, pending, stop };
  workers.set(size, worker);

  function stop(error) {
    if (workers.get(size) === worker) workers.delete(size);
    for (const task of pending.values()) {
      clearTimeout(task.timer);
      task.reject(error);
    }
    pending.clear();
    if (!child.killed && child.exitCode === null) child.kill();
  }
  child.stderr.setEncoding('utf8').on('data', chunk => { lastLog = (lastLog + chunk).slice(-1200); });
  child.once('error', stop);
  child.stdin.on('error', stop);
  child.once('close', code => stop(new Error(`KataGo 已退出 (${code})。${lastLog.trim()}`)));
  createInterface({ input: child.stdout }).on('line', line => {
    let data;
    try { data = JSON.parse(line); }
    catch { stop(new Error('KataGo 返回了无法读取的分析结果。')); return; }
    const task = pending.get(data.id);
    if (!task || data.isDuringSearch) return;
    pending.delete(data.id);
    clearTimeout(task.timer);
    if (data.error || data.warning) task.reject(new Error(data.error || data.warning));
    else task.resolve(data);
  });
  return worker;
}

function search(moves, size, maxVisits, includePolicy = false, includeOwnership = false) {
  const worker = workers.get(size) || start(size);
  const id = String(++sequence);
  const request = { id, moves, rules: 'chinese-ogs', whiteHandicapBonus: '0', komi: 7.5, boardXSize: size, boardYSize: size, maxVisits, includePolicy, includeOwnership };
  if (size === 24 && !moves.length) request.overrideSettings = { rootSymmetryPruning: true };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => worker.stop(new Error('KataGo 分析超时，请重试。')), 60_000);
    worker.pending.set(id, { resolve, reject, timer });
    worker.child.stdin.write(JSON.stringify(request) + '\n');
  });
}

function openingClass(move, size) {
  const center = (size - 1) / 2;
  const x = Math.abs(columns.indexOf(move[0]) - center);
  const y = Math.abs(Number(move.slice(1)) - 1 - center);
  return Math.min(x, y) + ',' + Math.max(x, y);
}

async function analyze(moves, size = 24, { includeCandidates = true } = {}) {
  if (moves.some(move => move !== 'pass' && !isPoint(move, size))) throw new Error('棋谱中含有无效坐标。');
  const history = moves.map((move, i) => [i % 2 ? 'W' : 'B', move]);
  const root = await search(history, size, size === 9 ? 128 : 96, includeCandidates, true);
  const ranked = root.moveInfos;
  // KataGo follows reportAnalysisWinratesAs=BLACK for ownership too. Its
  // top-left-first row order already matches position().board.flat().
  if (!Array.isArray(root.ownership) || root.ownership.length !== size * size ||
      !root.ownership.every(v => Number.isFinite(v) && Math.abs(v) <= 1)) {
    throw new Error('KataGo 没有返回完整的势力图，请重试。');
  }
  const result = { winrate: root.rootInfo.winrate, scoreLead: root.rootInfo.scoreLead, bestMove: ranked[0]?.move, candidates: [], ownership: root.ownership };
  if (!result.bestMove) throw new Error('KataGo 没有给出合法应手。');
  result.pv = ranked[0].pv;
  if (!includeCandidates) return result;

  // The policy supplies legal alternatives if the search explored too few distinct moves.
  const extra = root.policy.slice(0, size * size).map((prior, index) => ({
    prior, move: columns[index % size] + (size - Math.floor(index / size)),
  })).filter(p => p.prior >= 0).sort((a, b) => b.prior - a.prior);
  const points = [];
  const seen = new Set();
  for (const candidate of [...ranked, ...extra]) {
    if (candidate.move === 'pass' || candidate.isSymmetryOf) continue;
    const key = history.length ? candidate.move : openingClass(candidate.move, size);
    if (seen.has(key)) continue;
    seen.add(key);
    points.push(candidate);
    if (points.length === 3) break;
  }
  const player = history.length % 2 ? 'W' : 'B';
  for (const candidate of points) {
    if (candidate.visits >= 16) {
      const { move, winrate, visits, pv } = candidate;
      result.candidates.push({ move, winrate, visits, pv });
    } else {
      const { move } = candidate;
      const next = await search([...history, [player, move]], size, size === 9 ? 64 : 32);
      const { winrate, visits } = next.rootInfo;
      result.candidates.push({ move, winrate, visits, pv: [move, ...(next.moveInfos[0]?.pv ?? [])] });
    }
  }
  return result;
}

async function estimateDead(moves, size = 24) {
  const file = executable(size);
  const commands = [`boardsize ${size}`, 'komi 7.5'];
  for (const [index, move] of moves.entries()) {
    if (move !== 'pass' && !isPoint(move, size)) {
      throw new Error('终局棋谱中含有无效坐标。');
    }
    commands.push(`play ${index % 2 ? 'W' : 'B'} ${move}`);
  }
  commands.push('1 final_status_list dead', 'quit');
  return new Promise((resolve, reject) => {
    const child = execFile(file, [
      'gtp', '-config', 'analysis.cfg', '-model', 'model.bin.gz', '-override-config',
      boardBuffer(size) + ',rules=chinese-ogs,assumeMultipleStartingBlackMovesAreHandicap=false,numSearchThreads=4,logAllGTPCommunication=false,logSearchInfo=false,logToStderr=false',
    ], { cwd: engineDir, windowsHide: true, timeout: 30_000 }, (error, stdout) => {
      scoringChildren.delete(child);
      if (error) { reject(error); return; }
      const replies = stdout.replaceAll('\r', '').trimEnd().split('\n\n');
      const status = (replies.at(-2) || '').trim().split(/\s+/);
      if (replies.length !== commands.length || replies.some(r => !r.startsWith('=')) ||
          status[0] !== '=1' || status.slice(1).some(move => !isPoint(move, size))) {
        reject(new Error('KataGo 未能读取终局棋谱或返回有效的死子坐标。'));
        return;
      }
      resolve(status.slice(1));
    });
    scoringChildren.add(child);
    child.stdin.on('error', error => { child.kill(); reject(error); });
    child.stdin.end(commands.join('\n') + '\n');
  });
}

function dispose() {
  for (const worker of workers.values()) worker.stop(new Error('围棋引擎已关闭。'));
  for (const child of scoringChildren) child.kill();
}

module.exports = { analyze, estimateDead, dispose };
