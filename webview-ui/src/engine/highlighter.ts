import hljs from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import java from 'highlight.js/lib/languages/java';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import markdown from 'highlight.js/lib/languages/markdown';
import yaml from 'highlight.js/lib/languages/yaml';
import sql from 'highlight.js/lib/languages/sql';

hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('css', css);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('python', python);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('java', java);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('sql', sql);

const CONTROL_KEYWORDS = new Set([
  'import',
  'export',
  'from',
  'as',
  'default',
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'await',
  'yield',
]);

const DECL_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'class',
  'interface',
  'type',
  'enum',
  'namespace',
  'async',
  'new',
  'extends',
  'implements',
  'private',
  'public',
  'protected',
  'readonly',
  'static',
  'abstract',
  'override',
  'declare',
  'typeof',
  'keyof',
  'instanceof',
  'in',
  'of',
  'void',
  'delete',
  'this',
  'super',
]);

const PRIMITIVE_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'void',
  'any',
  'unknown',
  'never',
  'object',
  'bigint',
  'symbol',
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Enhance bare unstyled identifiers and control-flow keywords in highlight.js JS/TS output
 * so tokens match VS Code Dark+/Light+ semantic coloring closely.
 */
function enhanceJsTsHtml(html: string): string {
  const tokenPattern = /(<span\s+class="[^"]*">|<\/span>)/g;
  const parts = html.split(tokenPattern);
  const classStack: string[] = [];
  const out: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) {
      continue;
    }

    if (part.startsWith('<span ')) {
      const clsMatch = /class="([^"]*)"/.exec(part);
      const cls = clsMatch ? clsMatch[1] : '';

      // Promote control-flow keywords (`import`, `return`, `await`, `if`, `for`, `try`, `catch`, `throw`, ...)
      const nextText = parts[i + 1] ?? '';
      if (cls === 'hljs-keyword' && CONTROL_KEYWORDS.has(nextText.trim())) {
        classStack.push('hljs-keyword hljs-control');
        out.push('<span class="hljs-keyword hljs-control">');
      } else {
        classStack.push(cls);
        out.push(part);
      }
      continue;
    }

    if (part === '</span>') {
      classStack.pop();
      out.push(part);
      continue;
    }

    const topClass = classStack[classStack.length - 1] ?? '';

    // Inside template literal `${...}`
    if (topClass === 'hljs-subst') {
      out.push(enhanceTemplateSubstText(part));
      continue;
    }

    // Only enrich unstyled plain text (never touch strings, comments, or already-classified spans)
    if (classStack.length > 0) {
      out.push(part);
      continue;
    }

    out.push(enhancePlainJsTsText(part));
  }

  return out.join('');
}

function enhanceTemplateSubstText(text: string): string {
  const regex = /(\$\{|\}|&[a-zA-Z0-9#]+;|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;
  return text.replace(regex, (token) => {
    if (token === '${' || token === '}') {
      return `<span class="hljs-template-brace">${token}</span>`;
    }
    if (token.startsWith('&')) {
      return token;
    }
    if (CONTROL_KEYWORDS.has(token)) {
      return `<span class="hljs-control">${token}</span>`;
    }
    if (DECL_KEYWORDS.has(token)) {
      return `<span class="hljs-keyword">${token}</span>`;
    }
    return `<span class="hljs-variable">${token}</span>`;
  });
}

function enhancePlainJsTsText(text: string): string {
  // Match HTML entities first so we never break `&lt;`, `&gt;`, `&amp;`, `&#x27;`
  const regex = /(&[a-zA-Z0-9#]+;|\b[A-Za-z_$][A-Za-z0-9_$]*\b|\b\d+(?:\.\d+)?\b)/g;
  let result = '';
  let lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    result += text.slice(lastIndex, match.index);
    const token = match[0];
    const after = text.slice(match.index + token.length);
    lastIndex = match.index + token.length;

    if (token.startsWith('&')) {
      result += token;
      continue;
    }

    if (/^\d/.test(token)) {
      result += `<span class="hljs-number">${token}</span>`;
      continue;
    }

    if (CONTROL_KEYWORDS.has(token)) {
      result += `<span class="hljs-control">${token}</span>`;
      continue;
    }

    if (DECL_KEYWORDS.has(token)) {
      result += `<span class="hljs-keyword">${token}</span>`;
      continue;
    }

    if (PRIMITIVE_TYPES.has(token) && !/^\s*\(/.test(after)) {
      result += `<span class="hljs-built_in">${token}</span>`;
      continue;
    }

    // Method/function declaration or invocation: `run<T>(` or `sleep(`
    if (/^\s*(?:&lt;[^&]*&gt;\s*)?\(/.test(after)) {
      result += `<span class="hljs-title function_">${token}</span>`;
      continue;
    }

    if (/^[A-Z][A-Z0-9_]{2,}$/.test(token)) {
      result += `<span class="hljs-constant">${token}</span>`;
      continue;
    }

    if (/^[A-Z][A-Za-z0-9_]*$/.test(token)) {
      result += `<span class="hljs-type">${token}</span>`;
      continue;
    }

    result += `<span class="hljs-variable">${token}</span>`;
  }

  result += text.slice(lastIndex);
  return result;
}

/**
 * Split multi-line highlight.js HTML into per-line balanced HTML strings,
 * preserving open `<span class="...">` tags across line breaks (block comments, template strings).
 */
function splitHighlightedHtmlIntoLines(html: string, expectedLineCount: number): string[] {
  const result: string[] = [];
  const openTags: string[] = [];
  let currentLine = '';

  const parts = html.split(/(<span\s+class="[^"]*">|<\/span>|\n)/g);

  for (const part of parts) {
    if (!part) {
      continue;
    }

    if (part === '\n') {
      currentLine += '</span>'.repeat(openTags.length);
      result.push(currentLine || '&nbsp;');
      currentLine = openTags.join('');
    } else if (part.startsWith('<span ')) {
      openTags.push(part);
      currentLine += part;
    } else if (part === '</span>') {
      if (openTags.length > 0) {
        openTags.pop();
        currentLine += part;
      }
    } else {
      currentLine += part;
    }
  }

  currentLine += '</span>'.repeat(openTags.length);
  result.push(currentLine || '&nbsp;');

  while (result.length < expectedLineCount) {
    result.push('&nbsp;');
  }

  return result.slice(0, expectedLineCount);
}

/**
 * Highlight the full document so multi-line comments, template strings, and TypeScript
 * tokens render accurately line-by-line without WebWorkers.
 */
export function highlightDocumentLines(lines: string[], language: string): string[] {
  if (lines.length === 0) {
    return [];
  }
  if (!language || language === 'plaintext' || !hljs.getLanguage(language)) {
    return lines.map((line) => (line ? escapeHtml(line) : '&nbsp;'));
  }

  try {
    const fullText = lines.join('\n');
    let html = hljs.highlight(fullText, { language, ignoreIllegals: true }).value;
    if (language === 'typescript' || language === 'javascript') {
      html = enhanceJsTsHtml(html);
    }
    return splitHighlightedHtmlIntoLines(html, lines.length);
  } catch {
    return lines.map((line) => (line ? escapeHtml(line) : '&nbsp;'));
  }
}
