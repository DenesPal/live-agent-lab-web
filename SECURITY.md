# Security policy

live-agent-lab-web is a tech demo of real-time voice agents running in the
browser. It is not a hardened product. Please read the security model below
before you use it with real keys or repositories.

## Supported versions

There are no releases. Only the latest `main` is supported, and fixes land
there.

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue or pull
request:

1. Open the repository's **Security** tab.
2. Click **Report a vulnerability** to open a private advisory.

Include what an attacker can do, the steps or input that trigger it, and the
browser and commit you tested. I aim to reply within a week, but this is a
hobby project, so it may take longer, and there is no bug bounty.

If you find a leaked key or token in the repository or its history, report it
the same way. Don't use it.

## Security model

The app is a static single-page app with no server of its own. Each user
pastes their own OpenAI API key and, optionally, a GitHub token. Everything
stays in that browser (IndexedDB) except what has to go to OpenAI, or to the
API base URL set in Settings. The
[README](README.md#live-agent-lab-web) lists what OpenAI receives, and
[`docs/architecture.md`](docs/architecture.md) §2, §8 and §11 explain the
design.

### By design, and not treated as vulnerabilities

- **Keys live in the browser.** The OpenAI key and GitHub token are stored
  in IndexedDB in plaintext. Anyone with access to the browser profile can
  read them.
- **The GitHub token goes to OpenAI.** The GitHub tools run as an
  OpenAI-hosted MCP tool, so the token is sent to OpenAI (or the API base
  URL set in Settings) in the session setup at every start, whenever a
  GitHub token is set and the project lists repositories.
- **GitHub writes need no confirmation.** The voice agent can create and
  edit issues and add comments without an approval step. The GitHub tools can
  reach every repository the token covers, not only the project's list; the
  token's scope is the only hard limit.
- **Prompt injection is mitigated, not prevented.** Web pages, issue bodies,
  memory and transcripts are untrusted input to a model that has private
  memory, repository access and write tools. Prompt rules and the tool
  allow-list limit the damage, but a determined injection may still steer
  the agent.
- **There is no server-side protection.** With no server, there is no
  authentication, rate limiting or spend control beyond what you set up in
  your OpenAI and GitHub accounts.

### In scope

- A key or token leaking anywhere it isn't meant to go: logs, error
  messages, URLs, the UI, tool arguments, or requests to hosts other than
  the configured API base.
- Cross-site scripting or HTML injection, for example through rendered
  Markdown in issue cards, reasoning replies or transcripts, or through links.
- Model or web content that can make the app send memory, keys or repository
  data somewhere the user didn't ask for.
- The agent reaching GitHub tools beyond the allowed tool list, or the app's
  own tools (`draft_issues`, `show_issue`) acting on a repository outside
  the project's list.
- Data loss or corruption in stored conversations, memory or settings.
- Secrets committed to this repository.

### Out of scope

- The design choices listed above.
- Attacks that need control of the user's machine, browser profile or
  browser extensions.
- Vulnerabilities in OpenAI, GitHub or third-party dependencies themselves.
  Report those upstream. If our use of a dependency makes the problem
  worse, it's in scope.
- Model output quality, hallucinations or refusals that don't cross a
  security boundary.

## Advice for users

- **Use a separate OpenAI project with a monthly spend cap** for this app's
  key, and never share the key.
- **Use a fine-grained GitHub token** limited to the repositories you want
  the agent to touch, ideally a test repository. Give it only Issues
  read/write and Contents read-only.
- **Use a dedicated browser profile**, and clear the app's data in Settings
  when you're done on a shared machine.
- **Rotate the key and token** if you pasted them anywhere else, such as a
  chat or a screenshot.
