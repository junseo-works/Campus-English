const app = document.getElementById('app');

// Builds DOM with textContent only: question text will come from Claude in week 3, never use innerHTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

function show(...nodes) {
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

// ---------- Home ----------
async function showHome() {
  const [units, s] = await Promise.all([window.api.getPath(), window.api.getStats()]);
  const goalPct = Math.min(100, Math.round((s.todayMinutes / s.dailyGoalMinutes) * 100));
  show(
    h('section', { class: 'path' },
      units.map((u) => h('div', { class: 'unit' },
        h('h2', {}, u.title),
        h('ol', { class: 'lessons' }, u.lessons.map((l) => h('li', {},
          h('button', {
            class: `lesson ${l.done ? 'done' : ''}`,
            disabled: !l.unlocked,
            onclick: () => startLesson(l),
          }, h('span', { class: 'mark', 'aria-hidden': 'true' }, l.done ? '✓' : l.unlocked ? '▶' : '🔒'),
             `${l.title}${l.unlocked ? '' : ' (잠김)'}`),
        ))),
      ))),
    h('aside', { class: 'today' },
      h('p', { class: 'stat' }, `🔥 연속 학습 ${s.streak}일`),
      h('p', { class: 'stat' }, `⭐ 총 ${s.totalXp} XP (오늘 ${s.todayXp})`),
      h('p', {}, `오늘 목표 ${s.todayMinutes} / ${s.dailyGoalMinutes}분`),
      h('progress', { max: 100, value: goalPct, 'aria-label': '오늘 목표 진행률' }),
      h('p', {}, `복습할 문제 ${s.reviewDue}개`),
    ),
  );
}

// ---------- Lesson ----------
async function startLesson(lesson) {
  const questions = await window.api.getLessonQuestions(lesson.id);
  if (questions.length === 0) return showHome(); // every question reported
  // queue: wrong questions go back to the end until answered correctly.
  // correct counts first-try answers only, so XP and accuracy reflect the first attempt.
  const run = { lesson, queue: [...questions], total: questions.length, passed: 0, correct: 0, missed: new Set(), started: Date.now() };
  showQuestion(run);
}

function answerInput(q, setAnswer, submit) {
  if (q.type === 'meaning' || q.type === 'fill_blank') {
    const buttons = q.choices.map((c) => h('button', {
      class: 'choice',
      'aria-pressed': 'false',
      onclick: (e) => {
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
        setAnswer(c);
      },
    }, c));
    return h('div', { class: 'choices' }, buttons);
  }
  if (q.type === 'word_order') {
    const picked = [];
    const line = h('div', { class: 'blocks answer-line', 'aria-label': '내가 만든 문장' });
    const bank = h('div', { class: 'blocks', 'aria-label': '단어 블록' });
    const move = (btn) => {
      const toLine = btn.parentElement === bank;
      (toLine ? line : bank).append(btn);
      if (toLine) picked.push(btn); else picked.splice(picked.indexOf(btn), 1);
      setAnswer(picked.map((b) => b.textContent).join(' '));
    };
    q.choices.forEach((c) => bank.append(h('button', { class: 'block', onclick: (e) => move(e.currentTarget) }, c)));
    return h('div', {}, line, bank);
  }
  // dictation / translate: free text, Enter submits
  const input = h('input', {
    type: 'text', class: 'text-answer', autofocus: true, spellcheck: 'false',
    'aria-label': q.type === 'dictation' ? '들은 문장' : '영어 번역',
    oninput: (e) => setAnswer(e.target.value),
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) submit(); },
  });
  return input;
}

const TYPE_TITLE = {
  meaning: '알맞은 뜻을 고르세요',
  word_order: '단어를 순서대로 놓아 문장을 만드세요',
  fill_blank: '빈칸에 들어갈 말을 고르세요',
  dictation: '듣고 그대로 받아 쓰세요',
  translate: '영어로 번역하세요',
};

function showQuestion(run) {
  const q = run.queue[0];
  let answer = '';
  let checked = false;
  let requeue = false;

  const checkBtn = h('button', { class: 'primary', disabled: true }, '확인');
  const feedback = h('div', { class: 'feedback', role: 'status', 'aria-live': 'polite' });
  const setAnswer = (a) => { answer = a; checkBtn.disabled = !answer.trim(); };

  const submit = async () => {
    if (checked || !answer.trim()) return;
    checked = true;
    const r = await window.api.submitAnswer(q.id, answer);
    const retried = run.missed.has(q.id);
    if (!r.correct) run.missed.add(q.id);
    if (r.correct && !retried) run.correct++;
    // shortcut: translate is graded against a fixed list, so a second miss moves on; drop this once Claude grades (week 3)
    requeue = !r.correct && !(q.type === 'translate' && retried);
    if (!requeue) run.passed++;
    app.querySelector('.question').inert = true;
    feedback.className = `feedback ${r.correct ? 'right' : 'wrong'}`;
    feedback.replaceChildren(...[
      h('strong', {}, r.correct ? '정답이에요!' : '아쉬워요'),
      !r.correct && h('p', {}, `정답: ${r.answer}`),
      !r.correct && h('p', {}, requeue ? '이 문제는 레슨 끝에 다시 나와요.' : '정답을 확인하고 다음으로 넘어가요.'),
      r.explanation && h('p', {}, r.explanation),
    ].filter(Boolean));
    checkBtn.textContent = '계속';
    checkBtn.onclick = next;
    checkBtn.focus();
  };
  const next = () => {
    run.queue.shift();
    if (requeue) run.queue.push(q);
    if (run.queue.length) showQuestion(run);
    else finish(run);
  };
  checkBtn.onclick = submit;

  show(
    h('section', { class: 'lesson-screen' },
      h('div', { class: 'lesson-top' },
        h('button', { class: 'ghost', onclick: showHome, 'aria-label': '레슨 그만하기' }, '✕'),
        h('progress', { max: run.total, value: run.passed, 'aria-label': '진행률' }),
      ),
      h('div', { class: 'question' },
        run.missed.has(q.id) && h('p', { class: 'retry' }, '↻ 틀렸던 문제예요'),
        h('h2', {}, TYPE_TITLE[q.type]),
        q.speak
          ? h('button', { class: 'speak', onclick: () => speak(q.speak) }, '🔊 다시 듣기')
          : h('p', { class: 'prompt', lang: q.type === 'translate' || q.type === 'word_order' ? 'ko' : 'en' }, q.prompt),
        answerInput(q, setAnswer, submit),
      ),
      feedback,
      checkBtn,
    ),
  );
  if (q.speak) speak(q.speak);
}

async function finish(run) {
  const durationSec = (Date.now() - run.started) / 1000;
  const total = run.total;
  const s = await window.api.finishLesson(run.lesson.id, { correctCount: run.correct, totalCount: total, durationSec });
  const m = Math.floor(durationSec / 60);
  show(
    h('section', { class: 'result' },
      h('h2', {}, '레슨 완료!'),
      h('p', { class: 'stat' }, `⭐ +${s.xp} XP`),
      h('p', {}, `정답률 ${Math.round((run.correct / total) * 100)}% (${run.correct}/${total})`),
      h('p', {}, `걸린 시간 ${m}분 ${Math.floor(durationSec % 60)}초`),
      h('p', { class: 'stat' }, `🔥 연속 학습 ${s.streak}일`),
      h('button', { class: 'primary', autofocus: true, onclick: showHome }, '홈으로'),
    ),
  );
}

showHome();
