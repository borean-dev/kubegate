import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { audit, markdownReport, type Report } from './engine/index.ts';

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const tools = [
  {
    name: 'audit_k8s_manifest',
    description:
      'Audit Kubernetes YAML manifests (multi-document supported) for 16 deterministic container security and production-readiness rules. Returns findings with rule IDs, severities, line numbers, fixes, counts, score and a Markdown report.',
    inputSchema: {
      type: 'object',
      required: ['manifest'],
      properties: {
        manifest: {
          type: ['string', 'object'],
          description: 'Kubernetes YAML manifest text or JSON object',
        },
        filename: { type: 'string', description: 'Display filename for findings' },
      },
    },
  },
  {
    name: 'audit_dockerfile',
    description:
      'Audit a Dockerfile for 16 deterministic container security and production-readiness rules including non-root USER, pinned base image tags, curl-pipe-shell/ADD URL and hardcoded ENV/ARG secrets. Returns findings, counts, score and a Markdown report.',
    inputSchema: {
      type: 'object',
      required: ['dockerfile'],
      properties: {
        dockerfile: { type: 'string', description: 'Dockerfile text' },
        filename: { type: 'string', description: 'Display filename for findings' },
      },
    },
  },
];

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function object(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw new Error('Expected an object');
  return value;
}

function payload(report: Report): Record<string, unknown> {
  return { ...report, markdown: markdownReport(report) };
}

function auditManifest(args: Record<string, unknown>): Record<string, unknown> {
  const raw = args.manifest ?? args.content ?? args.yaml;
  let manifest: string;
  if (typeof raw === 'string') manifest = raw;
  else if (isObject(raw)) manifest = JSON.stringify(raw);
  else throw new Error('Provide manifest as a YAML string or JSON object');
  const filename = typeof args.filename === 'string' && args.filename.trim() ? args.filename : 'manifest.yaml';
  const report = audit({ manifest, manifestName: filename });
  return payload(report);
}

function auditDockerfile(args: Record<string, unknown>): Record<string, unknown> {
  const raw = args.dockerfile ?? args.content ?? args.source;
  if (typeof raw !== 'string') throw new Error('Provide dockerfile as a string');
  const filename = typeof args.filename === 'string' && args.filename.trim() ? args.filename : 'Dockerfile';
  const report = audit({ dockerfile: raw, dockerfileName: filename });
  return payload(report);
}

function dispatch(input: unknown): Record<string, unknown> | undefined {
  const id = isObject(input) && (typeof input.id === 'string' || typeof input.id === 'number') ? input.id : null;
  const base = { jsonrpc: '2.0', id };
  const error = (code: number, message: string) => ({ ...base, error: { code, message } });
  if (!isObject(input) || input.jsonrpc !== '2.0' || typeof input.method !== 'string') {
    return error(-32600, 'Invalid Request');
  }
  if (!('id' in input)) return undefined;
  if (input.params !== undefined && !isObject(input.params)) return error(-32602, 'Invalid params');
  const params = object(input.params ?? {});
  switch (input.method) {
    case 'initialize': {
      const version = String(params.protocolVersion ?? '');
      return {
        ...base,
        result: {
          protocolVersion: protocols.includes(version) ? version : protocols[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'kubegate', title: 'KubeGate', version: '1.0.0' },
          instructions: 'Use audit_k8s_manifest and audit_dockerfile to gate Kubernetes manifests and Dockerfiles before deploy.',
        },
      };
    }
    case 'ping':
      return { ...base, result: {} };
    case 'tools/list':
      return { ...base, result: { tools } };
    case 'tools/call': {
      const args = params.arguments;
      if (!isObject(args)) return error(-32602, 'Expected tool arguments');
      let result: Record<string, unknown>;
      try {
        if (params.name === 'audit_k8s_manifest') result = auditManifest(args);
        else if (params.name === 'audit_dockerfile') result = auditDockerfile(args);
        else return error(-32602, 'Unknown tool');
      } catch (err) {
        return {
          ...base,
          result: {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : 'Invalid input' }],
          },
        };
      }
      return {
        ...base,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        },
      };
    }
    default:
      return error(-32601, 'Method not found');
  }
}

export async function serveMcp(): Promise<void> {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let input: unknown;
    try {
      input = JSON.parse(line);
    } catch {
      process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n');
      continue;
    }
    const reply = dispatch(input);
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  }
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (entry && import.meta.url === entry) await serveMcp();
