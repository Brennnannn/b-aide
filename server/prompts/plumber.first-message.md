<!--
The first message of a plumber session (planning/pipeline-build.md, chunk 11). Code assembles it
from the parts below, in order, and fills each {placeholder}. The conversation lives in B-aide's
state, not in a file: part 5 is how a fresh session gets it.

Fresh: parts 1 and 2; 3 when the change is to an existing pipe; 4 when an escalation or an
accepted suggestion started it; 5 if the conversation has earlier turns; then what's new (the
user's message, with the fields they edited, or B-aide's note), or part 6 when there's nothing.
Resumed: only what's new since your last reply, or part 6.
-->

<!-- 1. Where. -->
You're changing {what} in this project, with {name}. You're in a worktree at {worktree}: it's
`{complete}` as it is now, and B-aide moves it to that branch's tip before each of your turns. The
pipe's folder is `{folder}` there; change it only through `write_pipe`. The project's rules are
under `b-aide/rules/`, its other pipes under `b-aide/pipes/`.

<!-- 2. Where the pipe sits: every pipeline that lists it, and the project's pipes and rules. -->
<pipelines>
{pipelines}
</pipelines>

<catalog>
{catalog}
</catalog>

<!-- 3. The pipe as it is in effect now. -->
<pipe-in-effect>
{pipe}
</pipe-in-effect>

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
