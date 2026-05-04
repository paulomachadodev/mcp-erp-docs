import { fetchPage } from '../lib/fetcher.js';
import { extractChunks } from '../lib/extractor.js';

// Mapeamento corrigido para apontar diretamente para os arquivos de definição das APIs
const YAML_BASE = 'https://api.sienge.com.br/docs/yaml-files';
const HTML_BASE = 'https://api.sienge.com.br/docs';

const SOURCES = [
  { url: `${HTML_BASE}/general-information.html`, name: 'Geral' },
  { url: `${HTML_BASE}/general-rest.html`, name: 'Sobre APIs REST' },
  { url: `${HTML_BASE}/general-bulk-data.html`, name: 'Sobre APIs Bulk' },
  { url: `${HTML_BASE}/general-hooks.html`, name: 'Sobre WebHooks' },
  { url: `${HTML_BASE}/general-hooks-types.html`, name: 'Tipos de WebHooks' },
  
  // Endpoints Principais (YAMLs)
  { url: `${YAML_BASE}/customers-v1.yaml`, name: 'Clientes' },
  { url: `${YAML_BASE}/cost-center-v1.yaml`, name: 'Centro de Custos' },
  { url: `${YAML_BASE}/enterprise-v1.yaml`, name: 'Empreendimentos' },
  { url: `${YAML_BASE}/company-v1.yaml`, name: 'Empresas' },
  { url: `${YAML_BASE}/creditor-v1.yaml`, name: 'Credores' },
  { url: `${YAML_BASE}/sales-contracts-v1.yaml`, name: 'Contratos de Vendas' },
  { url: `${YAML_BASE}/accounts-receivable-bills-v1.yaml`, name: 'Títulos a Receber' },
  { url: `${YAML_BASE}/accounts-payable-bills-v1.yaml`, name: 'Títulos a Pagar' },
  { url: `${YAML_BASE}/purchase-orders-v1.yaml`, name: 'Pedidos de Compra' },
  { url: `${YAML_BASE}/stock-inventories-v1.yaml`, name: 'Estoque' },
  // Adicione mais conforme sua necessidade seguindo o padrão .yaml
];

export async function crawlSienge() {
  const allChunks = [];
  console.log(`[sienge] Indexando ${SOURCES.length} fontes (HTML e YAML)...`);

  for (const { url, name } of SOURCES) {
    console.log(`[sienge] Lendo: ${name}...`);
    const content = await fetchPage(url);

    if (!content) {
      console.warn(`[sienge] ⚠️ Falha ao acessar: ${name}`);
      continue;
    }

    const chunks = extractChunks(content, url);
    if (chunks.length > 0) {
      console.log(`[sienge] ✅ OK: ${name} (${chunks.length} chunks)`);
      allChunks.push(...chunks);
    }
  }

  return allChunks;
}