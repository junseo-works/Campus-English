const app = document.getElementById('app');

// Builds DOM with textContent only: never use innerHTML for question text.
// `style` takes an object and goes through CSSOM, which the CSP allows (inline style attributes are blocked).
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// Icons from the mockups (docs/design/*.dc.html); speaker is ours, in the same line style.
const ICONS = {
  home: [1.8, ['path', { d: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' }]],
  review: [1.8, ['path', { d: 'M21 12a9 9 0 1 1-2.6-6.4L21 8' }], ['path', { d: 'M21 3v5h-5' }]],
  stats: [1.8, ['path', { d: 'M5 20V11M12 20V4M19 20v-6' }]],
  settings: [1.8, ['path', { d: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1' }],
    ['circle', { cx: 15, cy: 6, r: 2 }], ['circle', { cx: 9, cy: 12, r: 2 }], ['circle', { cx: 17, cy: 18, r: 2 }]],
  check: [2.4, ['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  play: [0, ['path', { d: 'M8 5.5v13l10.5-6.5z' }]],
  lock: [2, ['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }]],
  flame: [2, ['path', { d: 'M12 3c.8 3.2 5 5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.6 2-4.6.2 1.6 1 2.4 2 2.6-.4-3 .2-5.6 1-8z' }]],
  close: [2, ['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  wrong: [2.6, ['path', { d: 'M7 7l10 10M17 7L7 17' }]],
  calendar: [1.8, ['rect', { x: 4, y: 5, width: 16, height: 15, rx: 2 }], ['path', { d: 'M4 10h16M9 3v4M15 3v4' }]],
  speaker: [1.8, ['path', { d: 'M4 9v6h4l5 4V5L8 9H4z' }], ['path', { d: 'M16.5 8.5a5 5 0 0 1 0 7' }], ['path', { d: 'M19 6a8.5 8.5 0 0 1 0 12' }]],
};

function icon(name, size) {
  const [strokeWidth, ...shapes] = ICONS[name];
  const paint = strokeWidth
    ? { fill: 'none', stroke: 'currentColor', 'stroke-width': strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    : { fill: 'currentColor' };
  return svg('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', ...paint },
    ...shapes.map(([tag, attrs]) => svg(tag, attrs)));
}

function show(screenClass, ...nodes) {
  document.body.className = screenClass;
  app.replaceChildren(...nodes);
  app.querySelector('[autofocus]')?.focus();
}

function speak(text) {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = 0.9;
  speechSynthesis.speak(u);
}

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5); // 'YYYY-MM-DD' parses as UTC: exact days
const localDay = (day) => new Date(`${day}T00:00:00`);
const WEEKDAY = '일월화수목금토';

// ---------- Home ----------
const MENU = [['home', '홈'], ['review', '복습'], ['stats', '통계'], ['settings', '설정']];

function menuItem(key, label, s) {
  if (key === 'home') return h('button', { class: 'menu-item', 'aria-current': 'page', onclick: showHome }, icon(key, 20), label);
  if (key === 'review') {
    return s.reviewDue > 0
      ? h('button', { class: 'menu-item', onclick: startReview }, icon(key, 20), label,
        h('span', { class: 'menu-badge' }, h('span', { class: 'sr-only' }, '오늘 '), `${s.reviewDue}`, h('span', { class: 'sr-only' }, '문제')))
      : h('button', { class: 'menu-item', disabled: true, title: '오늘 복습할 문제가 없어요' }, icon(key, 20), label);
  }
  return h('button', { class: 'menu-item', disabled: true, title: '준비 중' }, icon(key, 20), label);
}

function sidebar(s) {
  return h('nav', { class: 'sidebar', 'aria-label': '주 메뉴' },
    h('div', { class: 'logo' }, h('div', { class: 'logo-mark', 'aria-hidden': 'true' }, 'CE'), h('div', { class: 'logo-name' }, '캠퍼스 잉글리시')),
    h('div', { class: 'menu' }, MENU.map(([key, label]) => menuItem(key, label, s))),
  );
}

// Zigzag path. Centers alternate between x=110 and x=220, one row every 156px (geometry from home.dc.html).
const PATH_W = 480;
const ROW = 156;
function lessonPath(lessons, currentId, unitNo) {
  // The row after the current lesson drops further so the dotted line clears the lesson card.
  let cy = 48 - ROW;
  const nodes = lessons.map((l, i) => {
    const state = l.done ? 'done' : l.id === currentId ? 'current' : 'locked';
    cy += ROW + (lessons[i - 1]?.id === currentId ? 60 : 0);
    return { l, state, cx: i % 2 ? 220 : 110, cy, r: state === 'current' ? 46 : 36 };
  });
  const height = nodes.at(-1).cy + nodes.at(-1).r + 16;
  const at = (x, y) => ({ left: `${x}px`, top: `${y}px` });

  const lines = svg('svg', { class: 'path-lines', width: PATH_W, height, viewBox: `0 0 ${PATH_W} ${height}`, 'aria-hidden': 'true' },
    ...nodes.slice(1).map((b, i) => {
      const a = nodes[i];
      const y1 = a.cy + a.r;
      const y2 = b.cy - b.r;
      return svg('path', { d: `M${a.cx} ${y1} C${a.cx} ${y1 + 46} ${b.cx} ${y2 - 40} ${b.cx} ${y2}` });
    }));

  const parts = nodes.flatMap(({ l, state, cx, cy, r }, i) => {
    const name = `레슨 ${l.no} · ${l.title}`;
    const circle = at(cx - r, cy - r);
    if (state === 'done') {
      return [
        h('button', { class: 'node node-done', style: circle, 'aria-label': `${name} 다시 풀기`, onclick: () => startLesson(l) }, icon('check', 30)),
        h('div', { class: 'node-label', style: at(cx + r + 24, cy - 24) },
          h('p', { class: 'node-title' }, name),
          h('p', { class: 'node-sub' }, l.lastAccuracy == null ? '완료' : `완료 · 정답률 ${l.lastAccuracy}%`)),
      ];
    }
    if (state === 'current') {
      return [
        h('div', { class: 'node node-current', style: circle, 'aria-hidden': 'true' }, icon('play', 34)),
        h('div', { class: 'node-card', style: at(cx + r + 24, cy - 64) },
          h('p', { class: 'node-card-eyebrow' }, `레슨 ${l.no} · 지금 할 차례`),
          h('p', { class: 'node-card-title' }, l.title),
          h('p', { class: 'node-sub' }, `문제 ${l.questionCount}개 · 약 ${Math.max(1, Math.round(l.questionCount * 0.6))}분`),
          h('button', { class: 'btn btn-primary btn-small', onclick: () => startLesson(l) }, '시작하기')),
      ];
    }
    return [
      h('div', { class: 'node node-locked', style: circle, 'aria-hidden': 'true' }, icon('lock', 26)),
      h('div', { class: 'node-label', style: at(cx + r + 24, cy - 24) },
        h('p', { class: 'node-title quiet' }, `레슨 ${l.no} · 잠김`),
        h('p', { class: 'node-sub' }, i === 0 && unitNo > 1 ? `유닛 ${unitNo - 1} 완료 후 열려요` : '앞 레슨을 끝내면 열려요')),
    ];
  });

  return h('div', { class: 'path', style: { height: `${height}px` } }, lines, ...parts);
}

function unitSection(u, currentId) {
  const done = u.lessons.filter((l) => l.done).length;
  return h('div', { class: 'unit' },
    h('div', { class: 'unit-banner' },
      h('div', {},
        h('p', { class: 'unit-eyebrow' }, `유닛 ${u.no}`),
        h('h2', { class: 'unit-title' }, u.title),
        h('p', { class: 'unit-desc' }, u.lessons.map((l) => l.title).join(', '))),
      h('div', { class: 'unit-badge' }, `레슨 ${done} / ${u.lessons.length} 완료`)),
    lessonPath(u.lessons, currentId, u.no),
  );
}

function streakCard(s) {
  return h('section', { class: 'card', 'aria-label': '연속 학습일' },
    h('div', { class: 'card-head' },
      h('div', { class: 'icon-box' }, icon('flame', 22)),
      h('div', {}, h('p', { class: 'card-label' }, '연속 학습일'), h('p', { class: 'card-number' }, `${s.streak}일`))),
    h('div', { class: 'week' }, s.week.map(({ day, studied }, i) => {
      const label = i === 6 ? '오늘' : WEEKDAY[localDay(day).getDay()];
      return h('div', {},
        h('div', { class: `week-cell${studied ? ' on' : ''}`, 'aria-hidden': 'true' }),
        h('p', { class: i === 6 ? 'week-day today' : 'week-day' }, label,
          h('span', { class: 'sr-only' }, studied ? ' 공부함' : ' 안 함')));
    })),
  );
}

function goalCard(s) {
  const pct = Math.min(100, Math.round((s.todayMinutes / s.dailyGoalMinutes) * 100));
  const left = s.dailyGoalMinutes - s.todayMinutes;
  return h('section', { class: 'card', 'aria-label': '오늘 목표' },
    h('div', { class: 'card-row' },
      h('p', { class: 'card-label' }, '오늘 목표'),
      h('p', { class: 'card-xp' }, `오늘 ${s.todayXp} XP`)),
    h('p', { class: 'card-number small' }, `${s.todayMinutes}분 `, h('span', { class: 'card-of' }, `/ ${s.dailyGoalMinutes}분`)),
    h('div', { class: 'bar', role: 'progressbar', 'aria-label': '오늘 목표 진행률', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
      h('div', { class: 'bar-fill', style: { width: `${pct}%` } })),
    h('p', { class: 'card-label' }, left > 0 ? `${left}분 더 하면 오늘 목표 달성` : '오늘 목표 달성!'),
  );
}

const monthDay = (day) => localDay(day).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });

function reviewCard(s) {
  const rule = h('p', { class: 'card-label' }, '틀린 문제는 1일, 3일, 7일 뒤에 다시 나와요.');
  if (s.reviewDue > 0) {
    return h('section', { class: 'card', 'aria-label': '복습' },
      h('p', { class: 'card-label' }, '오늘 복습'),
      h('p', { class: 'card-number small' }, `${s.reviewDue}문제`),
      h('button', { class: 'btn btn-primary btn-small', onclick: startReview }, '복습 시작하기'),
      rule);
  }
  const n = s.nextReview;
  const gap = n && daysBetween(s.today, n.day);
  return h('section', { class: 'card', 'aria-label': '복습' },
    h('p', { class: 'card-label' }, '다음 복습'),
    h('p', { class: 'card-number small' }, n ? `${monthDay(n.day)} · ${n.count}문제` : '없음'),
    n && h('p', { class: 'card-xp' }, gap === 1 ? '내일' : `${gap}일 뒤`),
    rule);
}

async function showHome() {
  const [units, s] = await Promise.all([window.api.getPath(), window.api.getStats()]);
  const current = units.flatMap((u) => u.lessons).find((l) => l.unlocked && !l.done);
  show('ground',
    h('div', { class: 'shell' },
      sidebar(s),
      h('main', { class: 'home' },
        h('header', {},
          h('p', { class: 'date' }, localDay(s.today).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }),
            s.testDate && h('span', { class: 'test-date' }, '테스트 날짜')),
          h('h1', { class: 'title' }, `오늘도 ${s.dailyGoalMinutes}분만 해볼까요?`)),
        h('div', { class: 'home-body' },
          h('section', { class: 'home-path', 'aria-label': '학습 경로' }, units.map((u) => unitSection(u, current?.id))),
          h('aside', { class: 'cards' }, streakCard(s), goalCard(s), reviewCard(s)))),
    ),
  );
}

// ---------- Lesson ----------
async function startLesson(lesson) {
  const questions = await window.api.getLessonQuestions(lesson.id);
  if (questions.length === 0) return showHome(); // every question reported
  // queue: wrong questions go back to the end until answered correctly.
  // correct counts first-try answers only, so XP and accuracy reflect the first attempt.
  showQuestion(newRun('lesson', questions, lesson));
}

function newRun(mode, questions, lesson = null) {
  return {
    mode, lesson, queue: [...questions], total: questions.length, passed: 0, correct: 0, missed: new Set(), started: Date.now(),
    schedule: { next: 0, done: 0, reset: 0 }, // review only: what the first tries did to the review schedule
  };
}

// Review uses the lesson screen as is; the main process picks what is due today (local date).
async function startReview() {
  const questions = await window.api.getReviewQuestions();
  if (questions.length === 0) return showHome();
  showQuestion(newRun('review', questions));
}

function answerInput(q, setAnswer, submit) {
  if (q.type === 'meaning' || q.type === 'fill_blank') {
    const buttons = q.choices.map((c) => h('button', {
      class: 'chip choice',
      'aria-pressed': 'false',
      onclick: (e) => {
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
        setAnswer(c);
      },
    }, c));
    return h('div', { class: 'choices', lang: q.type === 'meaning' ? 'ko' : 'en' }, buttons);
  }
  if (q.type === 'word_order') {
    // Each word keeps a slot in the bank; a used word leaves a grey placeholder of the same size (lesson.dc.html).
    const line = h('div', { class: 'answer-line', 'aria-label': '내 답', lang: 'en' });
    const update = () => setAnswer([...line.children].map((b) => b.textContent).join(' '));
    const bank = h('div', { class: 'bank', lang: 'en' }, q.choices.map((word) => {
      const slot = h('span', { class: 'slot' });
      const chip = h('button', {
        class: 'chip',
        onclick: () => {
          if (chip.parentElement === slot) {
            line.append(chip);
            slot.append(h('span', { class: 'slot-ghost', 'aria-hidden': 'true' }, word));
          } else {
            slot.replaceChildren(chip);
          }
          update();
        },
      }, word);
      slot.append(chip);
      return slot;
    }));
    return h('div', { class: 'word-order' }, line, bank);
  }
  // dictation / translate: free text, Enter submits
  return h('input', {
    type: 'text', class: 'text-answer', autofocus: true, spellcheck: 'false', lang: 'en',
    'aria-label': q.type === 'dictation' ? '들은 문장' : '영어 번역',
    placeholder: '영어로 입력하세요',
    oninput: (e) => setAnswer(e.target.value),
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) submit(); },
  });
}

const TYPE = {
  meaning: ['뜻 고르기', '알맞은 뜻을 고르세요'],
  word_order: ['단어 배열', '문장을 영어로 배열하세요'],
  fill_blank: ['빈칸 채우기', '빈칸에 들어갈 말을 고르세요'],
  dictation: ['받아쓰기', '듣고 그대로 받아 쓰세요'],
  translate: ['번역', '영어로 번역하세요'],
};

function feedbackBar(r, note, onNext) {
  return [
    h('div', { class: 'feedback-body' },
      h('div', { class: 'feedback-icon' }, icon(r.correct ? 'check' : 'wrong', 20)),
      h('div', { class: 'feedback-text' },
        h('p', { class: 'feedback-title' }, r.correct ? '정답이에요!' : '아쉬워요, 틀렸어요'),
        h('p', { class: 'feedback-answer' }, '정답: ', h('strong', { lang: 'en' }, r.answer)),
        r.explanation && h('p', { class: 'feedback-explain' }, r.explanation),
        note && h('p', { class: 'feedback-note' }, note))),
    h('div', { class: 'feedback-actions' },
      h('button', { class: 'btn btn-feedback', autofocus: true, onclick: onNext }, '계속')),
  ];
}

function showQuestion(run) {
  const q = run.queue[0];
  const [typeName, instruction] = TYPE[q.type];
  let answer = '';
  let checked = false;
  let requeue = false;

  const checkBtn = h('button', { class: 'btn btn-primary', disabled: true }, '확인');
  const barInner = h('div', { class: 'bottom-inner' }, h('div', { class: 'feedback-actions' }, checkBtn));
  const bottom = h('section', { class: 'bottom-bar', 'aria-label': '채점 결과', 'aria-live': 'polite' }, barInner);
  const setAnswer = (a) => { answer = a; checkBtn.disabled = !answer.trim(); };

  const next = () => {
    run.queue.shift();
    if (requeue) run.queue.push(q);
    if (run.queue.length) showQuestion(run);
    else finish(run);
  };

  const submit = async () => {
    if (checked || !answer.trim()) return;
    checked = true;
    const retried = run.missed.has(q.id);
    // retry: the schedule follows the first try only, so the second showing must not move it.
    const r = await window.api.submitAnswer(q.id, answer, { mode: run.mode, retry: retried });
    if (r.schedule) run.schedule[r.schedule]++;
    if (!r.correct) run.missed.add(q.id);
    if (r.correct && !retried) run.correct++;
    // Translation has many correct wordings and only listed ones are accepted, so a second miss shows the answer and moves on.
    requeue = !r.correct && !(q.type === 'translate' && retried);
    if (!requeue) run.passed++;
    app.querySelector('.question').inert = true;
    const where = run.mode === 'review' ? '복습' : '레슨';
    const note = r.correct ? null : requeue ? `↻ 이 문제는 ${where} 끝에 다시 나와요.` : '정답을 확인하고 다음으로 넘어가요.';
    bottom.className = `bottom-bar feedback ${r.correct ? 'right' : 'wrong'}`;
    barInner.replaceChildren(...feedbackBar(r, note, next));
    barInner.querySelector('[autofocus]').focus();
  };
  checkBtn.addEventListener('click', submit);

  const pct = Math.round((run.passed / run.total) * 100);
  show('plain',
    h('div', { class: 'lesson' },
      h('header', { class: 'lesson-header' },
        h('button', { class: 'icon-btn', 'aria-label': run.mode === 'review' ? '복습 닫기' : '레슨 닫기', onclick: showHome }, icon('close', 22)),
        h('div', { class: 'bar lesson-bar', role: 'progressbar', 'aria-label': '진행률', 'aria-valuemin': 0, 'aria-valuemax': run.total, 'aria-valuenow': run.passed },
          h('div', { class: 'bar-fill', style: { width: `${pct}%` } })),
        h('p', { class: 'lesson-count' }, `${run.passed} / ${run.total}`)),
      h('main', { class: 'lesson-main question' },
        h('div', { class: 'type-row' },
          h('span', { class: 'type-chip' }, typeName),
          h('span', { class: 'type-instruction' }, instruction),
          run.missed.has(q.id) && h('span', { class: 'retry-tag' }, '↻ 틀렸던 문제예요')),
        q.speak
          ? h('button', { class: 'listen', onclick: () => speak(q.speak) }, icon('speaker', 28), '다시 듣기')
          : h('h1', { class: 'prompt', lang: q.type === 'translate' || q.type === 'word_order' ? 'ko' : 'en' }, q.prompt),
        answerInput(q, setAnswer, submit)),
      bottom,
    ),
  );
  if (q.speak) speak(q.speak);
}

async function finish(run) {
  const durationSec = (Date.now() - run.started) / 1000;
  const { total, correct, lesson } = run;
  const result = { correctCount: correct, totalCount: total, durationSec };
  const review = run.mode === 'review';
  const s = review ? await window.api.finishReview(result) : await window.api.finishLesson(lesson.id, result);
  let nextLesson = null;
  if (!review) {
    const lessons = (await window.api.getPath()).flatMap((u) => u.lessons);
    nextLesson = lessons[lessons.findIndex((l) => l.id === lesson.id) + 1];
  }
  const stat = (label, value, sub, cls = '') => h('div', { class: `stat ${cls}` },
    h('p', { class: 'stat-label' }, label), h('p', { class: 'stat-value' }, value), h('p', { class: 'stat-label' }, sub));

  show('ground',
    h('div', { class: 'result-wrap' },
      h('main', { class: 'result' },
        h('div', { class: 'result-head' },
          h('div', { class: 'result-icon' }, icon('check', 36)),
          h('h1', {}, review ? '복습 완료!' : '레슨 완료!'),
          h('p', { class: 'quiet' }, review ? `오늘의 복습 · ${total}문제` : `레슨 ${lesson.no} · ${lesson.title}`)),
        h('div', { class: 'stats' },
          stat('획득 XP', `+${s.xp} XP`, `처음에 맞힌 ${correct}문제 × 10`, 'xp'),
          stat('정답률', `${Math.round((correct / total) * 100)}%`, `${total}문제 중 ${correct}개`),
          stat('걸린 시간', `${Math.floor(durationSec / 60)}분 ${Math.floor(durationSec % 60)}초`, `오늘 목표 ${s.dailyGoalMinutes}분 중 ${s.todayMinutes}분`),
          stat('연속 학습일', `${s.streak}일`, '오늘도 기록했어요', 'streak')),
        h('div', { class: 'result-note' }, icon('calendar', 20), review ? reviewNote(run.schedule) : lessonNote(run.missed.size)),
        h('div', { class: 'result-actions' },
          h('button', { class: 'btn btn-secondary', autofocus: !nextLesson, onclick: showHome }, '홈으로'),
          nextLesson && h('button', { class: 'btn btn-primary', autofocus: true, onclick: () => startLesson(nextLesson) }, '다음 레슨'))),
    ),
  );
}

function lessonNote(missed) {
  return missed
    ? h('p', {}, `틀린 ${missed}문제는 `, h('strong', {}, '내일'), ' 복습에 나와요. 다시 맞히면 3일 뒤, 그다음엔 7일 뒤에 한 번 더 나와요.')
    : h('p', {}, '모든 문제를 처음에 맞혔어요. 이 레슨에서 복습할 문제는 없어요.');
}

function reviewNote({ next, done, reset }) {
  const parts = [
    next && `맞힌 ${next}문제는 다음 단계(3일 뒤 또는 7일 뒤)로 넘어갔어요.`,
    done && `${done}문제는 7일 복습까지 맞혀서 복습 목록에서 빠졌어요.`,
    reset && `틀린 ${reset}문제는 처음 단계로 돌아가 내일 다시 나와요.`,
  ].filter(Boolean);
  return h('p', {}, parts.join(' '));
}

showHome();
