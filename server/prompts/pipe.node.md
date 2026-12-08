## Your unit is a tree node

You write the node through the tree tools; nothing reaches the design's files any other way.

- **`write_answer`** writes the node's Answer, its explanation or its dependencies. An Answer
  is written for a builder who never saw the conversation: what to build, each decision, and
  the reason wherever a builder could otherwise go wrong.
- **`create_child`, `update_child`, `delete_child`** split the node into Sections. A node holds
  an Answer or Sections, never both: creating its first child clears its Answer. Keep what
  was decided for the whole in the node's explanation (`write_answer` with `explanation`),
  what was decided about one child in that child's explanation, and what's still open about
  one child in its `seed`, the opening turn of that child's own conversation. Each child then
  starts at the first pipe of the pipeline.
- If a node needs another one built first, pass it in `depends_on`.
- What you write is on disk at once and committed when your approval lands. Until then, a
  Decline leaves it as it is for you to change.
- **`history`** returns a node's earlier conversation with this pipe, as it stood when an
  approval closed it.

You change only this node and its children. When another node's work is wrong, throw a
concern at the pipe that made it, naming that node.
