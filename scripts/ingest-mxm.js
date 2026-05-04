import axios from 'axios';
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT = resolve(__dirname, '../data/mxm-index.json');
const DOCS_URL = 'https://documentacaointerface.mxm.com.br/api';

mkdirSync(resolve(__dirname, '../data'), { recursive: true });

function makeAbsoluteUrl(base, href) {
  try { return new URL(href, base).href; } catch { return null; }
}

// ─── Resolve $ref recursivamente ────────────────────────────────────────────
function resolveRef(ref, definitions, visited = new Set()) {
  if (!ref || visited.has(ref)) return null;
  visited.add(ref);
  const name = ref.replace('#/definitions/', '');
  return definitions?.[name] || null;
}

// ─── Extrai campos de um schema recursivamente ──────────────────────────────
function extractFields(schema, definitions, depth = 0, visited = new Set()) {
  if (!schema || depth > 5) return [];

  if (schema.$ref) {
    if (visited.has(schema.$ref)) return [{ name: '...', type: '(recursivo)', description: '' }];
    visited = new Set([...visited, schema.$ref]);
    schema = resolveRef(schema.$ref, definitions) || schema;
  }

  const fields = [];

  if (schema.type === 'array' && schema.items) {
    const inner = extractFields(schema.items, definitions, depth, visited);
    return inner.map(f => ({ ...f, name: `[].${f.name}` }));
  }

  const props = schema.properties || {};
  const required = schema.required || [];

  for (const [key, val] of Object.entries(props)) {
    let resolved = val;
    if (val.$ref) {
      resolved = resolveRef(val.$ref, definitions) || val;
    }

    const type = resolved.type || (val.$ref ? val.$ref.replace('#/definitions/', '') : 'object');
    const isRequired = required.includes(key);
    const description = resolved.description || val.description || '';
    const enumValues = resolved.enum || val.enum;
    const example = resolved.example ?? val.example;

    let fieldLine = `${'  '.repeat(depth)}- **${key}** (${type}${isRequired ? ', obrigatório' : ''})`;
    if (description) fieldLine += `: ${description}`;
    if (enumValues) fieldLine += ` [valores: ${enumValues.join(', ')}]`;
    if (example !== undefined) fieldLine += ` [exemplo: ${JSON.stringify(example)}]`;

    fields.push(fieldLine);

    // Recursão para objetos aninhados
    if ((resolved.type === 'object' || resolved.properties) && depth < 4) {
      fields.push(...extractFields(resolved, definitions, depth + 1, visited));
    } else if (resolved.type === 'array' && resolved.items && depth < 4) {
      fields.push(...extractFields(resolved.items, definitions, depth + 1, visited).map(f => `${'  '.repeat(depth + 1)}${f}`));
    }
  }

  return fields;
}

// ─── Formata o requestBody ───────────────────────────────────────────────────
function formatRequestBody(operation, definitions) {
  const bodyParam = (operation.parameters || []).find(p => p.in === 'body');
  if (!bodyParam) return null;

  const schema = bodyParam.schema;
  if (!schema) return null;

  const fields = extractFields(schema, definitions);
  if (!fields.length) return null;

  return `**Request Body (${bodyParam.name || 'body'}):**\n${fields.join('\n')}`;
}

// ─── Formata os parâmetros de query/path/header ──────────────────────────────
function formatParameters(operation) {
  const params = (operation.parameters || []).filter(p => p.in !== 'body');
  if (!params.length) return null;

  const lines = params.map(p => {
    let line = `- **${p.name}** (${p.in}, ${p.type || 'string'}${p.required ? ', obrigatório' : ''})`;
    if (p.description) line += `: ${p.description}`;
    if (p.enum) line += ` [valores: ${p.enum.join(', ')}]`;
    if (p.default !== undefined) line += ` [padrão: ${p.default}]`;
    return line;
  });

  return `**Parâmetros:**\n${lines.join('\n')}`;
}

// ─── Formata as responses ────────────────────────────────────────────────────
function formatResponses(operation, definitions) {
  const responses = operation.responses || {};
  const lines = [];

  for (const [code, resp] of Object.entries(responses)) {
    const description = resp.description || '';
    lines.push(`- **${code}**: ${description}`);

    if (resp.schema) {
      const fields = extractFields(resp.schema, definitions, 1);
      if (fields.length) {
        lines.push(...fields.slice(0, 20)); // limita para não explodir o chunk
      }
    }
  }

  return lines.length ? `**Responses:**\n${lines.join('\n')}` : null;
}

// ─── Descobre URL do Swagger via Playwright ──────────────────────────────────
async function discoverSwaggerUrlWithPlaywright() {
  console.log('[mxm] Abrindo documentação para descobrir o Swagger...');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.goto(DOCS_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(8000);

    const result = await page.evaluate(() => {
      const candidates = [...document.querySelectorAll('a[href]')]
        .map(a => ({
          text: (a.textContent || '').trim(),
          href: a.getAttribute('href') || '',
        }))
        .filter(a =>
          a.href && (
            a.href.toLowerCase().includes('swagger.json') ||
            a.href.toLowerCase().includes('openapi') ||
            (a.text || '').toLowerCase().includes('download')
          )
        );
      return { pageUrl: location.href, candidates };
    });

    await browser.close();
    console.log(`[mxm] ${result.candidates.length} links candidatos encontrados`);

    for (const c of result.candidates) {
      if (c.href.toLowerCase().includes('swagger.json')) {
        const abs = makeAbsoluteUrl(result.pageUrl, c.href);
        if (abs) return abs;
      }
    }
    for (const c of result.candidates) {
      const abs = makeAbsoluteUrl(result.pageUrl, c.href);
      if (abs) return abs;
    }
    return null;
  } catch (err) {
    await browser.close();
    throw err;
  }
}

async function downloadSwagger(swaggerUrl) {
  console.log(`[mxm] Tentando baixar: ${swaggerUrl}`);
  const response = await axios.get(swaggerUrl, {
    timeout: 30000,
    headers: { Accept: 'application/json,text/plain,*/*', 'User-Agent': 'Mozilla/5.0' },
  });
  return response.data;
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
async function main() {
  console.log('=== Iniciando ingestão da MXM via Swagger (modo enriquecido) ===');

  const discoveredUrl = await discoverSwaggerUrlWithPlaywright();

  const candidateUrls = [
    discoveredUrl,
    'https://documentacaointerface.mxm.com.br/Padrao/swagger.json',
    'https://documentacaointerface.mxm.com.br/api/Padrao/swagger.json',
  ].filter(Boolean);

  let swagger = null;
  let swaggerUrlUsed = null;

  for (const candidate of candidateUrls) {
    try {
      swagger = await downloadSwagger(candidate);
      swaggerUrlUsed = candidate;
      break;
    } catch (err) {
      console.log(`[mxm] Falhou: ${candidate} -> ${err.message}`);
    }
  }

  if (!swagger) throw new Error('Não foi possível baixar o Swagger/OpenAPI da MXM');

  console.log(`[mxm] Swagger carregado de: ${swaggerUrlUsed}`);
  console.log(`[mxm] Título: ${swagger.info?.title || 'sem título'}`);
  console.log(`[mxm] Versão: ${swagger.info?.version || 'sem versão'}`);
  console.log(`[mxm] Definitions: ${Object.keys(swagger.definitions || {}).length}`);

  const definitions = swagger.definitions || {};
  const chunks = [];

  // Chunk de introdução
  chunks.push({
    id: 'mxm-intro',
    vendor: 'mxm',
    title: swagger.info?.title || 'API MXM WebManager',
    description: swagger.info?.description || 'Documentação geral da API MXM',
    content: [
      `# ${swagger.info?.title || 'API MXM WebManager'}`,
      swagger.info?.description || '',
      `Versão: ${swagger.info?.version || ''}`,
      `Contato: ${swagger.info?.contact?.email || ''}`,
      `Swagger URL: ${swaggerUrlUsed}`,
      `Base URL: ${swagger.host ? `https://${swagger.host}${swagger.basePath || ''}` : ''}`,
    ].filter(Boolean).join('\n\n'),
    url: DOCS_URL,
    endpoints: [],
  });

  // Agrupa por tag
  const byTag = {};

  for (const [path, methods] of Object.entries(swagger.paths || {})) {
    for (const [method, operation] of Object.entries(methods || {})) {
      if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) continue;

      const tags = operation.tags || ['Sem categoria'];
      for (const tag of tags) {
        if (!byTag[tag]) byTag[tag] = [];
        byTag[tag].push({ method: method.toUpperCase(), path, operation });
      }
    }
  }

  console.log(`[mxm] ${Object.keys(byTag).length} categorias encontradas`);

  for (const [tag, ops] of Object.entries(byTag)) {
    const endpoints = ops.map(op => `${op.method} ${op.path}`);

    const details = ops.map(({ method, path, operation }) => {
      const parts = [];

      parts.push(`### ${method} ${path}`);

      if (operation.summary) parts.push(operation.summary);
      if (operation.description) parts.push(operation.description);
      if (operation.operationId) parts.push(`operationId: ${operation.operationId}`);

      // Parâmetros de query/path/header
      const params = formatParameters(operation);
      if (params) parts.push(params);

      // Request body
      const body = formatRequestBody(operation, definitions);
      if (body) parts.push(body);

      // Responses
      const responses = formatResponses(operation, definitions);
      if (responses) parts.push(responses);

      return parts.join('\n\n');
    }).join('\n\n---\n\n');

    chunks.push({
      id: `mxm-${chunks.length}`,
      vendor: 'mxm',
      title: tag,
      description: `Endpoints da categoria ${tag}`,
      content: `# ${tag}\n\n${details}`,
      url: DOCS_URL,
      endpoints,
    });
  }

  writeFileSync(OUTPUT, JSON.stringify(chunks, null, 2), 'utf-8');

  console.log('\n✅ Ingestão MXM concluída!');
  console.log(`   Total de chunks: ${chunks.length}`);
  console.log(`   Chunks com endpoints: ${chunks.filter(c => c.endpoints.length > 0).length}`);
  console.log(`   Arquivo salvo em: ${OUTPUT}`);

  console.log('\nPrimeiras 10 categorias:');
  for (const chunk of chunks.slice(1, 11)) {
    console.log(`  - ${chunk.title} (${chunk.endpoints.length} endpoints)`);
  }
}

main().catch(err => {
  console.error('❌ Erro na ingestão MXM:', err.message);
  process.exit(1);
});