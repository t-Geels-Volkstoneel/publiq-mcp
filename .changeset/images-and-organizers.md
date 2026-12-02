---
"publiq-uitdatabank-mcp": minor
---

Images and organizers:

- New `upload_image` tool: uploads a PNG, JPEG or GIF of at most 21 MB to UiTdatabank, either from a public URL (publiq downloads it) or from a local file (sent as `multipart/form-data`). Local files are checked by content, not by name, so only real images leave the computer.
- `create_event` links uploaded images with `imageIds`; `update_event` adds them with `addImages`, picks the main image with `mainImageId` and unlinks them with `removeImages`.
- New `search_organizers` tool: finds existing organizers by website (ignoring `www.` and a trailing slash) or by name, as publiq requires before creating one.
- New `create_organizer` tool, with name, website, description, address, contact details and images. It first checks for an organizer with the same website and returns that one's id instead of creating a duplicate.
- Mock: image upload (JSON and multipart), linking images to events, organizer search and creation, publiq's `duplicate-url` problem, and two sample organizers.
