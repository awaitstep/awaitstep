# Calling another artifact

`sub_workflow` starts another deployed workflow; `sub_script` calls a Function
and returns its parsed body. Both reach what is in the caller's workspace or
shared into it from the same project, never another project.

- **Targets are ids the instance assigned.** A workflow's id exists only after
  it is created, so a document written ahead of its target uses the deployed
  name form `awaitstep-<workflow-name>` (and for a Function, the Worker name
  `awaitstep-<function-name>`). A save with an unreachable target still
  succeeds and returns a `warnings` entry naming the call node; a deploy, a
  test session and a local run refuse it until the target resolves.
- **Import a set in order.** Create and name the called artifacts first, then
  the callers, then re-point any call node whose placeholder differs.
- **A workflow returns nothing by default.** Only a Function returns its
  exported nodes; a workflow's output is what its `run()` returns, and no
  ordinary step does. The one exception is a top-level `inline` step whose
  statements end in `return { … }`: that return is the workflow's output, and
  the only way to hand a value back to a `sub_workflow` caller. Otherwise pass
  `waitForCompletion: false` and keep the `{ instanceId }` handle.
