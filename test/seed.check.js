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
    // Every correct order (answer and accepted_answers) must use exactly the given blocks.
    const blocks = q.choices.map((c) => c.toLowerCase()).sort().join('|');
    for (const ans of [q.answer, ...(q.accepted_answers ?? [])]) {
      if (ans.toLowerCase().split(' ').sort().join('|') !== blocks) err(`단어 블록 [${q.choices.join(', ')}]이 정답 단어 [${ans}]와 다름`);
    }
  }
  const all = [q.answer, ...(q.accepted_answers ?? [])].map(normalize);
  if (new Set(all).size !== all.length) err('accepted_answers에 정답과 같은(또는 서로 같은) 답이 있음');
  if (q.type === 'dictation' && q.prompt !== q.answer) err('dictation은 prompt와 answer가 같아야 함');
  if (q.type === 'translate' && (q.accepted_answers?.length ?? 0) < MIN_ACCEPTED) {
    err(`translate의 accepted_answers가 ${MIN_ACCEPTED}개 미만 (${q.accepted_answers?.length ?? 0}개)`);
  }
}

// Ids are the sync key (engine.syncSeed): never change or reuse one. A new question gets a new id.
const ID = { unit: /^u\d+$/, lesson: /^u\d+-l\d+$/, question: /^u\d+-l\d+-q\d+$/ };

function checkSeedDir(dir) {
  const errors = [];
  const seen = new Map(); // type + normalized prompt -> location
  const ids = new Map(); // id -> location
  const checkId = (kind, id, at) => {
    if (typeof id !== 'string' || !ID[kind].test(id)) return errors.push(`${at}: id 형식 오류 ${JSON.stringify(id)} (예: ${{ unit: 'u2', lesson: 'u2-l3', question: 'u2-l3-q5' }[kind]})`);
    if (ids.has(id)) errors.push(`${at}: id ${id}가 ${ids.get(id)}와 겹침`);
    else ids.set(id, at);
  };
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
    if (!Number.isInteger(version) || version < 1) errors.push('version.json: version은 1 이상의 정수여야 함');
  } catch (e) {
    errors.push(`version.json: 없거나 읽을 수 없음 (${e.message})`);
  }
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'version.json').sort()) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (e) {
      errors.push(`${file}: JSON 형식 오류 (${e.message})`);
      continue;
    }
    if (!isText(data.unit?.title) || !isText(data.unit?.topic)) errors.push(`${file}: unit.title, unit.topic이 필요함`);
    checkId('unit', data.unit?.id, `${file} 유닛`);
    if (!Array.isArray(data.lessons) || data.lessons.length === 0) {
      errors.push(`${file}: lessons가 비어 있음`);
      continue;
    }
    data.lessons.forEach((lesson, li) => {
      const where = `${file} 레슨 ${li + 1}`;
      if (!isText(lesson.title)) errors.push(`${where}: title이 비어 있음`);
      checkId('lesson', lesson.id, where);
      const qs = Array.isArray(lesson.questions) ? lesson.questions : [];
      if (qs.length !== QUESTIONS_PER_LESSON) errors.push(`${where}: 문제가 ${QUESTIONS_PER_LESSON}개가 아님 (${qs.length}개)`);
      const missing = TYPES.filter((t) => !qs.some((q) => q.type === t));
      if (missing.length) errors.push(`${where}: 빠진 유형 ${missing.join(', ')}`);
      qs.forEach((q, qi) => {
        const at = `${where} 문제 ${qi + 1}`;
        checkQuestion(q, (msg) => errors.push(`${at}: ${msg}`));
        checkId('question', q.id, at);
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
let n = 0;
const q = (type, prompt, answer, extra) => ({ id: `u9-l1-q${++n}`, type, prompt, answer, explanation: '해설', choices: null, ...extra });
fs.writeFileSync(path.join(tmp, 'version.json'), '{ "version": "1" }');
fs.writeFileSync(path.join(tmp, 'bad.json'), JSON.stringify({ unit: { id: 'unit9', title: 'u', topic: 't' }, lessons: [{ id: 'u9-l1', title: 'l', questions: [
  q('meaning', 'major', '전공', { choices: ['과제', '학기'] }),
  q('word_order', '만나서 반가워요.', 'Nice to meet you', { choices: ['Nice', 'to', 'meet'] }),
  q('fill_blank', 'I ___ from ___.', 'am', { choices: ['am', 'is'] }),
  q('dictation', 'Hello.', 'Hello'),
  q('translate', '안녕', 'Hi.', { accepted_answers: ['Hello.'] }),
  q('meaning', 'Major!', '전공', { choices: ['전공', '과제'] }),
  { ...q('meaning', 'minor', '부전공', { choices: ['부전공', '전공'] }), id: 'u9-l1-q1' },
  q('word_order', '어제 아팠어요.', 'I was sick yesterday', { choices: ['sick', 'I', 'yesterday', 'was'], accepted_answers: ['Yesterday I was ill'] }),
  q('translate', '고마워요', 'Thank you.', { accepted_answers: ["Thanks.", 'Thank  you!', 'Thanks a lot.'] }),
] }] }));
fs.writeFileSync(path.join(tmp, 'broken.json'), '{ not json');
const found = checkSeedDir(tmp).join('\n');
for (const expected of ['JSON 형식 오류', '문제가 8개가 아님', '"전공"이 보기에 없음', '단어 블록', '빈칸(___)', 'prompt와 answer가 같아야', 'accepted_answers가 3개 미만 (1개)', '중복 문제',
  'version은 1 이상의 정수', '정답 단어 [Yesterday I was ill]', '정답과 같은', 'id 형식 오류 "unit9"', 'id u9-l1-q1가']) {
  assert(found.includes(expected), `checker missed: ${expected}\n${found}`);
}

const errors = checkSeedDir(path.join(__dirname, '..', 'data', 'seed'));
if (errors.length) throw new Error(`seed check: ${errors.length}개 문제\n  ${errors.join('\n  ')}`);
console.log('seed check: ok');
