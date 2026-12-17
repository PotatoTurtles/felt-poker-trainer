import { useEffect, useMemo, useState } from 'react';
import './leaderboard.css';
import './progress.css';

const SUITS = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
const RANKS = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'];
const POSITIONS = ['Under the gun', 'Hijack', 'Cutoff', 'Button', 'Small blind', 'Big blind'];
const OPEN_POSITIONS = POSITIONS.slice(0, 5);
const suitNames = Object.keys(SUITS);
const choices = {
  easy: ['Fold', 'Raise'],
  medium: ['Check', 'Bet 33%', 'Bet 66%', 'Bet 125%'],
  hard: ['Fold', 'Call', 'Raise', 'All-in'],
};
const modeInfo = {
  easy: { n: '01', name: 'Easy', hint: 'Pre-flop fundamentals', desc: 'Position & starting hands' },
  medium: { n: '02', name: 'Medium', hint: 'Read the flop', desc: 'Continuation bets & board texture' },
  hard: { n: '03', name: 'Hard', hint: 'Read the price', desc: 'Calculate pot odds and choose an action' },
};
const dailyModes = ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard'];
const dailyGroups = [
  { mode: 'easy', start: 0 },
  { mode: 'medium', start: 3 },
  { mode: 'hard', start: 6 },
];

function utcDateKey() { return new Date().toISOString().slice(0, 10); }
function pageFromPath(path) {
  if (path === '/practice') return 'practice';
  if (path === '/daily-flop') return 'daily';
  if (path === '/profile') return 'profile';
  if (path === '/leaderboard') return 'leaderboard';
  if (path === '/progress') return 'progress';
  return 'home';
}
function pathFromPage(page) { return page === 'practice' ? '/practice' : page === 'daily' ? '/daily-flop' : page === 'profile' ? '/profile' : page === 'leaderboard' ? '/leaderboard' : page === 'progress' ? '/progress' : '/'; }
function dailyProgressKey(date) { return `felt-daily-flop-v2:${date}`; }

function readGuestPlayDays() {
  try {
    const dates = JSON.parse(localStorage.getItem('felt-guest-play-days')) || [];
    return [...new Set(dates.filter((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00.000Z`)) && new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) === date && date <= utcDateKey()))].sort();
  } catch { return []; }
}

function playDayStreak(dates) {
  const activeDays = new Set(dates);
  const cursor = new Date();
  cursor.setUTCHours(0, 0, 0, 0);
  if (!activeDays.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (activeDays.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

function seededRandom(seedText) {
  let seed = 2166136261;
  for (let index = 0; index < seedText.length; index += 1) {
    seed ^= seedText.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function dailyScenario(date, mode, questionIndex = 0) { return makeScenario(mode, seededRandom(`felt-daily-flop:${date}:${mode}:${questionIndex}`)); }

function readDailyProgress(date) {
  try {
    const value = JSON.parse(localStorage.getItem(dailyProgressKey(date)));
    if (value && Number.isInteger(value.stage) && value.stage >= 0 && value.stage <= dailyModes.length && Array.isArray(value.results)) return value;
  } catch { /* Start a fresh daily set when local progress is missing or invalid. */ }
  return { stage: 0, results: [] };
}

function readGuestStats() {
  try {
    const stats = JSON.parse(localStorage.getItem('felt-guest-stats'));
    const modeStats = Object.fromEntries(['easy', 'medium', 'hard'].map((mode) => [mode, {
      hands: Number.isInteger(stats?.modeStats?.[mode]?.hands) ? stats.modeStats[mode].hands : 0,
      correct: Number.isInteger(stats?.modeStats?.[mode]?.correct) ? stats.modeStats[mode].correct : 0,
    }]));
    return stats ? { ...stats, modeStats, streak: playDayStreak(readGuestPlayDays()) } : { hands: 0, correct: 0, accuracy: 0, streak: playDayStreak(readGuestPlayDays()), modeStats };
  }
  catch { return { hands: 0, correct: 0, accuracy: 0, streak: 0 }; }
}

function drawCards(count, random = Math.random) {
  const deck = RANKS.flatMap((rank) => suitNames.map((suit) => ({ rank, suit })));
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [deck[index], deck[swap]] = [deck[swap], deck[index]];
  }
  return deck.slice(0, count);
}

function rankNumber(rank) { return 14 - RANKS.indexOf(rank); }

function encodeHandScore(category, tieBreakers) {
  const values = [...tieBreakers, 0, 0, 0, 0, 0].slice(0, 5);
  return [category, ...values].reduce((score, value) => score * 15 + value, 0);
}

function scoreFive(cards) {
  const values = cards.map((card) => rankNumber(card.rank)).sort((a, b) => b - a);
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  const groups = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || b.value - a.value);
  const unique = [...new Set(values)];
  if (unique.includes(14)) unique.push(1);
  let straightHigh = 0;
  for (let index = 0; index <= unique.length - 5; index += 1) {
    if (unique[index] - unique[index + 4] === 4) { straightHigh = unique[index]; break; }
  }
  const flush = cards.every((card) => card.suit === cards[0].suit);
  if (flush && straightHigh) return encodeHandScore(8, [straightHigh]);
  if (groups[0].count === 4) return encodeHandScore(7, [groups[0].value, groups.find((group) => group.count === 1).value]);
  if (groups[0].count === 3 && groups.some((group, index) => index > 0 && group.count >= 2)) {
    return encodeHandScore(6, [groups[0].value, groups.find((group, index) => index > 0 && group.count >= 2).value]);
  }
  if (flush) return encodeHandScore(5, values);
  if (straightHigh) return encodeHandScore(4, [straightHigh]);
  if (groups[0].count === 3) return encodeHandScore(3, [groups[0].value, ...groups.slice(1).map((group) => group.value)]);
  const pairs = groups.filter((group) => group.count === 2).map((group) => group.value).sort((a, b) => b - a);
  if (pairs.length >= 2) return encodeHandScore(2, [pairs[0], pairs[1], groups.find((group) => group.count === 1).value]);
  if (pairs.length === 1) return encodeHandScore(1, [pairs[0], ...groups.filter((group) => group.count === 1).map((group) => group.value)]);
  return encodeHandScore(0, values);
}

function scoreSeven(cards) {
  let best = 0;
  for (let a = 0; a < 3; a += 1) for (let b = a + 1; b < 4; b += 1) for (let c = b + 1; c < 5; c += 1) for (let d = c + 1; d < 6; d += 1) for (let e = d + 1; e < 7; e += 1) {
    best = Math.max(best, scoreFive([cards[a], cards[b], cards[c], cards[d], cards[e]]));
  }
  return best;
}

function flopTexture(board) {
  const values = board.map((card) => rankNumber(card.rank)).sort((a, b) => a - b);
  const paired = new Set(values).size < 3;
  const suitCounts = new Map();
  board.forEach((card) => suitCounts.set(card.suit, (suitCounts.get(card.suit) || 0) + 1));
  const maxSuitCount = Math.max(...suitCounts.values());
  const connected = values.some((value, index) => index < values.length - 1 && values[index + 1] - value <= 2);
  if (paired) return 'paired';
  if (maxSuitCount === 3) return 'monotone';
  if (connected || maxSuitCount === 2) return 'dynamic';
  if (Math.max(...values) >= 13) return 'high-dry';
  return 'low-dry';
}

function flopHandFeatures(cards, board) {
  const score = scoreFive([...cards, ...board]);
  const category = Math.floor(score / (15 ** 5));
  const boardValues = board.map((card) => rankNumber(card.rank));
  const holeValues = cards.map((card) => rankNumber(card.rank));
  const topBoardValue = Math.max(...boardValues);
  const holePair = holeValues[0] === holeValues[1];
  const overpair = holePair && holeValues[0] > topBoardValue;
  const topPair = category === 1 && holeValues.includes(topBoardValue);
  const suitCounts = new Map();
  [...cards, ...board].forEach((card) => suitCounts.set(card.suit, (suitCounts.get(card.suit) || 0) + 1));
  const flushDraw = Math.max(...suitCounts.values()) >= 4;
  const straightValues = new Set([...boardValues, ...holeValues]);
  if (straightValues.has(14)) straightValues.add(1);
  const straightDraw = Array.from({ length: 10 }, (_, index) => index + 1).some((low) => {
    let present = 0;
    for (let value = low; value < low + 5; value += 1) present += Number(straightValues.has(value));
    return present >= 4;
  });
  return { category, strongValue: category >= 2 || topPair || overpair, draw: flushDraw || straightDraw };
}

function continuationBetMix(cards, board) {
  const texture = flopTexture(board);
  const { strongValue, draw } = flopHandFeatures(cards, board);
  if (strongValue) {
    return texture === 'dynamic' || texture === 'monotone'
      ? { Check: 15, 'Bet 33%': 10, 'Bet 66%': 45, 'Bet 125%': 30 }
      : { Check: 10, 'Bet 33%': 25, 'Bet 66%': 50, 'Bet 125%': 15 };
  }
  if (draw) {
    return texture === 'dynamic' || texture === 'monotone'
      ? { Check: 25, 'Bet 33%': 30, 'Bet 66%': 35, 'Bet 125%': 10 }
      : { Check: 20, 'Bet 33%': 55, 'Bet 66%': 20, 'Bet 125%': 5 };
  }
  if (texture === 'high-dry' || texture === 'paired') return { Check: 25, 'Bet 33%': 65, 'Bet 66%': 10, 'Bet 125%': 0 };
  if (texture === 'low-dry') return { Check: 55, 'Bet 33%': 35, 'Bet 66%': 10, 'Bet 125%': 0 };
  if (texture === 'monotone') return { Check: 50, 'Bet 33%': 35, 'Bet 66%': 15, 'Bet 125%': 0 };
  return { Check: 60, 'Bet 33%': 20, 'Bet 66%': 18, 'Bet 125%': 2 };
}

function makeContinuationBetScenario(random) {
  const dealt = drawCards(5, random);
  const cards = dealt.slice(0, 2);
  const board = dealt.slice(2);
  const matchups = [
    { raiser: 'Button', caller: 'Big blind' },
    { raiser: 'Cutoff', caller: 'Big blind' },
    { raiser: 'Hijack', caller: 'Big blind' },
    { raiser: 'Small blind', caller: 'Big blind' },
    { raiser: 'Button', caller: 'Small blind' },
    { raiser: 'Cutoff', caller: 'Button' },
  ];
  // Never generate a heads-up spot where the displayed opponent shares the
  // hero's position label. Keep this guard here as the matchup list evolves.
  const distinctPositionMatchups = matchups.filter(({ raiser, caller }) => raiser !== caller);
  const matchup = distinctPositionMatchups[Math.floor(random() * distinctPositionMatchups.length)];
  const heroRole = random() < 0.5 ? 'raiser' : 'caller';
  const heroPosition = heroRole === 'raiser' ? matchup.raiser : matchup.caller;
  const opponentPosition = heroRole === 'raiser' ? matchup.caller : matchup.raiser;
  const openingSize = matchup.raiser === 'Small blind' ? 3.5 : 2.5;
  const preflopAction = `${matchup.raiser} raises to ${openingSize} bb; ${matchup.caller} calls`;
  if (heroRole === 'caller') {
    const cbetPercent = random() < 0.68 ? 33 : 66;
    const preCbetPot = openingSize === 3.5 ? 700 : 550;
    const betSize = Math.round(preCbetPot * cbetPercent / 100);
    const potAmount = preCbetPot + betSize;
    const callAmount = betSize;
    const requiredEquity = callAmount / (potAmount + callAmount);
    const estimate = estimateEquity(cards, board, random, 260);
    const responseRange = topRange(estimate.outcomes, 0.3);
    const equity = rangeEquity(responseRange, 1);
    const { strongValue, draw } = flopHandFeatures(cards, board);
    let strategyMix;
    if (strongValue && equity > requiredEquity + 0.08) strategyMix = { Fold: 0, Call: 35, 'Raise 3x': 50, 'Raise 5x': 15 };
    else if (draw && equity >= requiredEquity) strategyMix = { Fold: 5, Call: 45, 'Raise 3x': 40, 'Raise 5x': 10 };
    else if (equity >= requiredEquity + 0.1) strategyMix = { Fold: 0, Call: 80, 'Raise 3x': 18, 'Raise 5x': 2 };
    else if (equity >= requiredEquity) strategyMix = { Fold: 15, Call: 70, 'Raise 3x': 13, 'Raise 5x': 2 };
    else if (draw && equity >= requiredEquity - 0.08) strategyMix = { Fold: 30, Call: 45, 'Raise 3x': 20, 'Raise 5x': 5 };
    else strategyMix = { Fold: 75, Call: 20, 'Raise 3x': 5, 'Raise 5x': 0 };
    const recommended = ['Fold', 'Call', 'Raise 3x', 'Raise 5x'].reduce((best, action) => strategyMix[action] > strategyMix[best] ? action : best, 'Fold');
    return {
      cards, board, position: heroPosition, opponentPosition, heroRole, preflopAction,
      potAmount, callAmount, potOdds: Math.round(requiredEquity * 100), requiredEquity,
      equity, strategyMix, acceptedActions: ['Fold', 'Call', 'Raise 3x', 'Raise 5x'].filter((action) => strategyMix[action] >= 20),
      recommended, cbetPercent, raiseSizes: { 'Raise 3x': betSize * 3, 'Raise 5x': betSize * 5 },
    };
  }
  const strategyMix = continuationBetMix(cards, board);
  const recommended = choices.hard.reduce((best, action) => strategyMix[action] > strategyMix[best] ? action : best, choices.hard[0]);
  const acceptedActions = choices.hard.filter((action) => strategyMix[action] >= 20);
  return {
    cards,
    board,
    position: heroPosition,
    opponentPosition,
    heroRole,
    preflopAction,
    potAmount: openingSize === 3.5 ? 700 : 550,
    callAmount: 0,
    potOdds: 0,
    requiredEquity: 0,
    strategyMix,
    acceptedActions,
    recommended,
    raiseIncrement: 0,
    minimumRaiseIncrement: 0,
  };
}

function availableActions(mode, scenario) {
  if (mode === 'medium' && scenario.heroRole === 'caller') return ['Fold', 'Call', 'Raise 3x', 'Raise 5x'];
  return choices[mode];
}

function preflopStrength(cards) {
  const values = cards.map((card) => rankNumber(card.rank)).sort((a, b) => b - a);
  const gap = values[0] - values[1];
  return (values[0] === values[1] ? 1000 : 0) + values[0] * 20 + values[1] * 5 + (cards[0].suit === cards[1].suit ? 25 : 0) + (gap <= 2 ? 12 - gap * 3 : 0);
}

// Calibrated 6-max, 100bb opening baselines. The supplied GTO Wizard charts
// show HJ at 21.7% and BTN at 40.6%; other positions use standard 100bb
// opening frequencies until their exact charts are available.
const OPEN_FREQUENCY = { 'Under the gun': 0.176, Hijack: 0.217, Cutoff: 0.29, Button: 0.406, 'Small blind': 0.40 };
const ALL_CARDS = RANKS.flatMap((rank) => suitNames.map((suit) => ({ rank, suit })));
const comboKey = (cards) => cards.map((card) => `${card.rank}:${card.suit}`).sort().join('|');
const PREFLOP_COMBO_RANK = new Map();
{
  const combos = [];
  for (let first = 0; first < ALL_CARDS.length; first += 1) for (let second = first + 1; second < ALL_CARDS.length; second += 1) {
    const cards = [ALL_CARDS[first], ALL_CARDS[second]];
    combos.push({ key: comboKey(cards), strength: preflopStrength(cards) });
  }
  combos.sort((a, b) => b.strength - a.strength || a.key.localeCompare(b.key));
  combos.forEach((combo, index) => PREFLOP_COMBO_RANK.set(combo.key, index));
}

function preflopOpenDecision(cards, position) {
  const frequency = OPEN_FREQUENCY[position] ?? OPEN_FREQUENCY['Under the gun'];
  return PREFLOP_COMBO_RANK.get(comboKey(cards)) < Math.round(1326 * frequency) ? 'Raise' : 'Fold';
}

function currentHandStrength(holeCards, board) {
  if (!board.length) return preflopStrength(holeCards);
  const cards = [...holeCards, ...board];
  const handScore = scoreFive(cards);
  const category = Math.floor(handScore / (15 ** 5));
  const tieBreakers = handScore % (15 ** 5);
  const suitCounts = new Map();
  const values = cards.map((card) => rankNumber(card.rank));
  for (const card of cards) suitCounts.set(card.suit, (suitCounts.get(card.suit) || 0) + 1);
  const flushDraw = Math.max(...suitCounts.values()) >= 4 ? 1 : 0;
  const straightValues = new Set(values);
  if (straightValues.has(14)) straightValues.add(1);
  let straightDraw = 0;
  for (let low = 1; low <= 10; low += 1) {
    let present = 0;
    for (let value = low; value < low + 5; value += 1) present += Number(straightValues.has(value));
    if (present >= 4) straightDraw = 1;
  }
  return category * 1_000_000_000 + tieBreakers * 100 + flushDraw * 50 + straightDraw * 15;
}

function topRange(outcomes, share) {
  const sorted = [...outcomes].sort((a, b) => b.opponentStrength - a.opponentStrength);
  return sorted.slice(0, Math.max(1, Math.ceil(sorted.length * Math.min(1, Math.max(0, share)))));
}

function rangeEquity(outcomes, share) {
  const range = topRange(outcomes, share);
  return range.reduce((total, outcome) => total + outcome.result, 0) / range.length;
}

function estimateEquity(holeCards, knownBoard, random, trials = 800) {
  const known = new Set([...holeCards, ...knownBoard].map((card) => `${card.rank}:${card.suit}`));
  const deck = RANKS.flatMap((rank) => suitNames.map((suit) => ({ rank, suit }))).filter((card) => !known.has(`${card.rank}:${card.suit}`));
  const boardNeeded = 5 - knownBoard.length;
  let share = 0;
  const outcomes = [];
  for (let trial = 0; trial < trials; trial += 1) {
    const draw = deck.slice();
    for (let index = 0; index < 2 + boardNeeded; index += 1) {
      const swapIndex = index + Math.floor(random() * (draw.length - index));
      [draw[index], draw[swapIndex]] = [draw[swapIndex], draw[index]];
    }
    const opponentCards = draw.slice(0, 2);
    const board = [...knownBoard, ...draw.slice(2, 2 + boardNeeded)];
    const playerScore = scoreSeven([...holeCards, ...board]);
    const opponentScore = scoreSeven([...opponentCards, ...board]);
    const result = playerScore > opponentScore ? 1 : playerScore === opponentScore ? 0.5 : 0;
    share += result;
    outcomes.push({ result, opponentStrength: currentHandStrength(opponentCards, knownBoard) });
  }
  return { outcomes, equity: share / trials };
}

function evaluateActions(scenario, betPercent = 50, allowedActions = ['Fold', 'Call', 'Raise', 'All-in']) {
  const pot = scenario.potAmount;
  const call = scenario.callAmount;
  const equity = scenario.equity;
  const potAfterCall = pot + call;
  const callWinAmount = potAfterCall - call;
  const callEv = equity * callWinAmount - (1 - equity) * call;
  const minimumRaiseIncrement = call;
  const raiseIncrement = Math.max(minimumRaiseIncrement, Math.round(pot * betPercent / 100));
  const opponentFoldFrequency = (amount) => amount / (pot + call + amount);
  const raiseFoldEquity = opponentFoldFrequency(raiseIncrement);
  const heroRaiseInvestment = call + raiseIncrement;
  const raiseBreakEvenFoldEquity = heroRaiseInvestment / (pot + heroRaiseInvestment);
  const raiseCallEquity = rangeEquity(scenario.bettingRangeOutcomes, 1 - raiseFoldEquity);
  const potAfterRaiseIsCalled = pot + heroRaiseInvestment + raiseIncrement;
  const raiseWinAmount = potAfterRaiseIsCalled - heroRaiseInvestment;
  const raiseCalledEv = raiseCallEquity * raiseWinAmount - (1 - raiseCallEquity) * heroRaiseInvestment;
  const raiseEv = raiseFoldEquity * pot + (1 - raiseFoldEquity) * raiseCalledEv;
  const allInIncrement = Math.max(0, scenario.effectiveStack - call);
  const allInFoldEquity = opponentFoldFrequency(allInIncrement);
  const heroAllInInvestment = call + allInIncrement;
  const allInBreakEvenFoldEquity = heroAllInInvestment / (pot + heroAllInInvestment);
  const allInCallEquity = rangeEquity(scenario.bettingRangeOutcomes, 1 - allInFoldEquity);
  const potAfterAllInIsCalled = pot + heroAllInInvestment + allInIncrement;
  const allInWinAmount = potAfterAllInIsCalled - heroAllInInvestment;
  const allInCalledEv = allInCallEquity * allInWinAmount - (1 - allInCallEquity) * heroAllInInvestment;
  const allInEv = allInFoldEquity * pot + (1 - allInFoldEquity) * allInCalledEv;
  const values = { Fold: 0, Call: callEv, Raise: raiseEv, 'All-in': allInEv };
  const recommended = allowedActions.reduce((best, action) => values[action] > values[best] ? action : best, allowedActions[0]);
  return { recommended, callEv, foldEv: 0, raiseEv, allInEv, raiseIncrement, minimumRaiseIncrement, foldEquity: raiseFoldEquity, raiseCallEquity, raiseBreakEvenFoldEquity, allInBreakEvenFoldEquity };
}

function makeScenario(mode = 'easy', random = Math.random) {
  if (mode === 'medium') return makeContinuationBetScenario(random);
  const dealt = drawCards(5, random);
  const cards = dealt.slice(0, 2);
  const positionPool = mode === 'easy' ? OPEN_POSITIONS : POSITIONS;
  const position = positionPool[Math.floor(random() * positionPool.length)];
  const potAmount = mode === 'hard' ? 320 : 120;
  const callAmounts = [0.2, 0.32, 0.45, 0.6, 0.85, 1.2, 1.65].map((multiplier) => Math.round(potAmount * multiplier));
  const callAmount = callAmounts[Math.floor(random() * callAmounts.length)];
  const requiredEquity = callAmount / (potAmount + callAmount);
  const potOdds = Math.round(requiredEquity * 100);
  const board = dealt.slice(2);
  const equityEstimate = estimateEquity(cards, mode === 'easy' ? [] : board, random);
  const bettingRangeOutcomes = topRange(equityEstimate.outcomes, 0.4);
  const equity = rangeEquity(bettingRangeOutcomes, 1);
  const scenario = { cards, position, potOdds, requiredEquity, oddsOptions: [], equity, equityOutcomes: equityEstimate.outcomes, bettingRangeOutcomes, board, potAmount, callAmount, effectiveStack: 1240 };
  const actionValues = mode === 'easy'
    ? { recommended: preflopOpenDecision(cards, position), callEv: 0, foldEv: 0, raiseEv: 0, allInEv: 0, raiseIncrement: 0, minimumRaiseIncrement: 0, foldEquity: 0, raiseCallEquity: 0, raiseBreakEvenFoldEquity: 0 }
    : evaluateActions(scenario, 50, choices[mode]);
  const oddsOptions = [potOdds, Math.max(5, potOdds - 10), Math.min(80, potOdds + 8), Math.min(80, potOdds + 16)];
  for (let index = oddsOptions.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [oddsOptions[index], oddsOptions[swap]] = [oddsOptions[swap], oddsOptions[index]];
  }
  return { ...scenario, ...actionValues, oddsOptions };
}

function PlayingCard({ card, small = false }) {
  const red = card.suit === 'hearts' || card.suit === 'diamonds';
  return <div className={`playing-card ${red ? 'red' : 'black'} ${small ? 'small' : ''}`} aria-label={`${card.rank} of ${card.suit}`}>
    <span className="card-rank">{card.rank}</span><span className="card-suit">{SUITS[card.suit]}</span>
    <span className="card-center">{SUITS[card.suit]}</span>
    <span className="card-corner"><b>{card.rank}</b>{SUITS[card.suit]}</span>
  </div>;
}

function setCardGlowOrigin(event) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = ((event.clientX - bounds.left) / bounds.width) * 100;
  const y = ((event.clientY - bounds.top) / bounds.height) * 100;
  event.currentTarget.style.setProperty('--glow-x', `${x}%`);
  event.currentTarget.style.setProperty('--glow-y', `${y}%`);
}

function ProgressBar({ label, value, width }) {
  const amount = Math.min(100, Math.max(0, Number(width) || 0));
  return <div className="progress-bar-metric">
    <div className="progress-bar-label"><span>{label}</span><b>{value}</b></div>
    <div className="progress-bar-track" role="progressbar" aria-label={label} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(amount)}><span className="progress-bar-fill" style={{ width: `${amount}%` }} /></div>
  </div>;
}

function OutcomeBar({ correct, total }) {
  const safeCorrect = Math.max(0, Number(correct) || 0);
  const safeTotal = Math.max(0, Number(total) || 0);
  const incorrect = Math.max(0, safeTotal - safeCorrect);
  const correctWidth = safeTotal ? safeCorrect / safeTotal * 100 : 0;
  const incorrectWidth = safeTotal ? 100 - correctWidth : 0;
  return <div className="outcome-chart">
    <div className="outcome-labels"><span><i className="outcome-legend-correct" />Correct <b>{safeCorrect}</b></span><span><i className="outcome-legend-incorrect" />Incorrect <b>{incorrect}</b></span></div>
    <div className="outcome-track" role="img" aria-label={`${safeCorrect} correct and ${incorrect} incorrect out of ${safeTotal} hands`}>
      <span className="outcome-correct" style={{ width: `${correctWidth}%` }} />
      <span className="outcome-incorrect" style={{ width: `${incorrectWidth}%` }} />
    </div>
    {!safeTotal && <small className="outcome-empty">No hands played yet</small>}
  </div>;
}

function App() {
  const [mode, setMode] = useState('easy');
  const [activeTab, setActiveTab] = useState(() => pageFromPath(window.location.pathname));
  const [loginReturnPage, setLoginReturnPage] = useState(() => pageFromPath(window.location.pathname));
  const [dailyDate, setDailyDate] = useState(utcDateKey);
  const [dailyStage, setDailyStage] = useState(0);
  const [dailyResults, setDailyResults] = useState([]);
  const [scenario, setScenario] = useState(makeScenario);
  const [stats, setStats] = useState(readGuestStats);
  const [answer, setAnswer] = useState(null);
  const [oddsGuess, setOddsGuess] = useState(null);
  const [showEasyHint, setShowEasyHint] = useState(false);
  const [showPotOddsFormula, setShowPotOddsFormula] = useState(false);
  const [loading, setLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileHovered, setProfileHovered] = useState(false);
  const [profileForm, setProfileForm] = useState({ username: '', email: '', currentPassword: '', newPassword: '', confirmPassword: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState('');
  const [authLoading, setAuthLoading] = useState(true);
  const [showLogin, setShowLogin] = useState(() => window.location.pathname === '/login');
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ email: '', username: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [leaderboardMode, setLeaderboardMode] = useState('overall');
  const [leaderboardRows, setLeaderboardRows] = useState([]);
  const [leaderboardPage, setLeaderboardPage] = useState(1);
  const [leaderboardPageCount, setLeaderboardPageCount] = useState(0);
  const [leaderboardTotal, setLeaderboardTotal] = useState(0);
  const [leaderboardPosition, setLeaderboardPosition] = useState('');
  const [playerSearchText, setPlayerSearchText] = useState('');
  const [playerSearchResults, setPlayerSearchResults] = useState([]);
  const [playerSearchLoading, setPlayerSearchLoading] = useState(false);
  const [playerSearchError, setPlayerSearchError] = useState('');
  const [playerSearchComplete, setPlayerSearchComplete] = useState(false);
  const [progressPlayer, setProgressPlayer] = useState(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState('');
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState('');

  async function transferGuestProgress() {
    const guestStats = readGuestStats();
    if (!guestStats.hands) return null;
    let transfer;
    try { transfer = JSON.parse(localStorage.getItem('felt-guest-transfer')); } catch { transfer = null; }
    if (!transfer || transfer.hands !== guestStats.hands || transfer.correct !== guestStats.correct) {
      transfer = {
        transferId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        hands: guestStats.hands,
        correct: guestStats.correct,
        modeStats: guestStats.modeStats,
      };
    }
    transfer.modeStats = guestStats.modeStats;
    transfer.streak = guestStats.streak;
    transfer.playDates = readGuestPlayDays();
    localStorage.setItem('felt-guest-transfer', JSON.stringify(transfer));
    const response = await fetch('/api/progress/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(transfer) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not add guest progress to your account.');
    localStorage.removeItem('felt-guest-stats');
    localStorage.removeItem('felt-guest-transfer');
    localStorage.removeItem('felt-guest-play-days');
    return data.stats;
  }

  async function refreshProgress(includeGuestProgress = Boolean(currentUser)) {
    if (includeGuestProgress) {
      try {
        const importedStats = await transferGuestProgress();
        if (importedStats) setStats(importedStats);
      } catch {
        setSaveNotice('Guest progress is still saved on this device and will be retried.');
      }
    }
    try {
      const response = await fetch('/api/progress');
      if (response.ok) setStats((await response.json()).stats);
    } catch { /* API remains optional while the frontend is being explored. */ }
  }
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await fetch('/api/auth/me');
        const { user } = await response.json();
        if (!active) return;
        setCurrentUser(user);
        if (user) {
          await refreshProgress(true);
        } else setStats(readGuestStats());
      } catch { if (active) { setCurrentUser(null); setStats(readGuestStats()); } }
      finally { if (active) setAuthLoading(false); }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const syncLoginRoute = () => {
      const path = window.location.pathname;
      if (path === '/login') { setShowLogin(true); return; }
      setShowLogin(false);
      const page = pageFromPath(path);
      setActiveTab(page);
      if (page === 'daily') loadDailyFlop();
    };
    window.addEventListener('popstate', syncLoginRoute);
    return () => window.removeEventListener('popstate', syncLoginRoute);
  }, []);
  useEffect(() => {
    if (window.location.pathname === '/daily-flop') loadDailyFlop();
  }, []);
  useEffect(() => {
    if (activeTab !== 'leaderboard' || leaderboardMode === 'player') return;
    let active = true;
    setLeaderboardLoading(true); setLeaderboardError('');
    const query = new URLSearchParams({ mode: leaderboardMode, page: String(leaderboardPage) });
    if (leaderboardPosition.trim()) query.set('position', leaderboardPosition.trim());
    fetch(`/api/leaderboard?${query}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load the leaderboard.');
        if (active) {
          setLeaderboardRows(data.rows);
          setLeaderboardPageCount(data.pageCount);
          setLeaderboardTotal(data.total);
        }
      })
      .catch((error) => { if (active) setLeaderboardError(error.message || 'Could not load the leaderboard.'); })
      .finally(() => { if (active) setLeaderboardLoading(false); });
    return () => { active = false; };
  }, [activeTab, leaderboardMode, leaderboardPage, leaderboardPosition]);
  useEffect(() => {
    if (activeTab !== 'progress' || !currentUser) { setProgressPlayer(null); return; }
    let active = true;
    setProgressLoading(true); setProgressError('');
    fetch(`/api/leaderboard/player-search?username=${encodeURIComponent(currentUser.username)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load your progress.');
        if (active) setProgressPlayer(data[0] || null);
      })
      .catch((error) => { if (active) setProgressError(error.message || 'Could not load your progress.'); })
      .finally(() => { if (active) setProgressLoading(false); });
    return () => { active = false; };
  }, [activeTab, currentUser?.username]);
  useEffect(() => {
    if (currentUser) setProfileForm({ username: currentUser.username, email: currentUser.email, currentPassword: '', newPassword: '', confirmPassword: '' });
  }, [currentUser?.id, currentUser?.username, currentUser?.email]);

  function openLogin(event) {
    event?.preventDefault();
    setLoginReturnPage(activeTab);
    setAuthError(''); setProfileOpen(false); setAuthMode('login'); setShowLogin(true);
    if (window.location.pathname !== '/login') window.history.pushState({ returnPage: activeTab }, '', '/login');
  }
  function loadDailyFlop() {
    const date = utcDateKey();
    const progress = readDailyProgress(date);
    const stage = Math.min(progress.stage, dailyModes.length);
    const challengeMode = dailyModes[Math.min(stage, dailyModes.length - 1)];
    setActiveTab('daily');
    setDailyDate(date);
    setDailyStage(stage);
    setDailyResults(progress.results);
    setMode(challengeMode);
    setScenario(dailyScenario(date, challengeMode, Math.min(stage, dailyModes.length - 1)));
    setAnswer(stage < dailyModes.length ? progress.results[stage]?.answer || null : null);
    setOddsGuess(stage < dailyModes.length ? progress.results[stage]?.oddsGuess ?? null : null);
    setShowEasyHint(false);
  }
  function openPage(page, event) {
    event?.preventDefault();
    setActiveTab(page);
    if (page === 'daily') loadDailyFlop();
    const path = pathFromPage(page);
    if (window.location.pathname !== path) window.history.pushState({ page }, '', path);
  }
  function openHome(event) { openPage('home', event); }
  function openPractice(event) { openPage('practice', event); }
  function openDailyFlop(event) { openPage('daily', event); }
  function openProfile(event) { setProfileOpen(false); openPage('profile', event); }
  function openLeaderboard(event) { openPage('leaderboard', event); }
  function openProgress(event) { openPage('progress', event); }
  async function searchLeaderboardPlayers(event) {
    event.preventDefault();
    setPlayerSearchComplete(true); setPlayerSearchError(''); setPlayerSearchResults([]);
    setPlayerSearchLoading(true);
    try {
      const query = new URLSearchParams({ username: playerSearchText.trim() });
      if (leaderboardPosition.trim()) query.set('rank', leaderboardPosition.trim());
      const response = await fetch(`/api/leaderboard/player-search?${query}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not search players.');
      setPlayerSearchResults(data);
    } catch (error) {
      setPlayerSearchError(error.message || 'Could not search players.');
    } finally { setPlayerSearchLoading(false); }
  }
  function closeLogin() {
    setShowLogin(false);
    const page = loginReturnPage;
    setActiveTab(page);
    if (window.location.pathname === '/login') window.history.pushState({ page }, '', pathFromPage(page));
  }
  async function handleAuthSubmit(event) {
    event.preventDefault(); setAuthBusy(true); setAuthError('');
    try {
      if (authMode === 'register') {
        if (!/^[a-zA-Z0-9_]{3,24}$/.test(authForm.username.trim())) throw new Error('Username must be 3–24 letters, numbers, or underscores.');
        const availabilityQuery = new URLSearchParams({ email: authForm.email.trim().toLowerCase(), username: authForm.username.trim().toLowerCase() });
        const availabilityResponse = await fetch(`/api/auth/availability?${availabilityQuery}`);
        const availability = await availabilityResponse.json();
        if (!availabilityResponse.ok) throw new Error(availability.error || 'Could not check account details.');
        if (!availability.emailAvailable) throw new Error('That email is already registered.');
        if (!availability.usernameAvailable) throw new Error('That username is already taken.');
      }
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(authForm) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not sign in.');
      setCurrentUser(data.user); setProfileOpen(false); closeLogin(); setSaveNotice('');
      await refreshProgress(true);
    } catch (error) { setAuthError(error.message || 'Could not sign in. Try again.'); }
    finally { setAuthBusy(false); }
  }
  async function saveProfile(event) {
    event.preventDefault();
    setProfileMessage('');
    if (profileForm.newPassword && profileForm.newPassword !== profileForm.confirmPassword) {
      setProfileMessage('The new passwords do not match.');
      return;
    }
    setProfileSaving(true);
    try {
      const response = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profileForm),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save profile details.');
      setCurrentUser(data.user);
      setProfileForm((form) => ({ ...form, currentPassword: '', newPassword: '', confirmPassword: '' }));
      setProfileMessage('Your profile details have been saved.');
    } catch (error) {
      setProfileMessage(error.message || 'Could not save profile details.');
    } finally {
      setProfileSaving(false);
    }
  }
  async function uploadAvatar(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setAvatarMessage('');
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setAvatarMessage('Choose a JPG, PNG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarMessage('Choose an image smaller than 5 MB.');
      event.target.value = '';
      return;
    }
    setAvatarUploading(true);
    try {
      const response = await fetch('/api/profile/avatar', {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
        credentials: 'same-origin',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not upload your profile picture.');
      setCurrentUser(data.user);
      setAvatarMessage('Profile picture updated.');
    } catch (error) {
      setAvatarMessage(error.message || 'Could not upload your profile picture.');
    } finally {
      setAvatarUploading(false);
      event.target.value = '';
    }
  }
  async function logOut() {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { /* Clear the local UI even if the server is unavailable. */ }
    setCurrentUser(null); setProfileOpen(false); setStats(readGuestStats());
  }

  const accuracyText = useMemo(() => `${stats.accuracy || 0}%`, [stats.accuracy]);
  const actionOptions = availableActions(mode, scenario);
  const isCbetMode = mode === 'medium';
  const isPotOddsMode = mode === 'hard';
  function chooseMode(next) { setMode(next); setAnswer(null); setOddsGuess(null); setShowEasyHint(false); setScenario(makeScenario(next)); }
  function submitOdds(guess) { setOddsGuess(guess); }
  async function submit(action) {
    if (answer || loading) return;
    setLoading(true);
    let submittedScenario;
    let actionValues;
    let actionCorrect;
    let oddsCorrect;
    let correct;
    let result;
    try {
      // Score the exact spot the player saw. Re-dealing here could change the
      // hero's role and make a keyboard choice refer to a different action.
      submittedScenario = scenario;
      actionValues = mode === 'easy'
        ? { ...submittedScenario, recommended: preflopOpenDecision(submittedScenario.cards, submittedScenario.position) }
        : isCbetMode ? submittedScenario : evaluateActions(submittedScenario, 50, choices[mode]);
      actionCorrect = isCbetMode ? (submittedScenario.acceptedActions || []).includes(action) : action === actionValues.recommended;
      oddsCorrect = !isPotOddsMode || oddsGuess === submittedScenario.potOdds;
      correct = actionCorrect && oddsCorrect;
      result = { action, correct, actionCorrect, oddsCorrect, recommended: actionValues.recommended, ...actionValues };
    } catch (error) {
      setLoading(false);
      setSaveNotice(`Could not score this hand: ${error.message || 'please try again.'}`);
      console.error('Hand scoring failed', error);
      return;
    }
    setAnswer(result);
    // Answering is complete; persistence must not keep the next hand locked.
    setLoading(false);
    if (activeTab === 'daily') {
      const results = [...dailyResults.slice(0, dailyStage), { correct, answer: result, oddsGuess }];
      setDailyResults(results);
      localStorage.setItem(dailyProgressKey(dailyDate), JSON.stringify({ stage: dailyStage, results }));
    }
    try {
      const handCards = isCbetMode ? [...submittedScenario.cards, ...submittedScenario.board] : submittedScenario.cards;
      const storedRecommendation = isCbetMode && actionCorrect ? action : actionValues.recommended;
      const betSize = isCbetMode && action !== 'Check' && action !== 'Fold' && action !== 'Call'
        ? submittedScenario.raiseSizes?.[action] ?? Math.round(submittedScenario.potAmount * Number(action.match(/\d+/)?.[0]) / 100)
        : undefined;
      const response = await fetch('/api/attempts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, position: submittedScenario.position, hand: handCards.map((card) => `${card.rank}${SUITS[card.suit]}`).join(' '), action, recommended: storedRecommendation, potOdds: isPotOddsMode ? submittedScenario.potOdds : undefined, potOddsGuess: isPotOddsMode ? oddsGuess : undefined, betSize }) });
      if (response.ok) { setSaveNotice(''); void refreshProgress(); }
      else if (response.status === 401) recordGuestAttempt(correct, mode);
      else throw new Error('Could not save this hand.');
    } catch (error) {
      if (!currentUser) recordGuestAttempt(correct, mode);
      else setSaveNotice(error.message || 'Could not save this hand.');
    }
  }
  function recordGuestAttempt(correct, playedMode) {
    const playedDays = [...new Set([...readGuestPlayDays(), utcDateKey()])].sort();
    localStorage.setItem('felt-guest-play-days', JSON.stringify(playedDays));
    const streak = playDayStreak(playedDays);
    setStats((old) => {
      const hands = old.hands + 1;
      const modeStats = old.modeStats || Object.fromEntries(['easy', 'medium', 'hard'].map((key) => [key, { hands: 0, correct: 0 }]));
      const playedModeStats = modeStats[playedMode] || { hands: 0, correct: 0 };
      const nextModeStats = { ...modeStats, [playedMode]: { hands: playedModeStats.hands + 1, correct: playedModeStats.correct + Number(correct) } };
      const next = { hands, correct: (old.correct || 0) + Number(correct), accuracy: Math.round((((old.correct || 0) + Number(correct)) / hands) * 100), streak, modeStats: nextModeStats };
      localStorage.setItem('felt-guest-stats', JSON.stringify(next));
      return next;
    });
  }
  function nextHand() {
    if (activeTab === 'daily') {
      const nextStage = dailyStage + 1;
      setDailyStage(nextStage);
      localStorage.setItem(dailyProgressKey(dailyDate), JSON.stringify({ stage: nextStage, results: dailyResults }));
      setAnswer(null); setOddsGuess(null); setShowEasyHint(false);
      if (nextStage < dailyModes.length) {
        const nextMode = dailyModes[nextStage];
        setMode(nextMode);
        setScenario(dailyScenario(dailyDate, nextMode, nextStage));
      }
      return;
    }
    setScenario(makeScenario(mode)); setAnswer(null); setOddsGuess(null); setShowEasyHint(false);
  }

  useEffect(() => {
    function onKeyDown(event) {
      if (showLogin || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.target.isContentEditable) return;
      if (event.code === 'Space' && answer) { event.preventDefault(); nextHand(); return; }
      if (answer || loading) return;
      const key = event.key.toLowerCase();
      if (isCbetMode) {
        const cbetAction = actionOptions[Number(key) - 1];
        if (cbetAction) { event.preventDefault(); submit(cbetAction); }
        return;
      }
      if (isPotOddsMode && oddsGuess === null) return;
      const action = { f: 'Fold', c: 'Call', r: 'Raise' }[key];
      if (action && actionOptions.includes(action)) { event.preventDefault(); submit(action); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actionOptions, activeTab, answer, dailyDate, dailyResults, dailyStage, isCbetMode, isPotOddsMode, loading, mode, oddsGuess, scenario, currentUser, showLogin]);

  const emptyModeStats = Object.fromEntries(['easy', 'medium', 'hard'].map((key) => [key, { hands: 0, correct: 0, accuracy: 0 }]));
  const progressOverall = progressPlayer?.overall || stats;
  const progressModes = progressPlayer?.modes || stats.modeStats || emptyModeStats;
  const progressStreak = progressPlayer?.streak ?? stats.streak ?? 0;
  return <main className={`app-shell ${activeTab === 'home' ? 'home-shell' : ''}`}>
    <header className="topbar">
      <a className="brand" href="/" onClick={openHome} aria-label="Felt home"><span className="brand-mark">♠</span><span>felt<span className="brand-dot">.</span></span></a>
      <nav className="top-nav" aria-label="Main navigation"><a className={activeTab === 'home' ? 'nav-active' : ''} href="/" onClick={openHome}>Home</a><a className={activeTab === 'practice' ? 'nav-active' : ''} href="/practice" onClick={openPractice}>Practice</a><a className={activeTab === 'daily' ? 'nav-active' : ''} href="/daily-flop" onClick={openDailyFlop}>The Daily Flop</a><a className={activeTab === 'progress' ? 'nav-active' : ''} href="/progress" onClick={openProgress}>Your progress</a><a className={activeTab === 'leaderboard' ? 'nav-active' : ''} href="/leaderboard" onClick={openLeaderboard}>Leaderboard</a></nav>
      {currentUser ? <div className={`profile-area ${profileOpen ? 'open' : ''}`} onMouseEnter={() => { setProfileHovered(true); setProfileOpen(true); }} onMouseLeave={(event) => { setProfileHovered(false); if (!event.currentTarget.contains(document.activeElement)) setProfileOpen(false); }} onFocus={() => setProfileOpen(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && !profileHovered) setProfileOpen(false); }}>
        <button className="profile-button" onClick={(event) => { if (profileHovered || event.detail === 0) setProfileOpen(true); else setProfileOpen((open) => !open); }} aria-expanded={profileOpen || profileHovered} aria-controls="profile-menu"><span className="avatar">{currentUser.avatarUrl ? <img src={currentUser.avatarUrl} alt="" /> : currentUser.username.slice(0, 1).toUpperCase()}</span><span>{currentUser.username}</span><span className="chevron">⌄</span></button>
        {(profileOpen || profileHovered) && <div className="profile-pop" id="profile-menu"><div className="profile-identity"><div><b>{currentUser.username}</b><small>{currentUser.email}</small></div><a className="profile-edit-icon" href="/profile" onClick={openProfile} aria-label="Edit profile" title="Edit profile"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg></a></div><div className="profile-stats"><div onPointerEnter={setCardGlowOrigin}><b>{stats.hands}</b><small>HANDS</small></div><div onPointerEnter={setCardGlowOrigin}><b>{stats.accuracy}%</b><small>ACCURACY</small></div><div onPointerEnter={setCardGlowOrigin}><b>{stats.streak}</b><small>DAY STREAK</small></div></div><button className="logout-button" onClick={logOut}>Log out</button></div>}
      </div> : <a className="profile-button login-link" href="/login" onClick={openLogin}><span>Log in</span></a>}
    </header>

    {showLogin && <div className="auth-screen" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeLogin(); }}><section className="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title"><a className="auth-brand" href="/" onClick={(event) => { event.preventDefault(); closeLogin(); }}>♠ felt<span>.</span></a><button className="auth-close" aria-label="Close login" onClick={closeLogin}>×</button><p className="eyebrow muted">{authMode === 'login' ? 'WELCOME BACK' : 'JOIN THE TABLE'}</p><h2 id="auth-title">{authMode === 'login' ? 'Log in to Felt' : 'Create your account'}</h2><p className="auth-subtitle">Save your hands, track your progress, and build a streak.</p><form onSubmit={handleAuthSubmit} className="auth-form">{authMode === 'register' && <label>Username<input autoComplete="username" value={authForm.username} minLength={3} maxLength={24} required onChange={(event) => setAuthForm({ ...authForm, username: event.target.value })} placeholder="river_ace" /></label>}<label>Email<input type="email" autoComplete="email" value={authForm.email} required onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} placeholder="you@example.com" /></label><label>Password<input type="password" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={authForm.password} minLength={8} required onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} placeholder="At least 8 characters" /></label>{authError && <p className="auth-error" role="alert">{authError}</p>}<button className="auth-submit" type="submit" disabled={authBusy}>{authBusy ? 'Please wait…' : authMode === 'login' ? 'Log in' : 'Create account'} </button></form><p className="auth-switch">{authMode === 'login' ? 'New to Felt?' : 'Already have an account?'} <button onClick={() => { setAuthError(''); setAuthMode(authMode === 'login' ? 'register' : 'login'); }}> {authMode === 'login' ? 'Create an account' : 'Log in'}</button></p></section></div>}

    {activeTab === 'profile' && <section className="profile-page">
      <div className="profile-page-heading"><p className="eyebrow muted">YOUR FELT ACCOUNT</p><h1>Profile settings</h1><p>Manage your login details and account information.</p></div>
      {authLoading ? <div className="profile-card profile-loading">Loading your account…</div> : currentUser ? <div className="profile-page-grid">
        <section className="profile-card profile-overview"><p className="panel-kicker">PLAYER PROFILE</p><div className="profile-player"><span className="avatar">{currentUser.avatarUrl ? <img src={currentUser.avatarUrl} alt="" /> : currentUser.username.slice(0, 1).toUpperCase()}</span><span><b>{currentUser.username}</b><small>{currentUser.email}</small></span></div><label className="avatar-upload-control"><input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload profile picture" onChange={uploadAvatar} disabled={avatarUploading} /><span>{avatarUploading ? 'Uploading…' : currentUser.avatarUrl ? 'Change picture' : 'Upload picture'}</span></label><small className="avatar-upload-help">JPG, PNG, or WebP · up to 5 MB</small>{avatarMessage && <p className={`avatar-upload-message ${avatarMessage.includes('updated') ? 'success' : ''}`} role="status">{avatarMessage}</p>}<div className="profile-page-stats"><div onPointerEnter={setCardGlowOrigin}><b>{stats.hands}</b><small>HANDS</small></div><div onPointerEnter={setCardGlowOrigin}><b>{stats.accuracy}%</b><small>ACCURACY</small></div><div onPointerEnter={setCardGlowOrigin}><b>{stats.streak}</b><small>DAY STREAK</small></div></div><p className="profile-member">Member since {new Date(currentUser.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p></section>
        <section className="profile-card profile-edit-card"><p className="panel-kicker">ACCOUNT DETAILS</p><h2>Edit your details</h2><form className="profile-edit-form" onSubmit={saveProfile}>
          <label>Username<input autoComplete="username" value={profileForm.username} minLength={3} maxLength={24} required onChange={(event) => setProfileForm({ ...profileForm, username: event.target.value })} /></label>
          <label>Email<input type="email" autoComplete="email" value={profileForm.email} required onChange={(event) => setProfileForm({ ...profileForm, email: event.target.value })} /></label>
          <div className="profile-password-heading"><b>Change password</b><small>Leave these fields blank to keep your current password.</small></div>
          <label>Current password<input type="password" autoComplete="current-password" value={profileForm.currentPassword} onChange={(event) => setProfileForm({ ...profileForm, currentPassword: event.target.value })} /></label>
          <label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={profileForm.newPassword} onChange={(event) => setProfileForm({ ...profileForm, newPassword: event.target.value })} /></label>
          <label>Confirm new password<input type="password" autoComplete="new-password" value={profileForm.confirmPassword} onChange={(event) => setProfileForm({ ...profileForm, confirmPassword: event.target.value })} /></label>
          {profileMessage && <p className={`profile-message ${profileMessage.includes('saved') ? 'success' : ''}`} role="status">{profileMessage}</p>}
          <button className="auth-submit" type="submit" disabled={profileSaving}>{profileSaving ? 'Saving…' : 'Save details'} </button>
        </form></section>
      </div> : <div className="profile-card profile-locked"><h2>Log in to view your profile</h2><p>Your account details and training stats will appear here.</p><a className="auth-submit" href="/login" onClick={openLogin}>Log in </a></div>}
    </section>}

    {activeTab === 'home' && <section className="home-page">
      <div className="home-intro"><p className="eyebrow"><span className="green-dot" /> WELCOME TO FELT</p><h1>Choose your next<br /><em>poker session.</em></h1><p>Build sharper instincts with focused Texas Hold’em practice.</p></div>
      <div className="home-mode-grid">
        <a className="home-mode-card practice-mode-card" href="/practice" onPointerEnter={setCardGlowOrigin} onClick={openPractice}>
          <span className="home-card-index">01 <i /> OPEN PRACTICE</span><span className="home-card-icon">♠</span><h2>Practice</h2><p>Work through hands at your own pace. Pick Easy, Medium, or Hard and keep improving.</p><span className="home-card-levels"><b>EASY</b><b>MEDIUM</b><b>HARD</b></span><span className="home-card-cta">Enter the training room</span>
        </a>
        <a className="home-mode-card daily-mode-card" href="/daily-flop" onPointerEnter={setCardGlowOrigin} onClick={openDailyFlop}>
          <span className="home-card-index">02 <i /> TODAY’S SHARED CHALLENGE</span><span className="home-card-icon">✦</span><h2>The Daily Flop</h2><p>Take on the same nine seeded hands as every other player: three Easy, three Medium, and three Hard.</p><span className="home-card-levels"><b>3 EASY</b><b>3 MEDIUM</b><b>3 HARD</b></span><span className="home-card-cta">Play today’s set</span>
        </a>
      </div>
      <div className="home-footnote"><span>♣</span> Your hands played and accuracy are tracked as you go.</div>
    </section>}

    {activeTab === 'progress' && <section className="progress-page">
      <div className="progress-page-heading"><p className="eyebrow"><span className="green-dot" /> YOUR GAME, BY THE NUMBERS</p><h1>Your progress</h1><p>{currentUser ? `A detailed look at ${currentUser.username}’s play.` : 'Guest stats are saved on this device until you log in.'}</p></div>
      {progressLoading && <p className="progress-status" role="status">Loading your saved progress…</p>}
      {progressError && <p className="progress-status progress-error" role="alert">{progressError}</p>}
      <div className="progress-chart-grid" aria-label="Poker progress charts">
        <section className="progress-chart-card progress-overall-chart"><div className="progress-chart-heading"><div><p className="panel-kicker">ALL LEVELS</p><h2>Overall</h2></div><div className="progress-chart-summary"><b>{progressOverall.hands || 0}</b><small>HANDS</small><b>{progressOverall.accuracy || 0}%</b><small>ACCURACY</small></div></div>
          <OutcomeBar correct={progressOverall.correct || 0} total={progressOverall.hands || 0} />
        </section>
        <section className="progress-chart-card progress-streak-chart"><div className="progress-chart-heading"><div><p className="panel-kicker">CONSISTENCY</p><h2>Current streak</h2></div><span className="progress-chart-mark">✳</span></div>
          <ProgressBar label="Consecutive days played" value={`${progressStreak} ${progressStreak === 1 ? 'day' : 'days'}`} width={Math.min(progressStreak / 30 * 100, 100)} />
          <p className="progress-chart-caption">Play at least one hand each day to keep your streak going.</p>
        </section>
        {['easy', 'medium', 'hard'].map((modeId) => {
          const item = progressModes[modeId] || { hands: 0, correct: 0, accuracy: 0 };
          return <section className="progress-chart-card" key={modeId}><div className="progress-chart-heading"><div><p className="panel-kicker">LEVEL {modeInfo[modeId].n}</p><h2>{modeInfo[modeId].name}</h2></div><div className="progress-chart-summary"><b>{item.hands}</b><small>HANDS</small><b>{item.accuracy}%</b><small>ACCURACY</small></div></div>
            <OutcomeBar correct={item.correct} total={item.hands} />
          </section>;
        })}
      </div>
    </section>}

    {activeTab === 'leaderboard' && <section className="leaderboard-page">
      <div className="leaderboard-heading"><p className="eyebrow"><span className="green-dot" /> THE FELT COMMUNITY</p><h1>Leaderboard</h1><p>See who is making the strongest decisions at the table.</p></div>
      <div className="leaderboard-panel">
        <div className="leaderboard-panel-top"><div><p className="panel-kicker">{leaderboardMode === 'player' ? 'PLAYER LOOKUP' : 'PLAYER RANKINGS'}</p><h2>{leaderboardMode === 'overall' ? 'Most correct overall' : leaderboardMode === 'player' ? 'Find a player' : `Most correct · ${modeInfo[leaderboardMode].name}`}</h2></div>{leaderboardMode !== 'player' && <span className="hand-count">PLAYERS <b>{leaderboardTotal}</b></span>}</div>
        <div className="leaderboard-tabs" role="tablist" aria-label="Choose leaderboard">
          {[['overall', 'Overall'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'], ['player', 'Player Search']].map(([id, label]) => <button key={id} role="tab" aria-selected={leaderboardMode === id} className={leaderboardMode === id ? 'selected' : ''} onPointerEnter={setCardGlowOrigin} onClick={() => { setLeaderboardMode(id); setLeaderboardPage(1); }}>{label}</button>)}
        </div>
        {leaderboardMode === 'player' ? <div className="player-search-content">
          <p className="player-search-instructions">Enter the exact username to view its stats. Matching ignores capitalization. The overall rank is optional and must match this player.</p>
          <form className="player-search-form" role="search" onSubmit={searchLeaderboardPlayers}>
            <label><span>USERNAME</span><input type="search" minLength="2" maxLength="40" value={playerSearchText} onChange={(event) => setPlayerSearchText(event.target.value)} placeholder="Exact username" /></label>
            <label className="player-rank-field"><span>OVERALL RANK (OPTIONAL)</span><input type="number" min="1" step="1" value={leaderboardPosition} onChange={(event) => setLeaderboardPosition(event.target.value)} placeholder="Rank" /></label>
            <button type="submit" disabled={playerSearchLoading || playerSearchText.trim().length < 2}>{playerSearchLoading ? 'Searching…' : 'Enter'}</button>
          </form>
          {playerSearchError && <p className="player-search-message error" role="alert">{playerSearchError}</p>}
          {playerSearchComplete && !playerSearchLoading && !playerSearchError && !playerSearchResults.length && <p className="player-search-message" role="status">Player not found.</p>}
          {playerSearchResults.length > 0 && <div className="player-search-results">{playerSearchResults.map((player) => <article className="player-card" key={player.username}>
            <header className="player-card-header"><div><span className="avatar">{player.avatarUrl ? <img src={player.avatarUrl} alt="" /> : player.username.slice(0, 1).toUpperCase()}</span><div><p className="panel-kicker">OVERALL RANK <b>{player.overallRank ?? '—'}</b></p><h3>{player.username}</h3></div></div><div className="player-current-streak"><b>{player.streak}</b><span>DAY STREAK</span></div></header>
            <div className="player-card-stats"><div className="player-overall-stat" tabIndex="0" onPointerEnter={setCardGlowOrigin}><span>OVERALL</span><b>{player.overall.correct}<small> / {player.overall.hands} correct</small></b><i>{player.overall.accuracy}% accuracy</i></div>{[['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']].map(([modeId, label]) => <div key={modeId} tabIndex="0" onPointerEnter={setCardGlowOrigin}><span>{label.toUpperCase()}</span><b>{player.modes[modeId].correct}<small> / {player.modes[modeId].hands} correct</small></b><i>{player.modes[modeId].accuracy}% accuracy</i></div>)}</div>
          </article>)}</div>}
        </div> : <>
        <div className="leaderboard-table-wrap"><table className="leaderboard-table"><thead><tr><th>RANK</th><th>PLAYER</th><th>CORRECT</th><th>HANDS</th><th>ACCURACY</th></tr></thead><tbody>
          {leaderboardLoading ? <tr><td className="leaderboard-empty" colSpan="5">Loading player rankings…</td></tr> : leaderboardError ? <tr><td className="leaderboard-empty leaderboard-error" colSpan="5">{leaderboardError}</td></tr> : leaderboardRows.length ? leaderboardRows.map((row) => <tr key={row.username} className={`${currentUser?.username === row.username ? 'leaderboard-self ' : ''}${row.rank === 1 ? 'rank-gold' : row.rank === 2 ? 'rank-silver' : row.rank === 3 ? 'rank-bronze' : ''}`}><td><span className={`rank-number ${row.rank <= 3 ? 'top-rank' : ''}`}>{String(row.rank).padStart(2, '0')}</span></td><td className="leaderboard-player">{row.username}{currentUser?.username === row.username && <small>YOU</small>}</td><td>{row.correct}</td><td>{row.hands}</td><td>{row.accuracy}%</td></tr>) : <tr><td className="leaderboard-empty" colSpan="5">No players match those filters.</td></tr>}
        </tbody></table></div>
        {leaderboardPageCount > 1 && <div className="leaderboard-pagination"><button disabled={leaderboardPage <= 1 || leaderboardLoading} onClick={() => setLeaderboardPage((page) => page - 1)}>Previous</button><span>PAGE <b>{leaderboardPage}</b> OF <b>{leaderboardPageCount}</b></span><button disabled={leaderboardPage >= leaderboardPageCount || leaderboardLoading} onClick={() => setLeaderboardPage((page) => page + 1)}>Next</button></div>}
        </>}
      </div>
    </section>}

    {activeTab === 'practice' && <section className="hero" id="practice-home">
      <div className="hero-copy"><p className="eyebrow"><span className="green-dot" /> THE TABLE IS YOURS</p><h1>Play the hand.<br /><em>Learn the game.</em></h1><p className="hero-sub">Sharpen your instincts, one decision at a time.</p></div>
      <div className="hero-stat"><span className="stat-label">YOUR ACCURACY</span><strong>{accuracyText}</strong><span className="stat-meta">{stats.hands} hands played</span></div>
    </section>}

    {(activeTab === 'practice' || activeTab === 'daily') && <section className="practice-section" id="practice">
      <div className="section-heading"><div><p className="eyebrow muted">{activeTab === 'daily' ? 'ONE SHARED SET · NEW EACH UTC DAY' : 'PICK UP WHERE YOU LEFT OFF'}</p><h2>{activeTab === 'daily' ? 'The Daily Flop' : 'Your training room'}</h2></div><span className="section-side">{activeTab === 'daily' ? `${new Date(`${dailyDate}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} · UTC` : <>TEXAS HOLD’EM <span>·</span> NO LIMIT</>}</span></div>
      <div className="room-grid">
        <aside className={`mode-list ${activeTab === 'daily' ? 'daily-mode-list' : ''}`} aria-label={activeTab === 'daily' ? 'Daily Flop progress' : 'Training levels'}>
          {activeTab === 'daily' ? <>
            <p className="list-label">NINE QUESTIONS · THREE PER LEVEL</p>
            {dailyGroups.map(({ mode: groupMode, start }) => {
              const answered = dailyResults.slice(start, start + 3).filter(Boolean).length;
              const active = dailyStage >= start && dailyStage < start + 3;
              const complete = dailyStage >= start + 3;
              return <div key={groupMode} className={`mode-item daily-step ${active ? 'selected' : ''} ${complete ? 'completed' : ''}`} aria-current={active ? 'step' : undefined}>
                <span className="mode-number">{modeInfo[groupMode].n}</span><span className="mode-copy"><b>{modeInfo[groupMode].name}</b><small>{answered} of 3 questions</small></span><span className="mode-arrow">{complete ? '✓' : active ? `${answered}/3` : '·'}</span>
              </div>;
            })}
            <div className="streak-card"><span className="streak-icon">✳</span><div><b>{dailyResults.filter((result) => result?.correct).length} / 9 correct</b><small>{dailyStage >= dailyModes.length ? 'Daily set complete' : `Question ${dailyStage + 1} of 9`}</small></div></div>
          </> : <>
            <p className="list-label">CHOOSE YOUR LEVEL</p>
            {Object.entries(modeInfo).map(([id, item]) => <button key={id} className={`mode-item ${mode === id ? 'selected' : ''}`} onClick={() => chooseMode(id)}><span className="mode-number">{item.n}</span><span className="mode-copy"><b>{item.name}</b><small>{item.desc}</small></span></button>)}
            <div className="streak-card"><span className="streak-icon">✳</span><div><b>{stats.streak} {stats.streak === 1 ? 'day' : 'days'} in a row</b><small>Play at least one hand each day</small></div></div>
            <a href="/leaderboard" onClick={openLeaderboard} className="leaderboard-link"><span>♛</span><span>Leaderboard<small>Compete with other players</small></span><b>›</b></a>
          </>}
        </aside>

        {activeTab === 'daily' && dailyStage >= dailyModes.length ? <section className="table-panel daily-complete" aria-label="Daily Flop complete">
          <span className="daily-complete-mark">♠</span><p className="panel-kicker">TODAY’S SET COMPLETE</p><h3>You played the whole flop.</h3>
          <p className="daily-complete-copy">You got <b>{dailyResults.filter((result) => result?.correct).length} of 9</b> questions right. A fresh shared set arrives at midnight UTC.</p>
          <button className="auth-submit" onClick={openPractice}>Back to practice </button>
        </section> :
        <section key={`${mode}-${scenario.cards.map((card) => `${card.rank}${card.suit}`).join('-')}`} className="table-panel" aria-label={`${modeInfo[mode].name} practice hand`}>
          <div className="panel-top"><div><span className="panel-kicker">{activeTab === 'daily' ? `THE DAILY FLOP · QUESTION ${String(dailyStage + 1).padStart(2, '0')} / 09` : <>LEVEL {modeInfo[mode].n} <i /> {modeInfo[mode].hint}</>}</span><h3>{modeInfo[mode].name} table</h3></div><div className="panel-position"><span>YOUR POSITION</span><b>{scenario.position}</b></div><span className="hand-count">{activeTab === 'daily' ? 'QUESTION' : 'HAND'} <b>{activeTab === 'daily' ? String(dailyStage + 1).padStart(2, '0') : String(stats.hands + 1).padStart(2, '0')}</b></span></div>
          {(isPotOddsMode || (isCbetMode && scenario.heroRole === 'caller')) && <div className={`pot-odds-info ${showPotOddsFormula ? 'open' : ''}`}><button type="button" className="pot-odds-info-button" aria-label="Show pot odds formula" aria-expanded={showPotOddsFormula} onClick={() => setShowPotOddsFormula((open) => !open)}>i</button><aside className="pot-odds-formula" role="tooltip"><b>Pot odds</b><span>Call amount ÷ (pot + call amount)</span><small>Multiply by 100 for a percentage</small></aside></div>}
          <div className={`felt-table ${isCbetMode ? 'cbet-table' : ''}`}>
            <div className="table-stitch" />
            <div className="opponent"><span className="opponent-avatar">♟</span><small>{isCbetMode ? `${scenario.opponentPosition}${scenario.heroRole === 'caller' ? ' · RAISED' : ' · CALLED'}` : 'OPPONENT'}</small><b>{isCbetMode ? '10,000' : '1,240'}</b>{(!isCbetMode || scenario.opponentPosition === 'Button') && <i className="dealer-chip">D</i>}</div>
            <div className="pot-chip"><span className="pot-stack">●</span><span className="pot-details"><span>POT NOW <b>{scenario.potAmount}</b></span>{mode !== 'easy' && scenario.callAmount > 0 && <small>TO CALL <b>{scenario.callAmount}</b></small>}</span></div>
            {mode !== 'easy' && <div className="board-cards">{scenario.board.map((card, index) => <PlayingCard key={`${card.rank}${card.suit}-${index}`} card={card} small />)}</div>}
            <div className="user-seat"><div className="hole-cards">{scenario.cards.map((card, index) => <PlayingCard key={`${card.rank}${card.suit}-${index}`} card={card} />)}</div><span className="seat-name"><i /> YOU <b>{isCbetMode ? '10,000' : '1,860'}</b>{isCbetMode && scenario.position === 'Button' && <i className="dealer-chip user-dealer-chip">D</i>}</span></div>
          </div>
          <div className="decision-row"><div className="decision-prompt"><span className="prompt-icon">⌁</span><div><span>{isCbetMode ? scenario.heroRole === 'raiser' ? 'FLOP DECISION' : 'FACE THE C-BET' : isPotOddsMode && !oddsGuess ? 'READ THE PRICE' : 'YOUR MOVE'}</span><b>{isCbetMode ? scenario.heroRole === 'raiser' ? `${scenario.preflopAction}. Choose your continuation.` : `${scenario.opponentPosition} bet ${scenario.cbetPercent}% pot.` : isPotOddsMode && !oddsGuess ? 'What equity do you need to call?' : 'Action is on you.'}</b>{isPotOddsMode && !oddsGuess && <small className="price-context">Pot now {scenario.potAmount} (includes current bet) · call {scenario.callAmount} · after call {scenario.potAmount + scenario.callAmount}</small>}{(mode === 'easy' || isCbetMode || oddsGuess !== null) && !answer && <small className="keyboard-hint">{isCbetMode ? <>KEYS {actionOptions.map((action, index) => <span key={action}><kbd>{index + 1}</kbd> {action.replace('Bet ', '').toLowerCase()}{index < actionOptions.length - 1 ? '  ' : ''}</span>)}</> : <>KEYS <kbd>F</kbd> fold {isPotOddsMode && <><kbd>C</kbd> call </>}<kbd>R</kbd> raise</>}</small>}</div></div>{mode === 'easy' && !answer && <button className={`hint-button ${showEasyHint ? 'revealed' : ''}`} aria-pressed={showEasyHint} onClick={() => setShowEasyHint((visible) => !visible)}>{showEasyHint ? <>REQUIRED EQUITY <b>{scenario.potOdds}%</b></> : <>Show pot odds hint <span>✦</span></>}</button>}{isPotOddsMode && oddsGuess !== null && <div className="odds-pill"><span><small>YOUR ESTIMATE</small><b>{oddsGuess}%</b></span><i /><span><small>REQUIRED EQUITY</small><b>{scenario.potOdds}%</b></span></div>}</div>
          {isPotOddsMode && !answer && oddsGuess === null ? <div className="odds-choices">{scenario.oddsOptions.map((option) => <button key={option} className="odds-choice" onClick={() => submitOdds(option)}><span>{option}%</span><small>required equity</small></button>)}</div> : !answer ? <div className={`action-buttons ${actionOptions.length === 4 ? 'four-actions' : ''}`}>{actionOptions.map((action) => <button key={action} className={`action-button ${action === 'Raise' || action === 'All-in' || action.startsWith('Bet') || action.startsWith('Raise') ? 'action-primary' : ''}`} disabled={loading} onClick={() => submit(action)}>{action === 'All-in' && <span>✦</span>}{action}</button>)}</div> : <div className={`feedback ${answer.correct ? 'correct' : 'incorrect'}`}><div className="feedback-copy"><span>{answer.correct ? '✦ NICE READ' : '↺ REVIEW THIS HAND'}</span><b>{isCbetMode ? answer.actionCorrect ? 'Good option for this spot.' : `Top choice: ${answer.recommended}.` : answer.actionCorrect ? `That’s the ${answer.action.toLowerCase()}.` : `Best move: ${answer.recommended}.`}</b></div><button className="next-button" onClick={nextHand} onPointerEnter={setCardGlowOrigin}>{activeTab === 'daily' ? (dailyStage === dailyModes.length - 1 ? 'Finish daily set' : 'Next question') : 'Next hand'} </button></div>}
          <p className="strategy-note"><span>✦</span> Every hand is a chance to get a little sharper.</p>
          {saveNotice && <p className="save-notice" role="status">{saveNotice}</p>}
        </section>}
      </div>
    </section>}
    <footer id="progress"><span>♠ FELT</span><span>GOOD POKER IS A GAME OF GOOD DECISIONS.</span><a id="leaderboard" href="/leaderboard" onClick={openLeaderboard}>LEADERBOARD</a></footer>
  </main>;
}

export default App;
