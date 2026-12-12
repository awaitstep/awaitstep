# Calling another artifact

`sub_workflow` starts another deployed workflow; `sub_script` calls a Function
and returns its parsed body. Both reach what is in the caller's workspace or
shared into it from the same project, never another project.

- **Say where the target is deployed.** `target: "awaitstep"` (the default)
  picks an AwaitStep workflow or Function by its id: `workflowId` /
  `scriptId`. `target: "cloudflare"` names one deployed outside AwaitStep in
  `params.cf`: `scriptName` (the Worker), plus `workflowName` and `className`
  for a workflow. Never write a Worker name (`awaitstep-…`) as an id: an id
  that names nothing is refused as deleted. Nor type an AwaitStep Worker or
  workflow name on the Cloudflare side: pick it by id instead.
- **Ids exist once the target is created.** Create the called artifact first
  (`POST /workflows` returns its id), then write the caller with that id.
- **Deploy the target first.** A deploy binds each picked target as its
  newest successful deploy on the same account, and is refused with "<name>
  isn't deployed to <account>. Deploy it there first." when it isn't live
  there. A save succeeds and returns the same text under `warnings`. A target
  out of reach (another project, or another workspace that hasn't shared it)
  saves with a warning and is refused at deploy, in a test session and in a
  local run.
- **Import a set in order.** Create and deploy the called artifacts first, then
  the callers.
- **A workflow returns nothing by default.** Only a Function returns its
  exported nodes; a workflow's output is what its `run()` returns, and no
  ordinary step does. The one exception is a top-level `inline` step whose
  statements end in `return { … }`: that return is the workflow's output, and
  the only way to hand a value back to a `sub_workflow` caller. Otherwise pass
  `waitForCompletion: false` and keep the `{ instanceId }` handle.
