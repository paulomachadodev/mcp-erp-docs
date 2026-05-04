function normalize(text) {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

export function searchIndex(index, query, limit = 5) {
  const q = normalize(query);
  const terms = q.split(/\s+/).filter(Boolean);

  const scored = index.map((item) => {
    const haystack = normalize([
      item.title,
      item.section,
      item.content,
      item.url
    ].join(' '));

    let score = 0;

    for (const term of terms) {
      if (haystack.includes(term)) score += 1;
      if (normalize(item.title).includes(term)) score += 2;
    }

    return { ...item, score };
  });

  return scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}