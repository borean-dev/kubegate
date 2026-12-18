# KubeGate

> Block privileged Kubernetes pods, root Dockerfiles, missing probes, and RBAC hazards in CI.

**Live Browser Tool, Rule Docs & Hosted Team Workspaces:** [https://kubegate.borean.dev](https://kubegate.borean.dev)

## Quick Start (CLI)

```bash
bun run src/cli.ts --help
```

## GitHub Action

```yaml
- uses: borean-dev/kubegate@v1
```

## Model Context Protocol (MCP) Server

Run natively over stdio under Node (`node` via the `.mcpb` Desktop Extension in Releases) or `bun run src/mcp.ts`:

- `audit_k8s_manifest`
- `audit_dockerfile`

## Zero Dependencies

Pure TypeScript engine and MCP stdio server — zero runtime npm dependencies.

## License

MIT — © 2026 [Borea](https://borean.dev)
