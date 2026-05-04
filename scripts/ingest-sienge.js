import { chromium } from 'playwright';
import axios from 'axios';
import { writeFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT = resolve(__dirname, '../data/sienge-index.json');
const DOCS_URL = 'https://api.sienge.com.br/v1/docs/';
const SWAGGER_BASE = 'https://api.sienge.com.br';

mkdirSync(resolve(__dirname, '../data'), { recursive: true });

// ─── Tenta baixar swagger (JSON ou YAML) ─────────────────────────────────────
async function tryFetchSwagger(url) {
  try {
    const res = await axios.get(url, {
      timeout: 15000,
      headers: { Accept: '*/*', 'User-Agent': 'Mozilla/5.0' },
      responseType: 'text',
    });
    const text = res.data;
    let parsed = null;

    // Tenta JSON
    try { parsed = JSON.parse(text); } catch { }

    // Tenta YAML
    if (!parsed) {
      try { parsed = yaml.load(text); } catch { }
    }

    if (parsed && (parsed.paths || parsed.openapi || parsed.swagger)) return parsed;
  } catch { }
  return null;
}

// ─── Resolve $ref ────────────────────────────────────────────────────────────
function resolveRef(ref, definitions, visited = new Set()) {
  if (!ref || visited.has(ref)) return null;
  visited.add(ref);
  const name = ref.replace('#/definitions/', '').replace('#/components/schemas/', '');
  return definitions?.[name] || null;
}

// ─── Extrai campos de schema recursivamente ──────────────────────────────────
function extractFields(schema, definitions, depth = 0, visited = new Set()) {
  if (!schema || depth > 5) return [];

  if (schema.$ref) {
    if (visited.has(schema.$ref)) return [`${'  '.repeat(depth)}- ... (recursivo)`];
    visited = new Set([...visited, schema.$ref]);
    schema = resolveRef(schema.$ref, definitions) || schema;
  }

  if (schema.type === 'array' && schema.items) {
    return extractFields(schema.items, definitions, depth, visited)
      .map(f => `${'  '.repeat(depth)}[]. ${f.trimStart()}`);
  }

  const fields = [];
  const props = schema.properties || {};
  const required = schema.required || [];

  for (const [key, val] of Object.entries(props)) {
    let resolved = val;
    if (val.$ref) resolved = resolveRef(val.$ref, definitions) || val;

    const type = resolved.type || (val.$ref ? val.$ref.split('/').pop() : 'object');
    const isRequired = required.includes(key);
    const description = resolved.description || val.description || '';
    const enumValues = resolved.enum || val.enum;
    const example = resolved.example ?? val.example;

    let line = `${'  '.repeat(depth)}- **${key}** (${type}${isRequired ? ', obrigatório' : ''})`;
    if (description) line += `: ${description}`;
    if (enumValues) line += ` [valores: ${enumValues.join(', ')}]`;
    if (example !== undefined) line += ` [exemplo: ${JSON.stringify(example)}]`;

    fields.push(line);

    if ((resolved.type === 'object' || resolved.properties) && depth < 4) {
      fields.push(...extractFields(resolved, definitions, depth + 1, visited));
    } else if (resolved.type === 'array' && resolved.items && depth < 4) {
      fields.push(...extractFields(resolved.items, definitions, depth + 1, visited));
    }
  }

  return fields;
}

function formatParameters(operation) {
  const params = (operation.parameters || []).filter(p => p.in !== 'body');
  if (!params.length) return null;
  const lines = params.map(p => {
    let line = `- **${p.name}** (${p.in}, ${p.schema?.type || p.type || 'string'}${p.required ? ', obrigatório' : ''})`;
    if (p.description) line += `: ${p.description}`;
    if (p.schema?.enum || p.enum) line += ` [valores: ${(p.schema?.enum || p.enum).join(', ')}]`;
    if (p.schema?.default !== undefined || p.default !== undefined) line += ` [padrão: ${p.schema?.default ?? p.default}]`;
    return line;
  });
  return `**Parâmetros:**\n${lines.join('\n')}`;
}

function formatRequestBody(operation, definitions) {
  // OpenAPI 2 (Swagger)
  const bodyParam = (operation.parameters || []).find(p => p.in === 'body');
  if (bodyParam?.schema) {
    const fields = extractFields(bodyParam.schema, definitions);
    if (fields.length) return `**Request Body (${bodyParam.name || 'body'}):**\n${fields.join('\n')}`;
  }
  // OpenAPI 3
  const content = operation.requestBody?.content;
  if (content) {
    const schema = content['application/json']?.schema || Object.values(content)[0]?.schema;
    if (schema) {
      const fields = extractFields(schema, definitions);
      if (fields.length) return `**Request Body:**\n${fields.join('\n')}`;
    }
  }
  return null;
}

function formatResponses(operation, definitions) {
  const responses = operation.responses || {};
  const lines = [];
  for (const [code, resp] of Object.entries(responses)) {
    lines.push(`- **${code}**: ${resp.description || ''}`);
    const schema = resp.schema || resp.content?.['application/json']?.schema;
    if (schema) {
      const fields = extractFields(schema, definitions, 1);
      lines.push(...fields.slice(0, 20));
    }
  }
  return lines.length ? `**Responses:**\n${lines.join('\n')}` : null;
}

// ─── Constrói mapa de lookup do OpenAPI ──────────────────────────────────────
function buildOpenApiMap(swagger) {
  if (!swagger) return {};
  const map = {};
  // Suporte OpenAPI 2 e 3
  const definitions = swagger.definitions || swagger.components?.schemas || {};
  for (const [path, methods] of Object.entries(swagger.paths || {})) {
    for (const [method, operation] of Object.entries(methods || {})) {
      if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) continue;
      const key = `${method.toUpperCase()} ${path}`;
      map[key] = { method: method.toUpperCase(), path, operation };
    }
  }
  return map;
}

// ─── Busca operação no mapa com fallback fuzzy ────────────────────────────────
function findOperation(endpoint, openApiMap) {
  if (!endpoint) return null;
  if (openApiMap[endpoint]) return openApiMap[endpoint];

  const parts = endpoint.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(.+)$/i);
  if (!parts) return null;

  const method = parts[1].toUpperCase();
  const path = parts[2].replace(/\/$/, '');

  for (const [, val] of Object.entries(openApiMap)) {
    if (val.method === method && val.path.replace(/\/$/, '') === path) return val;
  }
  // Fallback: só path
  for (const [, val] of Object.entries(openApiMap)) {
    if (val.path.replace(/\/$/, '') === path) return val;
  }
  return null;
}

// ─── Expande sidebar ─────────────────────────────────────────────────────────
async function expandAll(page) {
  console.log('[sienge] Expandindo seções...');
  const sidebarItems = await page.locator(
    'li[class*="sidebar"], [class*="sidebar-item"], [class*="nav-item"]'
  ).all();
  for (const item of sidebarItems) {
    try { await item.click({ timeout: 500 }); await page.waitForTimeout(50); } catch { }
  }
  await page.waitForTimeout(2000);
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
async function main() {
  console.log('=== Iniciando ingestão da Sienge (versão enriquecida) ===\n');

  // 1. Tenta baixar Swagger diretamente (inclui YAML)
  const swaggerCandidates = [
    `${SWAGGER_BASE}/v1/docs/docs/openapi.yaml`,   // ← detectado na rede!
    `${SWAGGER_BASE}/v1/docs/swagger.json`,
    `${SWAGGER_BASE}/v1/swagger.json`,
    `${SWAGGER_BASE}/swagger.json`,
    `${SWAGGER_BASE}/v1/docs/openapi.json`,
    `${SWAGGER_BASE}/v1/api-docs`,
    `${SWAGGER_BASE}/v1/docs/api-docs`,
    `${SWAGGER_BASE}/v1/docs/openapi.yaml`,
    `${SWAGGER_BASE}/v1/openapi.yaml`,
  ];

  let swagger = null;
  for (const url of swaggerCandidates) {
    process.stdout.write(`[sienge] Tentando swagger: ${url} ... `);
    swagger = await tryFetchSwagger(url);
    if (swagger) { console.log('✅'); break; }
    console.log('❌');
  }

  // 2. Abre Playwright e intercepta network para descobrir swagger
  console.log(`\n[sienge] Abrindo ${DOCS_URL}`);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const networkSwaggerUrls = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (
      (url.includes('swagger') || url.includes('openapi') || url.includes('api-docs')) &&
      !networkSwaggerUrls.includes(url)
    ) {
      networkSwaggerUrls.push(url);
    }
  });

  await page.goto(DOCS_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(7000);

  // Tenta swagger descoberto via network
  if (!swagger && networkSwaggerUrls.length > 0) {
    console.log(`[sienge] URLs de swagger detectadas na rede:`);
    for (const url of networkSwaggerUrls) {
      console.log(`  - ${url}`);
      swagger = await tryFetchSwagger(url);
      if (swagger) { console.log(`  ✅ Swagger carregado de: ${url}`); break; }
    }
  }

  if (swagger) {
    const defs = swagger.definitions || swagger.components?.schemas || {};
    console.log(`[sienge] ✅ Swagger carregado!`);
    console.log(`[sienge] Paths: ${Object.keys(swagger.paths || {}).length}`);
    console.log(`[sienge] Definitions/Schemas: ${Object.keys(defs).length}`);
  } else {
    console.log('[sienge] ⚠️  Swagger não encontrado — chunks sem enriquecimento de schema');
  }

  const openApiMap = buildOpenApiMap(swagger);
  const definitions = swagger?.definitions || swagger?.components?.schemas || {};

  await expandAll(page);

  // 3. Extrai chunks via DOM
  const rawChunks = await page.evaluate(() => {
    const clean = (text = '') =>
      text.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();

    const results = [];
    const containers = document.querySelectorAll('.section-container.tag-section-container');

    for (const container of containers) {
      const h2 = container.querySelector('h2.section-header-label');
      const title = clean(h2?.textContent || '').replace(/\s*\(Collapsed\)\s*/gi, '').trim();
      if (!title) continue;

      const descEl = container.querySelector('[class*="section-description"], [class*="description"]');
      const description = clean(descEl?.textContent || '');

      const rawEndpoints = [];
      const endpointEls = container.querySelectorAll(
        '[class*="endpoint"], [class*="operation"], [id*="operation"], [class*="opblock"]'
      );

      for (const epEl of endpointEls) {
        const text = clean(epEl.textContent || '');
        if (text.length > 3 && text.length < 500) rawEndpoints.push(text);
      }

      if (rawEndpoints.length === 0) {
        const allText = clean(container.innerText || container.textContent || '');
        rawEndpoints.push(allText);
      }

      const anchorId = container.getAttribute('aria-labelledby') ||
        container.getAttribute('id') ||
        title.toLowerCase().replace(/\s+/g, '-');

      results.push({
        id: `sienge-${results.length}`,
        vendor: 'sienge',
        title,
        description,
        rawEndpoints,
        url: `https://api.sienge.com.br/v1/docs/#${anchorId}`,
      });
    }

    const introSection = document.querySelector('.introduction-section, [id*="introduction"]');
    const introText = clean(introSection?.innerText || introSection?.textContent || '');

    return [{
      id: 'sienge-intro',
      vendor: 'sienge',
      title: clean(document.querySelector('h1')?.textContent || 'APIs do Sienge Plataforma - V1'),
      description: 'Documentação geral da API Sienge',
      rawEndpoints: [],
      introText: introText.slice(0, 3000),
      url: 'https://api.sienge.com.br/v1/docs/',
    }, ...results];
  });

  await browser.close();
  console.log(`\n[sienge] ${rawChunks.length} chunks extraídos via DOM`);
  console.log('[sienge] Normalizando e enriquecendo...\n');

  const finalChunks = [];

  for (const chunk of rawChunks) {
    if (chunk.id === 'sienge-intro') {
      finalChunks.push({
        id: chunk.id,
        vendor: 'sienge',
        title: chunk.title,
        description: chunk.description,
        content: chunk.introText || chunk.description,
        url: chunk.url,
        endpoints: [],
      });
      continue;
    }

    const normalizedEndpoints = [];
    const seen = new Set();

    for (const raw of chunk.rawEndpoints || []) {
      const methodMatches = [
        ...raw.matchAll(
          /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*\/?(\/(v1|bulk-data\/v1)\/[a-zA-Z0-9\-_{}/.]+)/gi
        ),
      ];

      if (methodMatches.length > 0) {
        for (const m of methodMatches) {
          const normalized = `${m[1].toUpperCase()} ${m[2].startsWith('/') ? m[2] : '/' + m[2]}`;
          if (!seen.has(normalized)) { seen.add(normalized); normalizedEndpoints.push(normalized); }
        }
      } else {
        const compactMatches = [
          ...raw.matchAll(
            /\b(get|post|put|patch|delete|head|options)(\/(?:v1|bulk-data\/v1)\/[a-zA-Z0-9\-_{}/.]+)/gi
          ),
        ];
        for (const m of compactMatches) {
          const normalized = `${m[1].toUpperCase()} ${m[2]}`;
          if (!seen.has(normalized)) { seen.add(normalized); normalizedEndpoints.push(normalized); }
        }
      }
    }

    const contentParts = [`# ${chunk.title}`];
    if (chunk.description) contentParts.push(chunk.description);

    let enrichedCount = 0;
    const endpointList = [];

    for (const endpoint of normalizedEndpoints.slice(0, 60)) {
      endpointList.push(endpoint);
      const opData = findOperation(endpoint, openApiMap);

      if (opData) {
        const { method, path, operation } = opData;
        const parts = [`### ${method} ${path}`];
        if (operation.summary) parts.push(`**${operation.summary}**`);
        if (operation.description) parts.push(operation.description);
        if (operation.operationId) parts.push(`operationId: \`${operation.operationId}\``);

        const params = formatParameters(operation);
        if (params) parts.push(params);
        const body = formatRequestBody(operation, definitions);
        if (body) parts.push(body);
        const responses = formatResponses(operation, definitions);
        if (responses) parts.push(responses);

        contentParts.push(parts.join('\n\n'));
        enrichedCount++;
      } else {
        contentParts.push(`### ${endpoint}`);
      }
    }

    if (normalizedEndpoints.length > 0) {
      console.log(`  ✅ ${chunk.title}: ${normalizedEndpoints.length} endpoints, ${enrichedCount} enriquecidos`);
    } else {
      console.log(`  ⚠️  ${chunk.title}: nenhum endpoint normalizado`);
    }

    finalChunks.push({
      id: chunk.id,
      vendor: 'sienge',
      title: chunk.title,
      description: chunk.description,
      content: contentParts.join('\n\n---\n\n'),
      url: chunk.url,
      endpoints: endpointList,
    });
  }

  const validChunks = finalChunks.filter(c => c.content && c.content.length > 20);

  writeFileSync(OUTPUT, JSON.stringify(validChunks, null, 2), 'utf-8');

  console.log('\n✅ Ingestão concluída!');
  console.log(`   Total de chunks: ${validChunks.length}`);
  console.log(`   Chunks com endpoints: ${validChunks.filter(c => c.endpoints.length > 0).length}`);
  console.log(`   Total de endpoints indexados: ${validChunks.reduce((acc, c) => acc + c.endpoints.length, 0)}`);
  console.log(`   Arquivo salvo em: ${OUTPUT}`);

  console.log('\nPrimeiros 10 chunks:');
  for (const chunk of validChunks.slice(0, 10)) {
    console.log(`  - ${chunk.title} (${chunk.endpoints.length} endpoints)`);
  }
}

main().catch(err => {
  console.error('❌ Erro na ingestão:', err);
  process.exit(1);
});