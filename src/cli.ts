#!/usr/bin/env bun
import { appendFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  auditSources,
  formatReport,
  inferKind,
  markdownReport,
  ruleIds,
  rules,
  shouldFail,
  type AuditSource,
  type Severity,
} from './engine/index.ts';
import { serveMcp } from './mcp.ts';

const usage = `Usage:
  kubegate check <files...> [--format text|json|markdown|sarif|github|annotations|csv|pdf|svg] [--fail-on critical|high|medium|low|none] [--summary path] [--output path]
  kubegate check --discover <dir> [--format ...] [--fail-on ...]
  kubegate mcp
  kubegate rules`;

const formats = ['text', 'json', 'markdown', 'md', 'sarif', 'github', 'annotations', 'csv', 'pdf', 'svg'];
const failLevels: (Severity | 'none')[] = ['critical', 'high', 'medium', 'low', 'none'];
const skippedDirs: Record<string, true> = {
  '.git': true,
  node_modules: true,
  dist: true,
  build: true,
  vendor: true,
  '.next': true,
  coverage: true,
  '.turbo': true,
};

function discoverSources(root: string): AuditSource[] {
  const start = resolve(root);
  const files: string[] = [];
  const stack = [start];
  let seen = 0;
  while (stack.length && files.length < 2000 && seen < 20000) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skippedDirs[entry.name]) stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      seen++;
      if (files.length >= 2000) break;
      const base = entry.name;
      if (/^(?:dockerfile|containerfile)(?:[._-].*)?$/i.test(base) || /\.dockerfile$/i.test(base)) {
        try {
          if (statSync(full).size <= 2_000_000) files.push(full);
        } catch {
          // unreadable file
        }
        continue;
      }
      if (!/\.ya?ml$/i.test(base)) continue;
      try {
        if (statSync(full).size > 2_000_000) continue;
        const content = readFileSync(full, 'utf8');
        if (/^\s*(?:apiVersion|kind)\s*:/m.test(content)) files.push(full);
      } catch {
        // unreadable file
      }
    }
  }
  return files
    .sort()
    .map((file) => ({
      name: relative(process.cwd(), file) || file,
      content: readFileSync(file, 'utf8'),
    }));
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(usage);
    return 0;
  }
  if (command === '--version' || command === 'version') {
    console.log('kubegate 1.0.0');
    return 0;
  }
  if (command === 'mcp') {
    await serveMcp();
    return 0;
  }
  if (command === 'rules') {
    for (const id of ruleIds) {
      const meta = rules[id];
      console.log(`${id}\t${meta.severity}\t${meta.slug}\t${meta.title}`);
    }
    return 0;
  }
  if (command !== 'check') throw new Error(usage);

  let format = 'text';
  let failOn: Severity | 'none' = 'high';
  let summaryPath: string | undefined;
  let outputPath: string | undefined;
  let discover: string | undefined;
  const files: string[] = [];
  const nextValue = (index: number, flag: string): string => {
    const value = rest[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value\n${usage}`);
    return value;
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--') {
      files.push(...rest.slice(i + 1));
      break;
    } else if (arg === '--format') {
      format = nextValue(i, arg);
      i++;
    } else if (arg === '--fail-on') {
      failOn = nextValue(i, arg) as Severity | 'none';
      i++;
    } else if (arg === '--summary') {
      summaryPath = nextValue(i, arg);
      i++;
    } else if (arg === '--output') {
      outputPath = nextValue(i, arg);
      i++;
    } else if (arg === '--discover') {
      const value = rest[i + 1];
      if (value && !value.startsWith('--')) {
        discover = value;
        i++;
      } else discover = '.';
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}\n${usage}`);
    } else files.push(arg);
  }
  if (!formats.includes(format.toLowerCase())) throw new Error(`Unknown output format: ${format}`);
  if (!failLevels.includes(failOn)) throw new Error(`Unknown fail-on threshold: ${failOn}`);
  if (!files.length && discover === undefined) throw new Error(usage);

  let sources: AuditSource[] = [];
  if (discover !== undefined) sources.push(...discoverSources(discover));
  for (const file of files) {
    if (statSync(file).isDirectory()) {
      sources.push(...discoverSources(file));
      continue;
    }
    const content = readFileSync(file, 'utf8');
    sources.push({ name: file, content, kind: inferKind(file, content) });
  }
  if (!sources.length) throw new Error('No Kubernetes manifests or Dockerfiles found');
  const report = auditSources(sources);
  const output = formatReport(report, format.toLowerCase(), { brand: 'KubeGate' });
  if (outputPath) writeFileSync(outputPath, output);
  else process.stdout.write(output.endsWith('\n') ? output : output + '\n');
  if (summaryPath) appendFileSync(summaryPath, markdownReport(report, 'KubeGate') + '\n');
  return shouldFail(report, failOn) ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  const message = err instanceof Error ? err.message : 'Invalid input';
  console.error('kubegate:', message.replace(/[\x00-\x1f]/g, ' '));
  process.exitCode = 2;
}
