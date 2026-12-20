# Import and export a document

A workflow travels as its IR JSON — the bare document, no wrapper:
`irVersion`, `metadata`, `nodes`, `edges`, `entryNodeId`, plus `trigger`,
`runtime` and `kind` when they apply.

- **In the dashboard**, Import reads such a file (up to 1 MB), validates it the
  way a save does, and adds it as a draft. Saving the draft in the editor then
  runs the Publish Check, which blocks rules the API save does not
  (`validation.md`). The item's name comes from
  `metadata.name`; its kind is the card the file is picked on (Workflow or
  Function), and a file whose `kind` differs is refused. Export writes the
  same document back.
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
  workflow answers `400 Invalid IR` on `kind`, and so does a workflow's
  document sent to a Function. `kind` never changes after create.
- `metadata.name` names the imported item in the dashboard; over the API the
  name comes from the create body.
- The response is the version row plus `graphHash`; keep it for the next save.

## Nodes the organization has not installed

A document from elsewhere (an n8n conversion, another organization's export)
can name marketplace nodes this organization has not installed. It saves, but
`GET /workflows/$WF/source` answers `422` and `POST /source/check` answers
`ok: false`, each with a `node` diagnostic per missing node (`nodeId` names
it); a deploy or test session is refused naming them, and Code cannot open.

Before saving, compare the document's node types with `GET /nodes`. For each
marketplace node that is missing, ask the user, then install it with
`POST /marketplace/install` `{ "nodeId": "<type>" }` (an organization-level key granting only `resources:write`, created by an owner or admin; a project or workspace key gets `403`), or tell them which nodes to install from
the marketplace. Never install one without asking: it changes the whole
organization.
