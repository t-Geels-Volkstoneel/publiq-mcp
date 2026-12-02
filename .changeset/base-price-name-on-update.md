---
"publiq-uitdatabank-mcp": patch
---

Fix `update_event` with `priceInfo` failing with a publiq 500 ("Translated data should be an associative array with at least one value") when the base price has no name. The client now sends UiTdatabank's default base price name, as `create_event` already got from the API, and the mock rejects a nameless base price on update the same way publiq's test environment does.
