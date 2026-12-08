"""Tells the dashboard how far along a system upgrade is.

An Ansible callback plugin. It adds lines to the file LIVINGROOM_STATUS names,
which the server reads:

    count:<n>          how many steps there are
    task:<i>:<name>    the step that just started
    error:<message>    the step that failed, and what it said

Without LIVINGROOM_STATUS it does nothing.
"""

import os

from ansible.playbook.block import Block
from ansible.plugins.callback import CallbackBase

DOCUMENTATION = """
name: progress
type: aggregate
short_description: Writes how far along a system upgrade is to a file
description:
  - Adds a line to the file that LIVINGROOM_STATUS names for each step.
"""

# Longer than this does not fit in the dashboard.
LONGEST = 300


def count(items):
    """How many steps a list of tasks comes to, with the blocks unfolded."""
    steps = 0
    for item in items:
        if isinstance(item, Block):
            steps += count(item.block + item.rescue + item.always)
        elif item.action not in ("meta", "ansible.builtin.meta"):
            # Ansible ends each role with a task of its own, which never starts.
            steps += 1
    return steps


def lines(text):
    return [line.strip() for line in str(text or "").splitlines() if line.strip()]


def reason(result):
    """What a failed task said, in one line."""
    # One that went through a list says only that something in it failed.
    for item in result.get("results") or []:
        if item.get("failed"):
            result = item
            break
    # A command says why in the last thing it prints, and a module in the first
    # line of its message. For a command that message is always the same.
    message = lines(result.get("msg"))
    printed = lines(result.get("stderr"))
    if not printed and (not message or message[0] == "non-zero return code"):
        printed = lines(result.get("stdout"))
    if printed:
        return printed[-1]
    return message[0] if message else "it did not say why"


class CallbackModule(CallbackBase):
    CALLBACK_VERSION = 2.0
    CALLBACK_TYPE = "aggregate"
    CALLBACK_NAME = "progress"
    CALLBACK_NEEDS_ENABLED = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.file = os.environ.get("LIVINGROOM_STATUS")
        self.at = 0

    def say(self, line):
        if not self.file:
            return
        with open(self.file, "a", encoding="utf-8") as status:
            status.write(" ".join(line.split()) + "\n")

    def v2_playbook_on_play_start(self, play):
        self.say(f"count:{count(play.tasks)}")

    def v2_playbook_on_task_start(self, task, is_conditional):
        self.at += 1
        self.say(f"task:{self.at}:{task.name or task.action}")

    def v2_runner_on_failed(self, result, ignore_errors=False):
        if ignore_errors:
            return
        # ansible-core 2.19 gave these names without the underscore.
        task = getattr(result, "task", None) or result._task
        answer = getattr(result, "result", None) or result._result
        why = "it is kept secret" if task.no_log else reason(answer)
        self.say(f"error:{task.name or task.action}: {why}"[:LONGEST])
