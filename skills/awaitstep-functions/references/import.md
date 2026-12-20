# Import a Function from a file

The dashboard's Import accepts the bare IR document: pick or drop it on the
Function card (on Functions or the workspace Overview). A file whose `kind` is
not `"script"` is refused there. From a
key there is no upload route: create the artifact with `kind: "script"`, then
save the document as its first version — the same call as any other save. A
document whose `kind` is not `"script"` answers `400 Invalid IR` on `kind`:

```bash
WF=$(curl -sS -X POST "$AWAITSTEP_API_URL/workflows$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d '{"name":"dunning-notifier","kind":"script"}' | jq -r '.id')

curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/versions$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d "$(jq -c '{ir: .}' dunning-notifier.function.json)"
```

A Function's id is generated: create it first, then point a caller's
`sub_script` at it with `target: "awaitstep"` and `scriptId: "$WF"`. Deploy it
before the caller, on the same account; a caller's deploy is refused while the
Function isn't live there.
