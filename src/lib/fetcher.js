import axios from 'axios';

export async function fetchPage(url) {
  try {
    const response = await axios.get(url, {
      timeout: 60000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; erp-docs-mcp/1.0)'
      }
    });

    return response.data;
  } catch (err) {
    console.error(`[fetcher] Erro ao buscar ${url}: ${err.message}`);
    return null;
  }
}