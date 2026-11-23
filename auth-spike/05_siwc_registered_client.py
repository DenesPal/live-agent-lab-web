#!/usr/bin/env python3
"""Sign in with ChatGPT (SIWC) with your OWN registered OAuth client: stub only.

A registered SIWC client ID comes from
https://developers.openai.com/siwc/request-client-id. As of 2026-11-23 that
page says SIWC "is currently offered to a select group of commercial
partners", so this project can't get one, and this script only records a
SKIP.

The plan-usage flow itself (127.0.0.1 redirect, the plan scopes, `resource`
in both the authorization request and the code exchange, and the public
/v1/responses text check) is implemented in 06_siwc_open_source_plan.py,
using the dynamic registration OpenAI documents for open-source and local
apps. If a registered client ID ever turns up, extend 06 to take it rather
than reviving a generic flow here.
"""

from __future__ import annotations

import common


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    p.parse_args()
    report = common.Report("05_siwc_registered_client")
    report.add(
        "SIWC with a registered client ID",
        "SKIP",
        None,
        "Registered SIWC client IDs are for select commercial partners only. "
        "Run 06_siwc_open_source_plan.py for the documented plan-usage flow.",
    )
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
