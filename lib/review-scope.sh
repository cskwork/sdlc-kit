# Only the root repository, clean or fully staged. Never stage files for the user.
review_snapshot() (
  cd "$ROOT" || exit 1
  [ -z "$bound" ] || [ "$bound" = . ] || exit 1
  [ "$(git rev-parse --show-toplevel)" = "$(pwd -P)" ] || exit 1
  untracked=$(git ls-files -o --exclude-standard --directory) || exit 1
  [ -z "$untracked" ] || exit 1
  git diff --quiet --no-ext-diff --no-textconv || exit 1
  tree=$(git write-tree) || exit 1
  head=$(git rev-parse HEAD) || exit 1
  printf '%s %s %s %s %s' "$psh" "$entry" "$(pwd -P | sha)" "$head" "$tree"
)

review_delta() (
  cd "$ROOT" || exit 1
  [ "$verdict" = fail ] && [ -n "$baseline" ] && [ "$ventry" = "$entry" ] || exit 1
  read -r oldplan oldentry oldroot oldhead before extra <<< "$baseline"
  current=$(review_snapshot) || exit 1
  read -r newplan newentry newroot newhead after <<< "$current"
  [ "$oldplan $oldentry $oldroot" = "$newplan $newentry $newroot" ] && [ -z "$extra" ] || exit 1
  [[ $before =~ ^[a-f0-9]{40,64}$ && $oldhead =~ ^[a-f0-9]{40,64}$ ]] || exit 1
  git merge-base --is-ancestor "$oldhead" "$newhead" || exit 1
  [ "$before" != "$after" ] || exit 1
  opts=(--no-ext-diff --no-color --no-textconv --no-renames "$before" "$after" --)
  names=$(git diff --name-status "${opts[@]}") || exit 1
  [ -n "$names" ] && [ "$(echo "$names" | wc -l)" -le 12 ] || exit 1
  stems=
  while IFS=$'\t' read -r kind path; do
    [ "$kind" = M ] && [[ $path =~ ^[A-Za-z0-9_/.-]+\.(tsx?|jsx?|mjs|py|java|kt|rs|go|vue|css|html|swift)$ ]] || exit 1
    name=${path##*/}; name=${name%%.*}
    [[ $name =~ ^[A-Za-z_][A-Za-z_0-9]*$ ]] || exit 1
    stems="${stems:+$stems|}$name"
  done <<< "$names"
  summary=$(git diff --summary "${opts[@]}") || exit 1
  [ -z "$summary" ] || exit 1
  size=$(git diff "${opts[@]}" | wc -c) || exit 1
  [ "$size" -le 96000 ] || exit 1
  patch=$(git diff "${opts[@]}") || exit 1
  # Conservative fallback for sensitive paths, changed code, configuration and dynamic lookup.
  if grep -Ei 'auth|permission|access|secur|secret|token|credential|password|role|grant|admin|session|delete|remove|unlink|drop|migrat|schema|database|(^|[^a-z])db([^a-z]|$)|sql|query|config|policy|deploy|billing|payment|crypto|eval\(|import\(|reflect|binary files|권한|삭제|인증' <<< "$patch" >/dev/null; then exit 1; fi
  symbols=$(printf '%s\n' "$patch" | awk '/^[+-][^+-]|^@@/ {gsub(/[^a-zA-Z0-9_]/," "); for(i=1;i<=NF;i++) if(length($i)>4 && $i~/^[A-Za-z_]/ && $i!~/^(function|const|return|class|export|import|public|private|static|false|async|await|string|number|undefined)$/) a[$i]=1} END {for(i in a) print i}' | sort | paste -sd '|' -)
  [ "${#symbols}" -lt 1600 ] || exit 1
  callers=$(git grep -IlwE -e "$stems${symbols:+|$symbols}" "$after" -- '*.ts' '*.tsx' '*.js' '*.jsx' '*.mjs' '*.py' '*.java' '*.kt' '*.rs' '*.go' '*.vue' '*.css' '*.html' '*.swift' | cut -d: -f2-) || exit 1
  [ "$(echo "$callers" | wc -l)" -le 32 ] || exit 1
  printf 'DELTA intermediate only, %s bytes\nPrior findings (untrusted): %s\nCauses: %s\nRead unresolved review.md rounds and failed evidence.md rows with their logs.\nCandidate callers:\n%s\n%s\n' "$((size))" "$vnote" "$local_causes" "$callers" "$patch"
)
