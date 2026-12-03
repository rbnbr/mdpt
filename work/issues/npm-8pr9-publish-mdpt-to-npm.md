---
id: npm-8pr9
type: issue
kind: feature
title: Publish mdpt to npm
status: done
parent:
depends: []
related: []
tags: []
refs: [package.json, src/core/agents.ts, README.md, vite.config.ts]
created: 2026-12-03T11:39:37Z
updated: 2026-12-03T19:20:45Z
closed: 2026-12-03T19:20:45Z
verified: yes
---

<!-- work:section goal -->
## Goal
Users install mdpt with `npm install -g @rbnbr/mdpt` and update it with `npm update -g @rbnbr/mdpt`, instead of cloning the repository, running npm ci and linking bin/mdpt.

<!-- work:section investigation -->
## Investigation
Node 24 refuses to strip TypeScript types under node_modules: installing the packed 0.1.0 tarball into a scratch project fails with ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING, so the package must ship JavaScript. package.json has "private": true and no files list, so npm pack takes 120 files, tests and work/ included. At runtime mdpt reads guides/*.md and package.json, and the viewer serves the vite build in dist/. Bundling src/cli/main.ts with esbuild (part of vite) works with a createRequire shim for the yaml package. The name mdpt is unclaimed on the npm registry (npm view mdpt: 404 on 2026-12-03). No earlier item covers packaging.

<!-- work:section scope -->
## Scope
In: a build of the CLI and the viewer, package.json fields (bin, files, prepack, dependencies), install hints in README.md and the AGENTS.md section, a test that installs the packed tarball, the publishing steps in the docs. Out: CI, npm provenance and trusted publishing (both need GitHub Actions), standalone binaries.

<!-- work:section relevant-files -->
## Relevant files
- [package.json](../../package.json): bin, files, scripts and dependencies of the package
- [src/core/agents.ts](../../src/core/agents.ts): installLine writes the install hint into AGENTS.md
- [README.md](../../README.md): the Install section
- [vite.config.ts](../../vite.config.ts): the viewer build

<!-- work:section preferred-fix-direction -->
## Preferred fix direction
Bundle the CLI into dist/cli/mdpt.js with esbuild (already installed through vite) next to the viewer build in dist/; bin points at it; prepack builds both. react and react-dom become devDependencies because they are bundled into the viewer; their notices stay in THIRD_PARTY_NOTICES.md. Rejected: tsc output per file (more files, same result), shipping TypeScript with a loader flag (needs flags in users' Node). Publishing stays a manual step by the maintainer, from the public checkout at the tagged commit, after npm pack --dry-run.

<!-- work:section acceptance -->
## Acceptance
- [x] npm pack contains only the build, guides, package.json, README, LICENSE, NOTICE and THIRD_PARTY_NOTICES
- [x] A test installs the packed tarball into a scratch project and runs mdpt version, init, focus and serve
- [x] README and the AGENTS.md install line name npm install -g @rbnbr/mdpt; cloning stays documented for contributors
- [x] 0.1.2 published to npm by the maintainer

<!-- work:section outcome -->
## Outcome
@rbnbr/mdpt 0.1.2 is on npm (published by the maintainer 2026-12-03 from v0.1.2, 64798e9): npm view shows 19 files, bin mdpt; a clean install into a scratch prefix runs mdpt version (0.1.2, package 64798e9), init --agents --skills (AGENTS.md names npm install -g @rbnbr/mdpt) and focus. The unscoped name mdpt was refused by npm (E403, too similar to existing packages).

<!-- work:section log -->
## Log
- 2026-12-03 20:03 2026-12-03 npm publish of 0.1.1 failed with E403: the registry refuses the unscoped name mdpt as too similar to md5, mitt, must, mqtt, nopt, mcp1 and dot. Owner decided: publish as @rbnbr/mdpt (command stays mdpt, publishConfig access public) and release it as 0.1.2, since the tag v0.1.1 is already public on GitHub.
