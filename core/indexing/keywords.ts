// core/indexing/keywords.ts
const STOPWORDS = new Set([
  // français
  'le','la','les','un','une','des','de','du','et','en','a','au','aux','est','sont',
  'que','qui','pour','dans','sur','par','avec','sans','ce','cet','cette','ces','il','elle',
  'ils','elles','nous','vous','se','sa','son','ses','plus','ne','pas','ou','mais','donc','car',
  'tout','tous','toute','toutes','comme','etre','avoir','fait','faire','peut','peuvent','aussi',
  'bien','tres','entre','apres','avant','sous','vers','chez','dont','quand','comment','pourquoi',
  'cela','celui','celle','ceux','notre','votre','leur','leurs','autre','autres','meme','memes',
  'encore','deja','alors','ainsi','afin','ici','peu','beaucoup','chaque','plusieurs','quel',
  'quelle','quels','quelles','lui','eux','moi','toi','mon','ton','mes','tes','nos','vos','une',
  'ete','etait','serait','sera','ont','avait','avez','avons','suis','etes','sommes','mais','mais',
  // anglais
  'the','a','an','and','or','of','to','in','on','for','is','are','with','this','that',
  'it','its','as','by','at','from','be','was','were','has','have','had','not','but','all',
  'any','you','your','our','their','they','them','then','than','there','these','those','some',
  'other','only','just','like','more','most','very','much','such','also','into','over','after',
  'before','between','through','about','using','use','used','make','makes','get','gets','one',
  'two','new','now','way','may','each','does','did','been','being','here','same','well','even',
  'still','because','while','where','when','what','how','why','which','who','can','will','would',
  'could','should','without','under','within','since','both','few','many','works','work','working',
  'page','site','read','article','post','blog','click','learn','see','http','https','www','com',
  'org','net','out','off','up','down','if','so','no','yes','my','we','he','she','him','her',
]);

export interface Keyword {
  term: string;
  score: number;
}

export function extractKeywords(text: string, limit = 15): Keyword[] {
  const freq = new Map<string, number>();

  for (const token of tokenize(text)) {
    if (STOPWORDS.has(token) || token.length < 3) continue;
    freq.set(token, (freq.get(token) ?? 0) + 1);
  }

  return [...freq.entries()]
    .map(([term, score]) => ({ term, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // enlève les accents (café → cafe)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}