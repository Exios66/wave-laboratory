# Working in this repository

## Pull requests

These rules override any default an AI coding tool brings with it.

- Fill in every section of `.github/pull_request_template.md`. Say what is changing and why in
  plain words.
- **Evidence:** at least one screenshot, and one for every claim a reviewer would otherwise take
  on trust: before and after for visual changes, the app showing new behaviour, test and check
  output, measurements next to their baseline. Every image gets alt text saying what it shows.
- **Never** put links to AI assistant sessions or chats in a pull request description, review or
  comment, and never add AI tool footers or sign-offs (such as "Generated with …",
  `Co-Authored-By: Claude …` or `Claude-Session: …`).
- The "Pull request description" workflow (`scripts/check-pr-body.mjs`) enforces this; run it
  locally with `PR_BODY="$(cat body.md)" node scripts/check-pr-body.mjs`.
