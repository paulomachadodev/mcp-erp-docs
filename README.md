# Manual do MCP ERP Docs no VS Code

Este guia explica como configurar e usar o MCP de documentação das APIs **Sienge** e **MXM** diretamente no VS Code.

## Pré-requisitos

Antes de começar, certifique-se de ter instalado:

- [Node.js](https://nodejs.org/) — versão 18 ou superior
- [VS Code](https://code.visualstudio.com/)
- Extensão **GitHub Copilot** instalada no VS Code

## Passo 1 — Obter o projeto

Abra a pasta do projeto no seu terminal (PowerShell ou Command Prompt).

## Passo 2 — Instalar as dependências do Node.js

Para que o servidor e os scripts de coleta funcionem, você deve instalar os seguintes pacotes. No terminal, dentro da pasta `erp-docs-mcp`, execute:

```bash
# Instala as bibliotecas base (SDK, Automação e Busca)
npm install @modelcontextprotocol/sdk zod axios cheerio playwright

# Instala o suporte para ler arquivos YAML (Essencial para o Sienge)
npm install js-yaml
```

## Passo 3 — Instalar o Chromium do Playwright

O indexador do Sienge precisa de um navegador para ler a documentação. Instale o motor necessário com o comando:

```bash
npx playwright install chromium
```

## Passo 4 — Gerar os índices de documentação

Agora, vamos baixar e organizar a documentação oficial dos ERPs. Execute os comandos abaixo:

```bash
node scripts/ingest-sienge.js
node scripts/ingest-mxm.js
```

### Resultados esperados:

**Sienge:**
```text
✅ Ingestão concluída!
Total de chunks: 108
Chunks com endpoints: 107
```

**MXM:**
```text
✅ Ingestão MXM concluída!
Total de chunks: 58
Chunks com endpoints: 57
```

## Passo 5 — Configurar o MCP no VS Code

Agora vamos cadastrar o servidor para que o Copilot consiga acessá-lo.

### 5.1 — Abrir a configuração
1. No VS Code, pressione `Ctrl + Shift + P`
2. Digite e selecione: `MCP: Open User Configuration`

### 5.2 — Adicionar o servidor
Adicione o bloco abaixo dentro da chave `"mcpServers"` (ou `"servers"` dependendo da sua versão):

```json
"erp-docs-mcp": {
  "command": "node",
  "args": [
    "C:/Caminho/Para/Seu/Projeto/erp-docs-mcp/src/server.js"
  ],
  "type": "stdio"
}
```

> **Importante:** Substitua o caminho acima pelo caminho real do arquivo na sua máquina. Use barras normais `/` para evitar erros no Windows.

### 5.3 — Recarregar o VS Code
Pressione `Ctrl + Shift + P` e execute: `Developer: Reload Window`.

## Passo 6 — Validar e Usar

1. Abra o **Copilot Chat** (`Ctrl + Alt + I`).
2. Mude para o modo **Agent**.
3. Clique no ícone de ferramentas (🔧).
4. O `erp-docs-mcp` deve aparecer na lista com as seguintes ferramentas:
   - `search_docs`
   - `get_endpoint_detail`
   - `list_endpoints`
   - `list_categories`

### Teste agora:
Pergunte ao Copilot: *"Como criar um título no contas a pagar do Sienge?"* ou *"Como autenticar na API do MXM?"*.

## Problemas comuns

- **Erro de Módulo (MODULE_NOT_FOUND):** Certifique-se de que rodou todos os comandos do Passo 2.
- **MCP não aparece:** Verifique se o caminho no arquivo JSON tem o sufixo `/src/server.js`.
- **Output de Erro:** Vá em `Output` -> Selecione `MCP: erp-docs-mcp` para ver o erro exato caso o servidor não inicie.
