<!--
The first message of every agent pipe's run (planning/conceptual/pipeline.md, The first message
is B-aide's, built from the artifact). Code assembles it from the parts below, in order, and fills
each {placeholder}. Your message, when you started the run with one or replied, is said as the
message itself, last; earlier turns are the conversation so far.

Fresh session: part 1, then 1b for a sub-tree or root pipe, then 2; 3 for an artifact pipe; 4 if the conversation has earlier turns;
then the message, or one of 5a to 5d.
Resumed session: 6 if anything else is new in the conversation, then the message, or 5b to 5d.
A redo after a concern: part 7 is the message (planning/pipeline-build.md, chunk 7). A thrower
resumed after its concern: part 8. A concern's target: part 9, after the reason in the conversation.
-->

<!-- 1. Where. -->
You're running as the {pipe_name} pipe on {unit_words}, with {name}. You're in your
worktree at {worktree_path}; paths in this message are relative to it.

<!-- 1b. A consolidation: where its artifact goes. -->
Your pipe's artifact is the file `{artifact_path}`: write it there yourself, whole. It's
committed with your approval, and the pipes after yours on this unit work from it.

<!-- 2. The tree: the unit's nodes. -->
<tree>
{tree}
</tree>

<!-- 3. The incoming artifact (an artifact pipe). -->
<artifact>
{artifact}
</artifact>

<!-- 4. The conversation so far (fresh session). -->
The conversation on this unit so far is below. You're joining it in a fresh session, so any
earlier session's context is gone; this file, findings included, is the record.

<conversation>
{conversation}
</conversation>

<!-- 5a. Started without a message. -->
Do your job on this unit.
<!-- 5b. A reply with no new turn of the user's. -->
{name} is waiting for your reply.
<!-- 5c. The user declined your offer; their words follow. -->
{name} declined the approval you offered:
<!-- 5d. Retry after a failed run. -->
Your last run stopped before you finished. Carry on from where you were.

<!-- 6. Resumed: turns added to the conversation since you last saw it. -->
New in the conversation since your last turn:

<conversation>
{conversation}
</conversation>

<!-- 7. A redo: a pipe between a concern's target and the paused thrower. -->
This run is a redo. {thrower} threw a concern at {target} on {where}, and it's been settled. Every
pipe between them redoes its work as a patch, so {thrower} can resume: revise your earlier work
for what changed upstream since your last approval, and change nothing that change doesn't call
for. If nothing needs to change, offer your approval with the work as it was: an unchanged redo
passes on without {name}'s Accept.

{earlier}

What changed upstream since your last approval:

{changes}

<!-- 8. Resumed: the thrower, once its concern is settled. -->
Your concern at {target} on {where} has been settled, and the pipes between have redone their
work. Carry on from where you were, with what changed since you threw it.

{settled}

{changes}

<!-- 9. A concern's target: the reason is the conversation's last turn. -->
{thrower} threw a concern at your pipe on this unit: its reason is the last turn above. Settle it:
check what it says against the work, then revise the work and offer your approval, or tell
{name} with `reply` why you think it stands. If it isn't your pipe's to fix, throw it on to the
earlier pipe that should, with `throw_concern`. {thrower} is paused until your approval lands.
