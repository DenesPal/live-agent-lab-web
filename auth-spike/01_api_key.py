#!/usr/bin/env python3
"""Baseline: a normal OpenAI platform API key (pay-as-you-go or API credits).

This is the control. If these checks fail, the payloads or the network are
wrong, and the other scripts' results mean nothing.

Key source: $OPENAI_API_KEY, otherwise a hidden prompt. The key is never
printed in full or saved.
"""

from __future__ import annotations

import getpass
import os
import warnings

import common


def read_hidden_key() -> str:
    """Prompt without echo; refuse rather than fall back to an echoing prompt."""
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            return getpass.getpass("OpenAI API key (input hidden): ").strip()
        except getpass.GetPassWarning:
            print("\nThis terminal can't hide input, so the key was not read. Set OPENAI_API_KEY instead:")
            print("    read -rs OPENAI_API_KEY && export OPENAI_API_KEY && python3 01_api_key.py")
            return ""


def main() -> None:
    p = common.arg_parser(__doc__.splitlines()[0])
    opts = p.parse_args()
    report = common.Report("01_api_key")

    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if key:
        print("Using OPENAI_API_KEY from the environment.")
    else:
        key = read_hidden_key()
    if not key:
        report.add("Read API key", "FAIL", None, "No key given.")
        report.finish()
        return
    common.register_secret(key)
    kind = "project key" if key.startswith("sk-proj-") else "service-account key" if key.startswith("sk-svcacct-") else "key"
    report.add("Read API key", "PASS", None, f"{kind} {common.mask(key)}")

    common.run_checks(common.Credential("OpenAI API key", "api_key", key), report, opts)
    report.finish()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        common.interrupted()
