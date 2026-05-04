import { load } from 'cheerio';

export function extractChunks(content, sourceUrl) {
  // Se for um YAML, tratamos como um chunk único de alta densidade
  if (sourceUrl.endsWith('.yaml') || sourceUrl.includes('yaml-files')) {
    return [{
      title: sourceUrl.split('/').pop().replace('.yaml', ''),
      content: content, // O YAML bruto é excelente para o contexto da IA
      url: sourceUrl
    }];
  }

  // Se for HTML (páginas gerais), mantemos a lógica anterior melhorada
  const $ = load(content);
  const chunks = [];
  
  // Remove elementos inúteis
  $('script, style, nav, footer, head').remove();

  // Tenta quebrar por headers ou pega o body se for simples
  $('h1, h2, h3').each((i, el) => {
    const title = $(el).text().trim();
    const content = $(el).nextUntil('h1, h2, h3').text().trim();
    
    if (content.length > 20) {
      chunks.push({ title, content, url: sourceUrl });
    }
  });

  // Fallback: se não achou headers mas tem texto no body
  if (chunks.length === 0) {
    const mainText = $('body').text().replace(/\s+/g, ' ').trim();
    if (mainText.length > 100) {
      chunks.push({ title: 'Informação Geral', content: mainText, url: sourceUrl });
    }
  }

  return chunks;
}