# Git attribution

Use the contributor's configured Git identity for every commit, including
screenshots and commits made with `git commit-tree`. Check `git var GIT_AUTHOR_IDENT`
and `git var GIT_COMMITTER_IDENT` before committing. If either is missing, ask
for the correct identity. Never invent a project author, copy the copyright
notice into Git metadata, or add a placeholder co-author.
