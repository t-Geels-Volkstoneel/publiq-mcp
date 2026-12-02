# Changesets

Every change that users of this MCP server notice needs a changeset: a small Markdown file that
says which version bump it needs and what goes in the changelog.

```bash
npm run changeset
```

Choose `patch` for fixes, `minor` for new tools or options, and `major` for changes that break
existing configurations or tool inputs. Commit the generated file with your change.

To release, `npm run version-packages` applies all pending changesets: it bumps the version in
`package.json` and writes `CHANGELOG.md`.

See the [changesets documentation](https://github.com/changesets/changesets/blob/main/docs/intro-to-using-changesets.md).
