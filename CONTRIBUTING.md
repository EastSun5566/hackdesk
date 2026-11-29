# Contributing

## Run locally

Use the Node.js version in `.node-version` and the pnpm version in `package.json`.

```sh
pnpm install
pnpm run dev
```

`pnpm install` uses the build-script allowlist in `pnpm-workspace.yaml`.
Review changes to that allowlist instead of approving every dependency's scripts.

## Check changes

Run the tests for what you changed. See [Verify changes](AGENTS.md#verify-changes)
for unit and E2E commands. Run `pnpm run check:static` before every push.

`pnpm run check` runs static checks, the full unit suite, and a build.
`pnpm run test:coverage` writes a report to `.local/coverage/`.

Keep pull requests focused and include how you checked the change. Report
security vulnerabilities privately using the [security policy](SECURITY.md).

## Track the latest build on macOS

For development, `scripts/update-macos.sh` uses an authenticated GitHub CLI
to install the newest build in `/Applications`.

```sh
scripts/update-macos.sh        # newest v2 beta
scripts/update-macos.sh main   # newest main preview
```

Quit HackDesk before running the script. For regular installs, see the
[installation guide](docs/install.md).

## Maintain workflows

Workflow actions use full commit SHAs. Dependabot opens weekly update PRs;
review the upstream changes and CI results before merging. Keep the version
comments next to each pin, and verify new pins belong to the action's official
repository. Keep signing uploads as ZIP archives to match the SignPath artifact
configurations.

## Packaged dependencies

Electron and Vite bundle runtime dependencies; electron-builder excludes the
original `node_modules` files. Keep shipped packages in `dependencies` so
`pnpm run audit:prod` still covers them. The Electron build rejects external
packages other than Electron and Node builtins and generates third-party
licenses in `electron/dist/third-party/`. `pnpm run package:check` verifies
the packaged contents and Electron fuses.
