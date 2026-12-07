// Contractions are expanded so "I'll" and "I will" grade the same. Only forms with one reading are listed:
// 's is expanded after pronouns and question words only, because "Minjun's" is a possessive, not "Minjun is".
const CONTRACTIONS = [
  [/\bwon't\b/g, 'will not'],
  [/\bcan't\b/g, 'cannot'],
  [/\bcan not\b/g, 'cannot'],
  [/\blet's\b/g, 'let us'],
  [/\b(\w+)n't\b/g, '$1 not'],
  [/\b(it|that|what|where|when|who|how|there|here|he|she)'s\b/g, '$1 is'],
  [/\b(\w+)'m\b/g, '$1 am'],
  [/\b(\w+)'re\b/g, '$1 are'],
  [/\b(\w+)'ve\b/g, '$1 have'],
  [/\b(\w+)'ll\b/g, '$1 will'],
];

// Lowercase, expand contractions, hyphen -> space, drop punctuation, collapse spaces. "first-year" == "first year".
function normalize(text) {
  let s = String(text).toLowerCase().replace(/[‘’`´]/g, "'");
  for (const [pattern, full] of CONTRACTIONS) s = s.replace(pattern, full);
  return s
    .replace(/[-‐–—]/g, ' ')
    .replace(/\p{P}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Single grading entry point: the answer and accepted_answers are the only correct answers.
// Choice-based answers are exact strings from `choices`, so normalizing them is harmless.
function grade(question, userAnswer) {
  const accepted = [question.answer, ...JSON.parse(question.accepted_answers || '[]')];
  const given = normalize(userAnswer);
  return given !== '' && accepted.some((a) => normalize(a) === given);
}

module.exports = { grade, normalize };
