/**
 * The welcome deck's one loop, written out as CSS keyframes.
 *
 * Four tutor cards get two seconds each, then flick off the deck and uncover the
 * last card, which asks the visitor to start. At the end the tutor cards slide
 * back on, the back of the deck first. Everything shares one loop length, so
 * nothing can drift apart.
 *
 * With reduced motion every animation is off and the last card is shown standing
 * still: all four faces, and what iTutor offers.
 */

const LOOP = 13;
const TUTORS = 4;
/** Seconds each tutor is at the front. */
const TURN = 2;
/** When the last card reaches the front. */
const LAST = TURN * TUTORS;
/** When the tutor cards start coming back. */
const RESET = 12.3;
/** How long a card takes to leave, and the ones behind to step up. */
const MOVE = 0.4;

const EASE = 'cubic-bezier(0.23,1,0.32,1)';
/** Off the right edge of the widest screen the column is drawn on. */
const FLOWN = 'transform:translate(520px,-30px) scale(1) rotate(18deg)';

type Stop = [seconds: number, css: string];

/** `.wd-name` runs these stops, given in seconds, for ever. */
function loop(name: string, stops: Stop[], timing = EASE) {
  const body = [...stops]
    .sort((a, b) => a[0] - b[0])
    .map(([t, css]) => `${+((t / LOOP) * 100).toFixed(3)}%{${css}}`)
    .join('');
  return `@keyframes wd-${name}{${body}}.wd-${name}{animation:wd-${name} ${LOOP}s ${timing} infinite}`;
}

/** Where a card sits `k` places behind the front of the deck. */
const place = (k: number) => `transform:translate(0px,${-18 * k}px) scale(${+(1 - 0.05 * k).toFixed(2)}) rotate(0deg)`;

const HIDDEN = 'opacity:0;transform:translateY(14px) scale(0.85)';
const SHOWN = 'opacity:1;transform:translateY(0) scale(1)';

/** Pops in at `start`. Clears once its card has gone (`until`), or fades as the loop ends. */
function appear(name: string, start: number, { hidden = HIDDEN, shown = SHOWN, until }: { hidden?: string; shown?: string; until?: number } = {}) {
  const end: Stop[] = until === undefined ? [[RESET, shown]] : [[until, shown], [until + 0.01, hidden]];
  return loop(name, [[0, hidden], [start, hidden], [start + 0.4, shown], ...end, [LOOP, hidden]]);
}

function tutorCard(i: number) {
  const front = (k: number, t: number): Stop => [t, `${place(k)};opacity:1`];
  const leave = TURN * (i + 1);
  const back = RESET + 0.1 * (TUTORS - 1 - i);
  const stops: Stop[] = [front(i, 0)];
  for (let beat = 1; beat <= i; beat++) stops.push(front(i - beat + 1, TURN * beat - MOVE), front(i - beat, TURN * beat));
  stops.push(
    front(0, leave - MOVE),
    [leave, `${FLOWN};opacity:1`],
    [leave + 0.01, `${FLOWN};opacity:0`],
    [back - 0.01, `${FLOWN};opacity:0`],
    [back, `${FLOWN};opacity:1`],
    front(i, back + MOVE)
  );
  if (back + MOVE < LOOP - 0.001) stops.push(front(i, LOOP));
  return loop(`card${i}`, stops);
}

function words(i: number, typedIndex: number) {
  const start = TURN * i + 0.05;
  const until = TURN * (i + 1);
  let css = appear(`note${i}`, start + 0.35, { until });
  if (i !== typedIndex) return css + appear(`word${i}`, start, { until });
  const hidden = 'clip-path:inset(0 100% 0 0)';
  const shown = 'clip-path:inset(0 0% 0 0)';
  css += loop(`word${i}`, [
    [0, hidden],
    [start, `${hidden};animation-timing-function:steps(14)`],
    [start + 0.9, shown],
    [until, shown],
    [until + 0.01, hidden],
    [LOOP, hidden],
  ]);
  return css;
}

/** The last card waits at the back and steps up as the deck empties. */
function lastCard() {
  // It starts level with the last tutor card, hidden behind it.
  const stops: Stop[] = [[0, place(TUTORS - 1)]];
  for (let beat = 2; beat <= TUTORS; beat++) {
    stops.push([TURN * beat - MOVE, place(TUTORS - beat + 1)], [TURN * beat, place(TUTORS - beat)]);
  }
  stops.push([RESET, place(0)], [RESET + MOVE, place(TUTORS - 1)], [LOOP, place(TUTORS - 1)]);
  let css = loop('cta', stops) + appear('ask', LAST + 0.05);
  for (let i = 0; i < TUTORS; i++) {
    css += appear(`face${i}`, LAST + 0.3 + i * 0.09, { hidden: 'opacity:0;transform:scale(0.6)', shown: 'opacity:1;transform:scale(1)' });
  }
  return css + appear('way1', LAST + 0.75) + appear('way2', LAST + 0.9);
}

/** One label is gone before the other arrives, and the button pulses once the last card is up. */
function button() {
  // `visibility` keeps the button's spoken name the same as the words on it.
  const on = 'opacity:1;visibility:visible';
  const off = 'opacity:0;visibility:hidden';
  const still = 'transform:scale(1)';
  const big = 'transform:scale(1.04)';
  return (
    loop('before', [[0, on], [LAST, on], [LAST + 0.15, off], [RESET + 0.15, off], [RESET + 0.3, on], [LOOP, on]]) +
    loop('after', [[0, off], [LAST + 0.15, off], [LAST + 0.3, on], [RESET, on], [RESET + 0.15, off], [LOOP, off]]) +
    loop('pulse', [[0, still], [LAST + 0.6, still], [LAST + 0.9, big], [LAST + 1.2, still], [LAST + 1.5, big], [LAST + 1.8, still], [LOOP, still]])
  );
}

/** One bar a tutor, and a wider one for the last card. */
function bars() {
  const empty = 'transform:scaleX(0)';
  const full = 'transform:scaleX(1)';
  let css = '';
  for (let n = 0; n <= TUTORS; n++) {
    const from = TURN * n;
    const to = n === TUTORS ? RESET : from + TURN;
    const stops: Stop[] = [[0, empty], [to, full], [RESET + 0.2, full], [LOOP, empty]];
    if (from) stops.push([from, empty]);
    css += loop(`bar${n}`, stops, 'linear');
  }
  return css;
}

export function deckCss(typedIndex: number) {
  let css = '';
  for (let i = 0; i < TUTORS; i++) css += tutorCard(i) + words(i, typedIndex);
  return (
    css +
    lastCard() +
    button() +
    bars() +
    '@media (prefers-reduced-motion: reduce){' +
    '.wd-root *{animation:none!important}' +
    '.wd-card{opacity:0}' +
    '.wd-before{opacity:0;visibility:hidden}' +
    '}'
  );
}
