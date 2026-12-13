# Import and export a document

A workflow travels as its IR JSON — the bare document, no wrapper:
`irVersion`, `metadata`, `nodes`, `edges`, `entryNodeId`, plus `trigger`,
`runtime` and `kind` when they apply.

- **In the dashboard**, Import reads such a file (up to 1 MB), validates it the
  way a save does, and adds it as a draft. Saving the draft in the editor then
  runs the Publish Check, which blocks rules the API save does not
  (`validation.md`). The item's name comes from
  `metadata.name`, its kind from `kind`. Export writes the same document back.
- **From a key**, import is two calls: create the artifact, then save the
  document as its first version.

```bash
WF=$(curl -sS -X POST "$AWAITSTEP_API_URL/workflows$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d '{"name":"signup-onboarding","kind":"workflow"}' | jq -r '.id')

curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/versions$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d "$(jq -c '{ir: .}' signup-onboarding.workflow.json)"
```

- Send the document as `ir`, and omit `baseGraphHash`: a new artifact has no
  version to conflict with.
- **Over the API, `kind` comes from the create call, not the file.** A
  Function is created with `"kind":"script"`; the same document sent to a
  workflow is refused. The dashboard's Import does read it from the file.
- `metadata.name` names the imported item in the dashboard; over the API the
  name comes from the create body.
- The response is the version row plus `graphHash`; keep it for the next save.
