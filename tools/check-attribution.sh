#!/bin/bash
# Inspect raw identities, including the co-authors GitHub carries into a squash.
set -euo pipefail
git log --format='%H%n%an <%ae>%n%cn <%ce>%n%(trailers:key=Co-authored-by,valueonly,unfold)' "$@" | awk '
    /^[0-9a-f]+$/ { commit = $0 }
    tolower($0) ~ /^(the +)?(vault +approval|bloodpact) +authors *<|\.invalid>$/ {
        print "Placeholder attribution in " commit ". Use your configured Git identity." > "/dev/stderr"
        exit 1
    }
'
