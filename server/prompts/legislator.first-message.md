<!--
The first message of a legislator session (planning/pipeline-build.md, chunk 9). Code assembles
it from the parts below, in order, and fills each {placeholder}. The conversation lives in
B-aide's state, not in a file: part 5 is how a fresh session gets it.

Fresh: parts 1 and 2; 3 when the change is to an existing rule; 4 when an escalation or an
accepted suggestion started it; 5 if the conversation has earlier turns; then what's new (the
user's message, with the fields they edited, or B-aide's note), or part 6 when there's nothing.
Resumed: only what's new since your last reply, or part 6.
-->

<!-- 1. Where. -->
You're changing {what}, among {where}, with {name}. You're in a worktree at {worktree}: it's
`complete` as it is now, and B-aide moves it to `complete`'s tip before each of your turns. The
rule's folder is `{folder}` there; write it only through your tools.

<!-- 2. What exists: every pipe with the rules it lists, and every rule. -->
<catalog>
{catalog}
</catalog>

<!-- 3. The rule as it is in effect now. -->
<rule-in-effect>
{rule}
</rule-in-effect>

<!-- 4. Why you're here, when it didn't start with the user's message. -->
<case>
{case}
</case>

<!-- 5. The conversation so far. -->
<conversation>
{conversation}
</conversation>

<!-- 6. Nothing new to say: carry on. -->
Carry on with the change from where it stands, then reply.
