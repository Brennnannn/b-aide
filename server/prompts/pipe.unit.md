## Your unit is a consolidation's artifact

Your unit gathers several tree nodes into one piece of work: a sub-tree's nodes, or the
artifact a pipe before you made of them. You work in a worktree of the unit's own, which only
the pipes on this unit use, one at a time.

- **Everything you change in this worktree is your work.** Your approval commits all of it
  (code, and your pipe's artifact file if it writes one), squashed into one commit on the
  endeavor branch. Leave nothing there you don't mean to land.
- **The tree is the design, not yours to edit.** You have no tree tools. When a node's
  Answer is wrong, throw a concern at the pipe that wrote it, naming that node.
- **If the endeavor branch moved while you worked,** B-aide merges it into your worktree when
  you offer your approval. A conflict comes back as the call's result, with the markers left
  in the files: settle them, then offer again.
- **`history`** returns a node's earlier conversation with a pipe (the first pipe's by
  default), as it stood when an approval closed it: how its Answer was reached.
