# Tests and checks

Tests protect behavior. Running them is not progress. Run as little as gives you
confidence, as late as is safe.

| When                                        | Run                                                            |
| ------------------------------------------- | -------------------------------------------------------------- |
| While iterating                             | The one test file or case you are working on                   |
| Before handing back a subagent result       | `mdpt checks`: only the checks mapped to the paths you changed |
| Before the main session commits a milestone | `mdpt checks --tier full`, once                                |
| After a merge of parallel work              | The checks for the merged paths, once                          |

- Map checks to paths in `work/config.yaml` (`checks:` with `paths`, `tier`, `run`).
  `mdpt checks --run` executes the selected ones. The commands run in a shell, so they run only
  after a person reviewed them and ran `mdpt checks --trust` in this checkout; it lasts until
  the commands change. An agent never trusts them itself: it asks the owner.
- Never rerun a suite when nothing it covers has changed. Never run the full suite in
  several subagents at once.
- A slow or flaky test is a defect: record it as a `bug` instead of rerunning it until
  it passes.
- Add a test for a behavior you fixed or added. Do not add tests that only restate the
  implementation.
- If a gate keeps failing for reasons unrelated to the change, question the gate and
  ask the owner (`mdpt ask`). Do not work around it silently.
