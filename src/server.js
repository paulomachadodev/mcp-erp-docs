import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIENGE_INDEX = path.resolve(__dirname, "../data/sienge-index.json");
const MXM_INDEX = path.resolve(__dirname, "../data/mxm-index.json");

const server = new McpServer({ name: "erp-docs", version: "1.0.0" });

let _docs = null;
function loadDocs() {
  if (_docs) return _docs;
  _docs = [];
  if (fs.existsSync(SIENGE_INDEX)) {
    const d = JSON.parse(fs.readFileSync(SIENGE_INDEX, "utf-8"));
    _docs = _docs.concat(d);
    console.error(`[mcp] Sienge: ${d.length} chunks`);
  }
  if (fs.existsSync(MXM_INDEX)) {
    const d = JSON.parse(fs.readFileSync(MXM_INDEX, "utf-8"));
    _docs = _docs.concat(d);
    console.error(`[mcp] MXM: ${d.length} chunks`);
  }
  console.error(`[mcp] Servidor erp-docs iniciado — Sienge + MXM`);
  return _docs;
}

function score(doc, query) {
  const terms = query.toLowerCase().split(/\s+/);
  let s = 0;
  for (const t of terms) {
    if (doc.title.toLowerCase().includes(t)) s += 10;
    if (doc.description?.toLowerCase().includes(t)) s += 5;
    if (doc.endpoints?.some(e => e.toLowerCase().includes(t))) s += 8;
    if (doc.content?.toLowerCase().includes(t)) s += 2;
  }
  return s;
}

// TOOL 1: search_docs
server.tool(
  "search_docs",
  "Busca na documentação local do Sienge e MXM por módulos, endpoints ou campos. Use para responder perguntas sobre como usar a API, quais campos são obrigatórios, como criar ou consultar recursos.",
  {
    query: z.string().describe("Termo de busca. Ex: 'campos obrigatórios contas a pagar', 'criar cliente', 'POST /v1/bills'"),
    vendor: z.enum(["sienge", "mxm", "all"]).optional().default("all").describe("Filtrar por sistema: 'sienge', 'mxm' ou 'all'"),
  },
  async ({ query, vendor = "all" }) => {
    const docs = loadDocs();
    const pool = vendor === "all" ? docs : docs.filter(d => d.vendor === vendor);
    const top = pool
      .map(d => ({ d, s: score(d, query) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map(x => x.d);

    if (!top.length) return { content: [{ type: "text", text: `Sem resultados para: "${query}"` }] };

    const text = top.map(d =>
      `${"=".repeat(60)}\nSISTEMA: ${d.vendor.toUpperCase()} | MÓDULO: ${d.title}\nURL: ${d.url}\n${"─".repeat(60)}\n${d.content}`
    ).join("\n\n");

    return { content: [{ type: "text", text }] };
  }
);

// TOOL 2: get_endpoint_detail
server.tool(
  "get_endpoint_detail",
  "Retorna a documentação completa de um endpoint específico do Sienge ou MXM, incluindo parâmetros, request body, campos obrigatórios e responses.",
  {
    endpoint: z.string().describe("Endpoint exato ou parcial. Ex: 'GET /v1/enterprises/{enterpriseId}' ou '/v1/bills'"),
    vendor: z.enum(["sienge", "mxm", "all"]).optional().default("all").describe("Filtrar por sistema"),
  },
  async ({ endpoint, vendor = "all" }) => {
    const docs = loadDocs();
    const pool = vendor === "all" ? docs : docs.filter(d => d.vendor === vendor);
    const ep = endpoint.toLowerCase();
    const pathPart = ep.includes(" ") ? ep.split(" ")[1] : ep;
    const match = pool.find(d => d.endpoints?.some(e => e.toLowerCase().includes(pathPart)));
    if (!match) return { content: [{ type: "text", text: `Endpoint não encontrado: "${endpoint}". Use list_endpoints para ver os disponíveis.` }] };
    return {
      content: [{
        type: "text",
        text: `SISTEMA: ${match.vendor.toUpperCase()}\nMÓDULO: ${match.title}\nURL: ${match.url}\n\n${match.content}`
      }]
    };
  }
);

// TOOL 3: list_endpoints
server.tool(
  "list_endpoints",
  "Lista todos os endpoints disponíveis na documentação do Sienge e/ou MXM. Útil para descobrir quais rotas existem em um módulo.",
  {
    vendor: z.enum(["sienge", "mxm", "all"]).optional().default("all").describe("Filtrar por sistema"),
    filter: z.string().optional().describe("Filtro por nome do módulo. Ex: 'contas a pagar', 'clientes'"),
  },
  async ({ vendor = "all", filter }) => {
    const docs = loadDocs();
    let pool = vendor === "all" ? docs : docs.filter(d => d.vendor === vendor);
    if (filter) pool = pool.filter(d => d.title.toLowerCase().includes(filter.toLowerCase()));
    const lines = pool
      .filter(d => d.endpoints?.length)
      .map(d => `[${d.vendor.toUpperCase()}] ${d.title}:\n  ${d.endpoints.join("\n  ")}`);
    return { content: [{ type: "text", text: lines.join("\n\n") || "Nenhum endpoint encontrado." }] };
  }
);

// TOOL 4: list_categories
server.tool(
  "list_categories",
  "Lista todos os módulos/categorias disponíveis na documentação indexada do Sienge e MXM, com a quantidade de endpoints de cada um.",
  {
    vendor: z.enum(["sienge", "mxm", "all"]).optional().default("all").describe("Filtrar por sistema"),
  },
  async ({ vendor = "all" }) => {
    const docs = loadDocs();
    const pool = vendor === "all" ? docs : docs.filter(d => d.vendor === vendor);
    const lines = pool.map(d => `[${d.vendor.toUpperCase()}] ${d.title} — ${d.endpoints?.length || 0} endpoints`);
    return { content: [{ type: "text", text: lines.join("\n") }] };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);