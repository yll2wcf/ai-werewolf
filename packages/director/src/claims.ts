const seat = '(?:[1-9]\\d*|[一二三四五六七八九十]+)\\s*号(?:玩家|位)?';
const claim = new RegExp(
  `我\\s*(?:,?\\s*${seat}\\s*,?\\s*)?(?:(?:才|就|确实|的确)\\s*)?`
  + '(?:(?:的?(?:底牌|身份)\\s*)?是\\s*(?:(?:真(?:正)?|唯一)的?\\s*)?(?:那[个张]\\s*)?预言家'
  + '|(?:这张|的(?:这张)?)\\s*预言家|(?:直接|正式)?(?:起跳|跳)\\s*预言家)'
  + '|本\\s*预言家|预言家牌\\s*(?:就)?在我(?:这(?:里|儿)?|手(?:里|上))', 'g',
);
const conditional = /如果|假如|假设|假定|若|要是|(?:就|哪|即|姑且)算|无论|假装|冒充|(?:说|当)成|不是|不承认|不代表|不(?:会|能|想|要|敢|用|再)\s*$/;
const reported = /(?:说|声称|宣称|自称|喊|讲|表示|觉得|认为|以为|认定|断言|怀疑|问|质疑|指认)(?:过|的是|的原话|的|成)?\s*[:：]?\s*$/;
const hypotheticalEnd = /^(?:吗|么|的话|又怎样|又如何)/;

export function claimsSeer(text: string): boolean {
  const unquoted = text.normalize('NFKC').replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"/g, ' ');
  for (const sentence of unquoted.split(/[。！？!?；;\n]/)) {
    for (const match of sentence.matchAll(claim)) {
      const before = sentence.slice(0, match.index);
      const clauses = before.split(/[,，]/);
      const prefix = clauses.pop() ?? '';
      const previous = clauses.at(-1) ?? '';
      const suffix = sentence.slice(match.index + match[0].length).trimStart();
      if (conditional.test(prefix) || reported.test(prefix) || hypotheticalEnd.test(suffix)) continue;
      if (!prefix.trim() && (reported.test(previous) || conditional.test(previous))) continue;
      return true;
    }
  }
  return false;
}

const wolf = '(?:查杀|(?:验出\\s*)?(?:就|确实)?\\s*是\\s*(?:一[匹头]\\s*)?狼|验出\\s*狼)';
const foundWolf = new RegExp(
  `${seat}\\s*(?:[,，:：]\\s*)?(?:(?:我|昨[晚夜]|验了?|查验|验出|的结果|是|给个?)\\s*){0,5}${wolf}`
  + `|(?:查杀|验出\\s*(?:了\\s*)?狼(?:人)?)\\s*(?:了|是|为|在|[:：-])?\\s*${seat}`,
);

export function reportsWolf(text: string): boolean {
  return foundWolf.test(text.normalize('NFKC'));
}
