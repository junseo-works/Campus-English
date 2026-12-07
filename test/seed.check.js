// Checks every data/seed/*.json file and lists all problems at once (file, lesson, question number).
const fs = require('node:fs');
const path = require('node:path');
const { normalize } = require('../src/grade');

const TYPES = ['meaning', 'word_order', 'fill_blank', 'dictation', 'translate'];
const CHOICE_TYPES = ['meaning', 'word_order', 'fill_blank'];
const QUESTIONS_PER_LESSON = 8;
const MIN_ACCEPTED = 3;

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTextList = (v) => Array.isArray(v) && v.length > 0 && v.every(isText);

function checkQuestion(q, err) {
  if (!TYPES.includes(q.type)) return err(`type이 5종이 아님: ${JSON.stringify(q.type)}`);
  if (!isText(q.prompt)) err('prompt가 비어 있음');
  if (!isText(q.answer)) err('answer가 비어 있음');
  if (!isText(q.explanation)) err('explanation이 비어 있음');
  if (q.accepted_answers !== undefined && !isTextList(q.accepted_answers)) err('accepted_answers는 문자열 배열이어야 함');

  if (CHOICE_TYPES.includes(q.type)) {
    if (!isTextList(q.choices)) return err('choices는 문자열 배열이어야 함');
    if (new Set(q.choices).size !== q.choices.length) err(`choices에 같은 보기가 있음: ${q.choices.join(', ')}`);
  } else if (q.choices !== null) {
    err('dictation/translate의 choices는 null이어야 함');
  }

  if ((q.type === 'meaning' || q.type === 'fill_blank') && !q.choices.includes(q.answer)) err(`정답 "${q.answer}"이 보기에 없음`);
  if (q.type === 'fill_blank' && q.prompt.split('___').length !== 2) err('빈칸(___)이 정확히 하나여야 함');
  if (q.type === 'word_order') {
    const blocks = [...q.choices].sort().join('|');
    const words = q.answer.split(' ').sort().join('|');
    if (blocks !== words) err(`단어 블록 [${q.choices.join(', ')}]이 정답 단어 [${q.answer}]와 다름`);
  }
  if (q.type === 'dictation' && q.prompt !== q.answer) err('dictation은 prompt와 answer가 같아야 함');
  if (q.type === 'translate' && (q.accepted_answers?.length ?? 0) < MIN_ACCEPTED) {
    err(`translate의 accepted_answers가 ${MIN_ACCEPTED}개 미만 (${q.accepted_answers?.length ?? 0}개)`);
  }
}

function checkSeedDir(dir) {
  const errors = [];
  const seen = new Map(); // type + normalized prompt -> location
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (e) {
      errors.push(`${file}: JSON 형식 오류 (${e.message})`);
      continue;
    }
    if (!isText(data.unit?.title) || !isText(data.unit?.topic)) errors.push(`${file}: unit.title, unit.topic이 필요함`);
    if (!Array.isArray(data.lessons) || data.lessons.length === 0) {
      errors.push(`${file}: lessons가 비어 있음`);
      continue;
    }
    data.lessons.forEach((lesson, li) => {
      const where = `${file} 레슨 ${li + 1}`;
      if (!isText(lesson.title)) errors.push(`${where}: title이 비어 있음`);
      const qs = Array.isArray(lesson.questions) ? lesson.questions : [];
      if (qs.length !== QUESTIONS_PER_LESSON) errors.push(`${where}: 문제가 ${QUESTIONS_PER_LESSON}개가 아님 (${qs.length}개)`);
      const missing = TYPES.filter((t) => !qs.some((q) => q.type === t));
      if (missing.length) errors.push(`${where}: 빠진 유형 ${missing.join(', ')}`);
      qs.forEach((q, qi) => {
        const at = `${where} 문제 ${qi + 1}`;
        checkQuestion(q, (msg) => errors.push(`${at}: ${msg}`));
        if (isText(q.prompt)) {
          const key = `${q.type}:${normalize(q.prompt)}`;
          if (seen.has(key)) errors.push(`${at}: 중복 문제 (${seen.get(key)}와 같음)`);
          else seen.set(key, at);
        }
      });
    });
  }
  return errors;
}

// The checker itself: a deliberately broken file must be reported, line by line.
const assert = require('node:assert');
const os = require('node:os');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-'));
const q = (type, prompt, answer, extra) => ({ type, prompt, answer, explanation: '해설', choices: null, ...extra });
fs.writeFileSync(path.join(tmp, 'bad.json'), JSON.stringify({ unit: { title: 'u', topic: 't' }, lessons: [{ title: 'l', questions: [
  q('meaning', 'major', '전공', { choices: ['과제', '학기'] }),
  q('word_order', '만나서 반가워요.', 'Nice to meet you', { choices: ['Nice', 'to', 'meet'] }),
  q('fill_blank', 'I ___ from ___.', 'am', { choices: ['am', 'is'] }),
  q('dictation', 'Hello.', 'Hello'),
  q('translate', '안녕', 'Hi.', { accepted_answers: ['Hello.'] }),
  q('meaning', 'Major!', '전공', { choices: ['전공', '과제'] }),
] }] }));
fs.writeFileSync(path.join(tmp, 'broken.json'), '{ not json');
const found = checkSeedDir(tmp).join('\n');
for (const expected of ['JSON 형식 오류', '문제가 8개가 아님', '"전공"이 보기에 없음', '단어 블록', '빈칸(___)', 'prompt와 answer가 같아야', 'accepted_answers가 3개 미만 (1개)', '중복 문제']) {
  assert(found.includes(expected), `checker missed: ${expected}\n${found}`);
}

const errors = checkSeedDir(path.join(__dirname, '..', 'data', 'seed'));
if (errors.length) throw new Error(`seed check: ${errors.length}개 문제\n  ${errors.join('\n  ')}`);
console.log('seed check: ok');
