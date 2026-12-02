---
"publiq-uitdatabank-mcp": patch
---

`update_event` refuses deleted events: publiq accepts changes to them, so the tool reported
success for an event no calendar shows. Unknown event ids now fail before any change is sent.
`upload_image` explains what to do when publiq cannot download an image URL.
