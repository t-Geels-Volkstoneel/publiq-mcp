---
"publiq-uitdatabank-mcp": minor
---

Claude Code plugin: the repository is now a plugin marketplace with the `publiq-uitdatabank` plugin. It runs the server from `src/` through tsx, with the dependencies Claude Code installs from `package-lock.json`, so nothing pre-built is shipped. It asks for the environment, client id, client secret (stored in the keychain) and read-only mode when enabled, and brings the usage guide as a skill. `npm run version-packages` keeps the plugin version equal to the package version. `tsx` moved from devDependencies to dependencies.
