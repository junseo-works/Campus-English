// Lowercase, hyphen -> space, drop punctuation, collapse spaces. "first-year" == "first year".
function normalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[-‐–—]/g, ' ')
    .replace(/\p{P}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Single grading entry point. Week 3: for 'translate', ask Claude when no listed answer matches.
// Choice-based answers are exact strings from `choices`, so normalizing them is harmless.
function grade(question, userAnswer) {
  const accepted = [question.answer, ...JSON.parse(question.accepted_answers || '[]')];
  const given = normalize(userAnswer);
  return given !== '' && accepted.some((a) => normalize(a) === given);
}

module.exports = { grade, normalize };
