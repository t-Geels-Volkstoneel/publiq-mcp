# Changesets

Every change that users of this MCP server notice needs a changeset: a small Markdown file that
says which version bump it needs and what goes in the changelog.

```bash
npm run changeset
```

Choose `patch` for fixes, `minor` for new tools or options, and `major` for changes that break
existing configurations or tool inputs. Commit the generated file with your change.

Releases are automatic (`.github/workflows/release.yml`). After a push to `main` with pending
changesets, a release PR runs `npm run version-packages`: it bumps the version in `package.json`
and `.claude-plugin/plugin.json` and writes `CHANGELOG.md`. Merging that PR tags `vX.Y.Z` and
creates a GitHub release. Claude Code users get the new plugin version as an update.

See the [changesets documentation](https://github.com/changesets/changesets/blob/main/docs/intro-to-using-changesets.md).
