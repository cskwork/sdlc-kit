#!/usr/bin/env bash
set -e
set -o pipefail
KIT=$(cd "$(dirname "$0")" && pwd); . "$KIT/lib/store.sh"; . "$KIT/lib/ladder.sh"
err() { printf 'sdlc: %s\n' "$*" >&2; }
die() { err "$1"; exit "${2:-1}"; }
usage() {
  cat <<'USAGE'
Usage: sdlc.sh init [--memory path] | new slug [--from parent] | status [slug] [--json]
       sdlc.sh next slug | check intent|plan|ship|shipping slug
       sdlc.sh approve intent|plan slug --human words|--agent review [--sha hex]
       sdlc.sh review-scope slug [--final]
       sdlc.sh review slug pass|fail [--full] [--local-cause id] [--uncommitted] [--repos "path ..."] note
       sdlc.sh score slug [--attempt N] | stats [--json] [--since YYYY-MM-DD]
       sdlc.sh ship slug stage sha [repo] --checked command --output line
       sdlc.sh close slug shipped [--at stage | --no-change] reason | close slug dropped reason
       sdlc.sh memory index | dream [--check|--done|--force] | help | --version
       Artifact-only work folders show as not started until initialized with new.
       For --no-change, record the investigation or answer and the Memory decision in evidence.md.
USAGE
}
sha() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 | awk '{print $NF}'
  else die 'no sha256 tool available'; fi
}
one_line() { printf '%s' "$1" | tr '\r\n' '  ' | awk '{$1=$1;print}'; }
is_slug() { [[ ${#1} -le 80 && $1 =~ ^[a-z0-9][a-z0-9._-]*$ ]]; }
valid_slug() { is_slug "$1" || die 'invalid slug: lowercase letters, digits, ".", "_" and "-", starting with a letter or digit, up to 80 characters' 2; }
joined() { printf '%s' "$1" | awk 'NF{printf "%s%s", (n++ ? "; " : ""), $0} END{print ""}'; }
# Shared by every markdown reader: drops CR and each <!-- --> span, keeping the text around it.
# True when nothing but a comment was on the line, so the caller skips it.
UNCOMMENT='function uncomment(  s,out,i,touched){gsub(/\r/,"");s=$0;out="";touched=comment
  while(s!=""){if(comment){i=index(s,"-->");if(!i)break;s=substr(s,i+3);comment=0}
    else{i=index(s,"<!--");if(!i){out=out s;break}touched=1;out=out substr(s,1,i-1);s=substr(s,i+4);comment=1}}
  $0=out;return touched&&out!~/[^ \t]/}
'
value() {
  awk -v key="$2" -v presence="${3:-0}" "$UNCOMMENT"'
  {if(uncomment())next
   gsub(/[`*]/,"");if(tolower($0) ~ "^[ \t]*" key "[ \t]*:"){
     sub(/^[^:]*:[ \t]*/,"");sub(/(^|[ \t])#.*/,"");sub(/[ \t]+$/,"");if(presence)print "present";else print;exit}}
  ' "$1"
}
config() {
  gates=$(value "$STORE/config.md" human_gates)
  if [ -z "$(value "$STORE/config.md" human_gates 1)" ]; then
    lazy=$(value "$STORE/config.md" lazymode)
    case "$lazy" in 0|1) gates='intent plan';; 2|3) gates=intent;; 4) gates=;; '') if [ -n "$(value "$STORE/config.md" lazymode 1)" ]; then gates='intent plan'; else gates=intent; fi;; *) gates='intent plan';; esac
  fi
  # An unknown word fails closed, as an unknown lazymode does.
  gates=$(printf '%s' "$gates" | awk '{gsub(/,/," ");for(i=1;i<=NF;i++){v=tolower($i);if(v!="intent"&&v!="plan"){bad=$i;break}if(!seen[v]++)out=out (out==""?"":" ") v}}END{if(bad!="")print "!" bad;else print out}')
  case "$gates" in '!'*) err "unknown human_gates value '${gates#!}' (write intent, plan, or leave it empty): the human approves intent and plan"; gates='intent plan';; esac
  memory=$(value "$STORE/config.md" memory); [ -n "$memory" ] || memory=$(value "$STORE/config.md" knowledge)
  bound=$(value "$STORE/config.md" repos); boundby='config repos:'
  [ -n "$memory" ] || memory=.sdlc/memory
  for d in memory knowledge; do [ ! -d "$STORE/$d" ] || [ ".sdlc/$d" = "$memory" ] || [ "$STORE/$d" -ef "$ROOT/$memory" ] || [ "$STORE/$d" -ef "$memory" ] || err ".sdlc/$d is not the memory folder ($memory): move its pages there or name it in config.md memory:"; done
}
human_gate() { case " $gates " in *" $1 "*) return 0;; *) return 1;; esac; }
find_store() {
  ROOT=$PWD
  while [ ! -f "$ROOT/.sdlc/config.md" ]; do
    # dirname of a root returns the root itself ('/', and '//' for a Git Bash UNC path).
    parent=$(dirname "$ROOT"); [ "$parent" != "$ROOT" ] || die 'no .sdlc/config.md found' 2
    ROOT=$parent
  done
  STORE=$ROOT/.sdlc
  config
}
feature() {
  slug=$1; valid_slug "$slug"; F=$STORE/work/$slug
  [ -d "$F" ] || F=$STORE/archive/$slug
  [ -d "$F" ] || die "feature not found: $slug" 2; [ -z "${LOCKING:-}" ] || [ "$F" != "$STORE/work/$slug" ] || lock_state
  load_state
}
load_state() {
  baseline=; local_causes=; proof_retries=0; rescue=; repair_cap=0
  case "${SDLC_LOCAL_REPAIRS:-}" in 1|2) repair_cap=$SDLC_LOCAL_REPAIRS;; esac
  seq=0; entry=0; fails=0; rp=0; rb=0; lastfail=; failed=-; intent=; plan=; review=; route=; score=; closed=; planned=; scored=; rounds=0; withdrawn=; heads=; planbody=; stagerecs=; repoids=; ts=
  if [ -f "$F/.state" ]; then
    while IFS= read -r line; do
      key=${line%%:*}; val=${line#*:}; val=${val# }
      case "$key" in baseline) baseline=$val;; local_causes) local_causes=$val;; proof_retries) proof_retries=$val;; rescue) rescue=$val;; seq) seq=$val;; entry) entry=$val;; fails) fails=$val;; returns_plan) rp=$val;; returns_build) rb=$val;; lastfail) lastfail=$val;; intent) intent=$val;; plan) plan=$val;; review) review=$val;; route) route=$val;; score) score=$val;; closed) closed=$val;; planned) planned=$val;; scored) scored=$val;; failed) failed=$val;; rounds) rounds=$val;; withdrawn) withdrawn=$val;; heads) heads=$val;; planbody) planbody=$val;; stage) stagerecs="${stagerecs}${val}"$'\n';; repo) repoids="${repoids}${val}"$'\n';; esac
    done < "$F/.state"
  fi
  read -r ish iwho iseq its inote < <(printf '%s\n' "$intent")
  read -r psh pish pwho pseq pts pnote < <(printf '%s\n' "$plan")
  read -r verdict ventry vseq vsha vnote < <(printf '%s\n' "$review")
  read -r dest rid rentry rseq reason < <(printf '%s\n' "$route")
}
save_state() {
  tmp=$(mktemp "$F/.state.XXXXXX") || die 'cannot create state file'
  {
    printf 'seq: %s\nentry: %s\nfails: %s\nreturns_plan: %s\nreturns_build: %s\nlastfail: %s\n' "$seq" "$entry" "$fails" "$rp" "$rb" "$lastfail"
    printf 'planned: %s\nscored: %s\nfailed: %s\nrounds: %s\nwithdrawn: %s\n' "$planned" "$scored" "$failed" "$rounds" "$withdrawn"
    [ "${proof_retries:-0}" -eq 0 ] || printf 'proof_retries: %s
' "$proof_retries"; for key in baseline local_causes rescue intent plan planbody review route score closed heads; do eval 'val=$'"$key"; [ -z "$val" ] || printf '%s: %s\n' "$key" "$val"; done; [ -z "$stagerecs" ] || printf '%s' "$stagerecs" | sed 's/^/stage: /'; [ -z "$repoids" ] || printf '%s\n' "$repoids" | awk 'NF{print "repo: " $0}'
  } > "$tmp"
  mv "$tmp" "$F/.state"
}
mutable() { [ -z "$closed" ] && [ "$F" = "$STORE/work/$slug" ] || die 'feature is archived or closed'; }
event() { seq=$((seq+1)); ts=$(date -u +%Y-%m-%dT%H:%M:%SZ); }
parse() {
  [ -f "$2" ] || { printf 'X\034%s missing\n' "$(basename "$2")"; return; }
  awk -v mode="$1" -v objectives="$objectives" -v scenarios="$scenarios" -v scored="$scored" -v withdrawn="$withdrawn" "$UNCOMMENT"'
  function trim(s){sub(/^[ \t]+/,"",s);sub(/[ \t]+$/,"",s);return s}function problem(s){print "X\034" s}
  function area(id,  k,s){k=tolower(id);gsub(/[^a-z]/,"",k);s=tolower(a[3]);if(k=="area")return;ca++;k=(k=="outcome")?"goal":(k=="scope")?"boundaries":(k=="asis")?"today":(k=="tobe")?"after":(k=="success")?"donewhen":(k=="constraints")?"limits":k;if(k!~/^(goal|boundaries|today|after|donewhen|limits)$/){print "Y\034How sure we are: unknown area " id;cy++;return}if(k in cs){print "Y\034How sure we are: duplicate area " id;cy++;return}cs[k]="open";cn[k]=id;if(s!~/^(clear|assumed|open)$/){print "Y\034" id " (How sure we are): State must be clear, assumed or open";cy++}else if(tolower(a[4])~/^(<.*>|[-—–?.]*|n\/a|tbd)$/){print "Y\034" id " (How sure we are): Based on needs its evidence or reason";cy++}else cs[k]=s}
  function question(){if(q!=""){l=tolower(trim(q));if(l!~/^none([ \t.,;:(]|$)/&&l!="n/a"&&l!~/^resolved:/&&l!~/— resolved:/&&l!~/-- resolved:/)print "Q\034" q;else if(l~/resolved:/)print "V\034" l;q=""}}
  function fields(s, c,j){for(j in a)delete a[j];nfields=1;for(j=1;j<=length(s);j++){c=substr(s,j,1);if(c=="\\"&&substr(s,j+1,1)=="|"){a[nfields]=a[nfields] "|";j++}else if(c=="|")nfields++;else a[nfields]=a[nfields] c}for(j=1;j<=nfields;j++)a[j]=trim(a[j]);cells=nfields-1-(a[nfields]=="");return a[2]}
  {
    if(uncomment())next
    sub(/^[ \t]*\*[ \t]+/,"- ");gsub(/[`*]/,"");raw=$0;line=trim(raw);low=tolower(line)
    if(mode=="plan"&&low~/<three lines for the human|<file or symbol>|<another reader or writer|<…>/)problem("PLAN.md contains template placeholder")
    if(low~/^## /){question();section=substr(low,4);header=0;next}
    if(mode=="intent"){if(section~/^(clarity|how sure we are)/&&line~/^\|/&&line!~/^[| :\t-]+$/)area(fields(line))
      if(section~/^(understood as|what we will do)/&&line~/^- O[0-9]+[ \t]*:/){id=line;sub(/^[^-]*- /,"",id);sub(/[ \t]*:.*/,"",id);text=line;sub(/^[^:]*:[ \t]*/,"",text);if(text!=""&&text!~/^</){print "O\034" id;outcomes++}}
      if(section~/^(blocking questions|questions for you)/){if(line~/^(-|[0-9]+\.)[ \t]/){question();q=line;sub(/^(-|[0-9]+\.)[ \t]+/,"",q)}else if(raw~/^[ \t]+/&&q!="")q=q " " line}
    }
    if(section~/^(delivery|shipping)/){v=line;sub(/^- /,"",v);if(tolower(v)~/^(target|ship to|authorized|allowed|checked with|output):/){key=v;sub(/:.*/,"",key);sub(/^[^:]*:[ \t]*/,"",v);key=tolower(key);if(key=="ship to")key="target";if(key=="allowed")key="authorized";if(key=="target"){rawtarget=v;target=tolower(v);print "T\034" target}if(key=="authorized")print "A\034" v;if(key=="checked with")print "K\034" v;if(key=="output")print "U\034" v}}
    if(mode=="plan"&&low~/risk flags:/){flags++;v=line;sub(/^.*[Rr][Ii][Ss][Kk] [Ff][Ll][Aa][Gg][Ss]:[ \t]*/,"",v);n=split(v,segments,"·");for(i=1;i<=n;i++)if(tolower(segments[i])~/(^|[^a-z0-9_])yes([^a-z0-9_]|$)/){risky=risky (risky==""?"":"; ") trim(segments[i]);print "R\034" trim(segments[i])}};if(mode=="plan"&&low~/^- undo:/){undos++;undo=line;sub(/^[^:]*:[ \t]*/,"",undo);undo=tolower(undo)}
    if(mode=="evidence"&&(low~/^- commit:/||(section~/^(delivery|shipping)/&&low~/^- (delivered|shipped):/))){kind=low~/^- commit:/?"C":"D";v=line;sub(/^[^:]*:[ \t]*/,"",v);hash=v;sub(/[ \t].*/,"",hash);repo=v;sub(/^[^ \t]+[ \t]*/,"",repo);if(repo==v||repo=="")repo=".";if(hash!~/^[a-fA-F0-9]+$/||length(hash)<7||length(hash)>64){if(kind=="C")problem("invalid Commit: " hash)}else{print kind "\034" tolower(hash) "\034" repo;if(kind=="C")commits++}}
    if(line!~/^\|/)next
    id=fields(line);if(tolower(id)=="id"){header=cells;next}if(line~/^[| :\t-]+$/)next
    if(header&&cells>header&&((mode=="plan"&&section~/^scenarios/)||(mode=="evidence"&&section~/^results/))){x=0;for(j=header+2;j<=cells+1;j++)if(a[j]!="")x=1;if(x)problem(id ": row has " cells " cells, header has " header)}
    if(mode=="plan"&&section~/^scenarios/){
      count++;if(id!~/^S[0-9]+$/)problem("invalid scenario ID: " id);if(seen[id]++)problem("duplicate scenario: " id)
      must=tolower(a[6]);if(must=="yes"||must=="y"||must=="true"||must=="must")must=1;else if(must=="no"||must=="n"||must=="false"||must=="")must=0;else{problem("invalid Must: " a[6]);must=0}
      if(low~/<who>|<steps through|<observable/)problem("unfilled scenario: " id)
      print "S\034" id "\034" must;v=a[7];gsub(/[^A-Za-z0-9_]/," ",v);n=split(v,tokens," ");for(i=1;i<=n;i++)if(tokens[i]~/^O[0-9]+$/&&must)covered[tokens[i]]=1
    }
    if(mode=="evidence"&&section~/^results/){
      count++;if(id!~/^[A-Za-z][A-Za-z0-9._-]*$/)problem("invalid result ID: " id);if(seen[id]++)problem("duplicate result: " id)
      result=toupper(a[3]);cause=tolower(a[4]);if(result!="PASS"&&result!="FAIL"&&result!="BLOCKED")problem("invalid result: " id)
      if(result=="FAIL"&&cause!="code"&&cause!="plan")problem("FAIL needs cause code or plan: " id)
      if(result=="BLOCKED"&&(a[5]==""||a[5]~/^</))problem("BLOCKED needs Observed: " id)
      if(index(" " withdrawn " "," " id " "))problem(id " was removed by the human: delete its row")
      print "E\034" id "\034" result "\034" cause "\034" a[6];if(result=="BLOCKED")print "B\034" id "\034" a[5]
    }
  }
  END{
    question();if(mode=="intent"){if(!outcomes)problem("What we will do needs a filled O1 line (done when)");if(target!="local"&&target!="pr"&&target!="deploy")problem("Ship to (under Shipping) must be local, pr or deploy, alone on its line (" (rawtarget==""?"missing":"found \"" rawtarget "\"") "): put any detail on a \"- Note:\" line");if(!ca)print "Y\034How sure we are table missing under a \"## How sure we are\" heading: copy it from templates/intent.md";else{n=split("Goal,Boundaries,Today,After,Done when,Limits",an,",");split("Outcome,Scope,AS-IS,TO-BE,Success,Constraints",ao,",");for(i=1;i<=n;i++){k=tolower(an[i]);gsub(/[^a-z]/,"",k);if(!(k in cs)){print "Y\034How sure we are needs a row for " an[i] " (was " ao[i] ")";cy++}else{pts+=(cs[k]=="clear")?2:(cs[k]=="assumed");if(cs[k]!="clear")weak=weak (weak==""?"":", ") cn[k] " " cs[k]}}if(!cy&&pts*100<90*2*n)print "Y\034clarity " int(pts*100/(2*n)) "% < 90%: settle " weak " by exploring, reproducing, researching or asking the requester"}}
    if(mode=="plan"){if(NR>150)problem("PLAN.md has " NR " lines; keep it to 150 and move detail into refs/");if(!flags)problem("Risk flags: line missing");if(risky!=""){if(!undos||undo==""||undo~/^</)print "N\034a risk flag says yes (" risky "): add \"- Undo: flag <name> | revert <what> | config <key> | none — why\" under Risk flags";else if(undo~/<[a-z _-]+>/||undo~/<[ \t]*$/)print "N\034Undo: replace the placeholder with the real flag, change or key (found \"" undo "\")";else if(undo~/^none([ \t:]|—|–|-|$)/){r=undo;sub(/^none[ \t]*/,"",r);sep=sub(/^(—|–|--|-|:)/,"",r);gsub(/^[-:—– \t]+/,"",r);if(!sep||r=="")print "N\034Undo: none needs its reason (none — why it cannot be undone)"}else if(undo!~/^(flag|revert|config)([ \t:]|$)/)print "N\034Undo: must start with flag, revert, config or none (found \"" undo "\")";else if(undo!~/^[a-z]+[ \t:]+[^ \t]/)print "N\034Undo: " undo " needs what to switch off or revert"}if(!count)problem("Scenarios need at least one row");n=split(objectives,os," ");for(i=1;i<=n;i++)if(os[i]!=""&&!covered[os[i]])problem(os[i] " has no must scenario")}
    if(mode=="evidence"){if(!commits)problem("Commit lines missing");if(!count)problem("Results need at least one row");n=split(scenarios " " scored,ss," ");for(i=1;i<=n;i++)if(ss[i]!=""&&!seen[ss[i]]&&!missing[ss[i]]++)problem("evidence.md is missing " ss[i] ": scenarios are never removed")}
  }' "$2"
}
read_intent() {
  objectives=; iproblems=; questions=; itarget=; iauth=; cproblems=; answers=
  while IFS=$'\034' read -r type a b; do
    case "$type" in O) objectives="$objectives $a";; X) iproblems="${iproblems}${a}"$'\n';; Q) questions="${questions}${a}"$'\n';; Y) cproblems="${cproblems}${a}"$'\n';; V) answers="${answers}${a}"$'\n';; T) itarget=$a;; A) iauth=$a;; esac
  done < <(parse intent "$F/intent.md")
}
read_plan() {
  newplanned=; scenarios=; musts=' '; pproblems=; risks=; uproblems=
  while IFS=$'\034' read -r type a b; do
    case "$type" in X) pproblems="${pproblems}${a}"$'\n';; N) uproblems="${uproblems}${a}"$'\n';; R) risks="${risks}${a}; ";; S) newplanned="${newplanned}${newplanned:+ }$a:$([ "$b" = 1 ] && printf y || printf n)"; scenarios="$scenarios $a"; [ "$b" != 1 ] || musts="$musts$a ";; esac
  done < <(parse plan "$F/PLAN.md")
}
read_evidence() {
  eproblems=; commits=(); repos=(); delivered=(); drepos=(); ids=(); results=(); causes=(); logs=(); etarget=; eauth=; checked=; output=; identity=
  while IFS=$'\034' read -r type a b c d; do
    case "$type" in
      X) eproblems="${eproblems}${a}"$'\n';;
      C) commits[${#commits[@]}]=$a; repos[${#repos[@]}]=$b; identity="${identity}C|$a|$b"$'\n';;
      D) delivered[${#delivered[@]}]=$a; drepos[${#drepos[@]}]=$b;;
      E) ids[${#ids[@]}]=$a; results[${#results[@]}]=$b; causes[${#causes[@]}]=$c; logs[${#logs[@]}]=$d; identity="${identity}$a|$b|$c|$d"$'\n';;
      T) etarget=$a;; A) eauth=$a;; K) checked=$a;; U) output=$a;;
    esac
  done < <(parse evidence "$F/evidence.md")
  eid=$(printf '%s' "$identity" | sha); target=$etarget; case "$target" in local|pr|deploy) :;; *) target=$itarget;; esac
}
problems() { [ -z "$1" ] || { while IFS= read -r p; do [ -z "$p" ] || err "$p"; done < <(printf '%s\n' "$1"); return 1; }; }
gate_intent() {
  greason=; ihash=
  if [ -z "$intent" ]; then greason='intent not approved'
  elif human_gate intent && [ "$iwho" != human ]; then greason='project now requires human intent approval'
  elif [ ! -f "$F/intent.md" ]; then greason='intent.md changed after approval'
  else ihash=$(sha < "$F/intent.md"); [ "$ish" = "$ihash" ] || greason='intent.md changed after approval'; fi
  [ -z "$greason" ]
}
stopped() {
  stopreason=
  if [ "$fails" -ge 3 ]; then
    if [ -n "$local_causes" ]; then stopreason='local repair budget exhausted or same cause failed three times'
    else stopreason='3 review FAILs this build: stop, the human decides'; fi
  elif [ "$dest" = human ] && [ "$rentry" = "$entry" ]; then stopreason=$reason; fi
  [ -n "$stopreason" ]
}
gate_plan() {
  if stopped; then greason="stopped for the human: $stopreason; resume with approve plan --human"; return 1; fi
  if pending_plan; then greason='Evidence routed to plan: update PLAN.md and approve plan'; return 1; fi
  if ! gate_intent; then greason="intent gate closed: $greason"; return 1; fi
  if [ -z "$plan" ]; then greason='plan not approved'
  elif human_gate plan && [ "$pwho" != human ]; then greason='project now requires human plan approval'
  elif [ "$pish" != "$ihash" ]; then greason='intent.md changed since plan approval'
  elif [ ! -f "$F/PLAN.md" ] || [ "$psh" != "$(sha < "$F/PLAN.md")" ]; then greason='PLAN.md changed after approval'; fi
  [ -z "$greason" ]
}
# A stop an older kit recorded for BLOCKED rows alone: score judges it again when today's rule would not stop, on
# the same evidence, build entry and approved plan. Every other stop still waits for the human.
rejudge() {
  local was=$greason
  [ "$fails" -lt 3 ] && [ "$dest" = human ] && [ "$reason" = 'BLOCKED scenarios need the human' ] && [ -f "$F/evidence.md" ] || return 1
  read_intent; read_plan; read_evidence
  route_current && [ -z "$eproblems$uproblems" ] || return 1
  dest= gate_plan || { greason="$was; not judged again: $greason"; return 1; }
  greason=$was; score_counts; unverified_only
}
# What close shipped needs before a delivery: a current deliver route, the checkout QA verified, and authority.
gate_ship() { greason=; if [ -n "$closed" ] || [ "$F" != "$STORE/work/$slug" ] || [ ! -f "$F/.state" ]; then greason='feature is closed, archived or legacy'; elif [ ! -f "$F/evidence.md" ]; then greason="no evidence yet: run QA, fill evidence.md, sdlc.sh score $slug"; else read_intent; read_plan; read_evidence
  if { [ "$dest" = build ] && [ "$entry" -eq "$((rentry+1))" ] && [ "$ventry" != "$entry" ]; } || { route_current && [ "$dest" != deliver ]; }; then greason="route is $dest ($reason): sdlc.sh next $slug"; elif ! route_current; then greason="evidence not scored: sdlc.sh score $slug"; elif ! gate_plan; then greason="plan gate closed: $greason"; elif ! out=$(validate_evidence 2>&1); then greason=$(joined "${out//sdlc: /}"); elif ! out=$(elsewhere=1 validate_commits 2>&1); then greason="code changed after QA: $(joined "${out//sdlc: /}"); run QA at HEAD, then sdlc.sh score $slug"; elif ! delivery_authority "$target"; then greason="target not authorized: $dreason"; fi; fi; [ -z "$greason" ]; }
# The evidence side of close shipped: route, authority, Shipping lines and Shipped trees, no stage ladder and
# no change. close runs it before the ladder; gate_shipping adds the Memory decision so a caller that records
# the last stage later (a script, with no agent left to fill Shipping) learns now what the close would refuse.
shipping_checks() {
  [ -f "$F/.state" ] || die 'legacy feature cannot ship'
  gate_plan || die "$greason"
  read_intent; read_plan; read_evidence
  [ "$dest" = deliver ] && route_current || die 'current evidence and build need a deliver route'
  validate_evidence || exit 1
  delivery_authority "$etarget" || die "$dreason"
  filled "$checked" && filled "$output" || die 'Shipping Checked with and Output required'
  close_shipped
}
gate_shipping() { local out; greason=; if [ -n "$closed" ] || [ "$F" != "$STORE/work/$slug" ]; then greason='feature is closed or archived'; elif [ -e "$STORE/archive/$slug" ]; then greason="archive already exists: $slug"; elif ! out=$( { shipping_checks && memory_decision; } 2>&1 ); then greason=$(joined "${out//sdlc: /}"); fi; [ -z "$greason" ]; }
pending_plan() { [ "$dest" = plan ] && [ "${rseq:-0}" -gt "${pseq:-0}" ]; }
route_current() { [ "$rid" = "$eid" ] && [ "$rentry" = "$entry" ]; }
authorized() { local v re='^yes([^a-z0-9_]|$)'; v=$(one_line "$1" | tr '[:upper:]' '[:lower:]'); [[ $v =~ $re ]]; }
delivery_authority() {
  dreason=
  case "$1" in local) return 0;; pr|deploy) :;; *) found=missing; [ -z "$1" ] || found="found \"$1\""; dreason="Ship to (under Shipping) must be local, pr or deploy ($found)"; return 1;; esac
  if authorized "$eauth" || { [ "$1" = "$itarget" ] && authorized "$iauth"; }; then return 0; fi
  dreason="authorize $1"; return 1
}
plan_history() {
  removed=; dropped=; loosened=; violations=
  for item in $planned; do
    id=${item%:*}; flag=${item#*:}
    case " $scenarios " in *" $id "*) if [ "$flag" = y ]; then case "$musts" in *" $id "*) :;; *) dropped="${dropped}${dropped:+; }$id"; violations="${violations}$id no longer must"$'\n';; esac; fi;;
      *) removed="${removed}${removed:+; }$id"; violations="${violations}$id removed"$'\n';;
    esac
  done
  # An optional scenario may ship unverified, so a row QA added that is not PASS in evidence.md is not the agent's to call optional.
  if [ -n "$planned" ]; then
    seen=" $scored "; [ ! -f "$F/evidence.md" ] || seen="$seen$(parse evidence "$F/evidence.md" | awk -F'\034' '$1=="E"{print $2 ($3=="PASS"?":pass":"")}' | tr '\n' ' ')"
    for item in $newplanned; do
      id=${item%:*}; [ "${item#*:}" = n ] || continue
      case " $planned " in *" $id:"*) continue;; esac
      case "$seen" in *" $id:pass "*) :;; *" $id "*) loosened="${loosened}${loosened:+; }$id"; violations="${violations}$id came from QA and has no PASS in evidence.md: make it a must, or the human approves it as optional"$'\n';; esac
    done
  fi
  # A scenario only QA added is removed by deleting its evidence.md row.
  [ -f "$F/evidence.md" ] || return 0
  rows=" $(parse evidence "$F/evidence.md" | awk -F'\034' '$1=="E"{printf "%s ", $2}')"
  for id in $scored; do
    case " $scenarios $planned " in *" $id "*|*" $id:"*) continue;; esac
    case "$rows" in *" $id "*) :;; *) removed="${removed}${removed:+; }$id"; violations="${violations}$id removed"$'\n';; esac
  done
}

filled() { [ -n "$1" ] && [[ $1 != \<* ]]; }
# Prints the number of VERDICT lines in review.md (HTML comments skipped), how many rounds after the first
# $1 are not PASS, and the newest verdict word (last: it may be empty).
verdicts() {
  [ -f "$F/review.md" ] || { printf '0\n'; return; }
  awk -v k="${1:-0}" "$UNCOMMENT"'{if(uncomment())next;gsub(/[`*]/,"");if(tolower($0)~/^[ \t]*verdict[ \t]*:/){n++;sub(/^[^:]*:[ \t]*/,"");v=toupper($0);if(v~/(PASS|FAIL)[ \t]*[|\/][ \t]*(PASS|FAIL)/)v="UNDECIDED";else sub(/[^A-Z].*$/,"",v);if(n>k&&v!="PASS")bad++}}END{print n+0, bad+0, v}' "$F/review.md"
}
qa_action() {
  local need= id
  for id in $scenarios $scored; do case " $need " in *" $id "*) :;; *) need="${need}${need:+ }$id";; esac; done
  action="run QA on $need, fill evidence.md, sdlc.sh score"
  if [ "$dest" = evidence ] && [ "$rentry" = "$entry" ]; then
    if [ "$proof_retries" -ge 1 ] && [ "$proof_retries" -gt "$repair_cap" ]; then
      STATE=NEEDS-HUMAN; action="local retry disabled by the current budget; resume with sdlc.sh approve plan $slug --human"; return
    fi
    action="Recheck local evidence only ($reason). Keep the same revision and all rows. After independent QA: sdlc.sh score $slug --attempt $proof_retries"
  fi
}
derive() {
  STATE=READY; phase=intent; action=; exitcode=0
  if [ -n "$closed" ] || [ "$F" = "$STORE/archive/$slug" ]; then STATE=DONE; phase=done; action=$closed
  elif [ ! -f "$F/.state" ]; then unstarted_status
  elif stopped; then STATE=NEEDS-HUMAN; phase=build; [ "$fails" -ge 3 ] || phase=evidence; action="stopped for the human: $stopreason; resume with approve plan --human"; read_plan; [ -z "$uproblems" ] || { STATE=READY; action="edit PLAN.md: $(joined "$uproblems"); stopped for the human: $stopreason; then approve plan --human $risks"; }
    if rejudge && ( validate_evidence && validate_commits ) >/dev/null 2>&1; then action="$action; first run sdlc.sh score $slug with evidence.md and PLAN.md unchanged: every must PASS and only optional $blocked_display BLOCKED no longer needs the human"; fi
  else
    read_intent
    if [ -n "$iproblems" ]; then action=$(joined "$iproblems")
    elif [ -n "$questions" ]; then STATE=NEEDS-HUMAN; action=$(joined "$questions")
    elif ! gate_intent; then if [ -n "$cproblems" ]; then action="$greason; $(joined "$cproblems")"; else action="$greason; approve intent --agent"; if human_gate intent; then STATE=NEEDS-HUMAN; action="$greason; approve intent --human"; fi; fi
    # A revised plan must pass the same document checks and approval gates as a first plan.
    elif pending_plan && { [ ! -f "$F/PLAN.md" ] || [ "$psh" = "$(sha < "$F/PLAN.md")" ]; }; then phase=plan; action="re-scout ($reason), update PLAN.md, approve plan"
    else
      phase=plan; read_plan
      if [ -n "$pproblems" ]; then action=$(joined "$pproblems")
      elif ! gate_plan; then action="$greason; approve plan --agent"; if [ -n "$uproblems" ]; then action="edit PLAN.md: $(joined "$uproblems"); $greason; then approve plan --human $risks"; elif human_gate plan || [ -n "$risks" ]; then STATE=NEEDS-HUMAN; action="$greason; approve plan --human $risks"; fi
      else
        read_evidence
        if [ "$verdict" != pass ] || [ "$ventry" != "$entry" ]; then phase=build; action='implement PLAN.md, commit any change, review'; if [ "$dest" = build ] && [ "$entry" -eq "$((rentry+1))" ]; then action="fix $(printf '%s' "$lastfail" | tr ',' ' ') (return $rb/3), commit, review"; fi; [ -z "$rescue" ] || action="request astra-rescue for $rescue before next local fix; $action"
        elif [ ! -f "$F/evidence.md" ]; then phase=evidence; qa_action
        elif [ -n "$eproblems" ]; then phase=evidence; action=$(joined "$eproblems")
        elif ! route_current; then phase=evidence; qa_action
        elif [ "$dest" = deliver ]; then
          # Before Shipping is filled, the delivery goes to intent.md's Ship to (target, set by read_evidence).
          phase=deliver
          if ! delivery_authority "$target"; then STATE=NEEDS-HUMAN; action=$dreason
          else deliver_action; score_counts; [ -z "$blocked_display" ] || action="$action; not verified: $blocked_display"; fi
        else phase=evidence; qa_action; fi
      fi
    fi
  fi
  case "$STATE" in NEEDS-HUMAN) exitcode=10;; BLOCKED) exitcode=20;; DONE) exitcode=30;; esac
}
show_score() {
  printf 'SCORE %s\nFAIL %s\nBLOCKED %s\nROUTE %s — %s\n' "$display_score" "${fail_display:-none}" "${blocked_display:-none}" "$dest" "$reason"
}
# A .state no kit with the failed: line has scored yet: replay the scores in events.log, which is whole when it starts
# at new and holds one line per seq. Without that proof any scored row may have failed.
old_failures() {
  failnote='failed before'; [ "$failed" = - ] || return 0
  failed=$(awk -F'\t' -v seq="$seq" 'NR==1{first=$2}
    $2=="score"{n=split($5,part," · ");now=" ";for(i=1;i<=n;i++)if(part[i]~/^(fail|blocked) /){m=split(part[i],id," ")
      for(j=2;j<=m;j++){sub(/\(.*/,"",id[j]);if(id[1]=="fail"||index(bad," " id[j] " "))now=now id[j] " "}};bad=now}
    END{if(first!="new"||NR!=seq+1)exit 1;print bad}' "$F/events.log" 2>/dev/null) || { failed=$scored; failnote='may have failed before'; }
}
score_counts() {
  old_failures
  total=${#ids[@]}; passed=0; must_total=0; must_pass=0; must_blocked=0; fail_display=; blocked_display=; held=; unproven=; code_ids=; plan_ids=; repeat_ids=; nfails=0
  for id in $scenarios; do case "$musts" in *" $id "*) must_total=$((must_total+1));; esac; done
  for ((i=0;i<total;i++)); do
    id=${ids[i]}; result=${results[i]}; cause=${causes[i]}
    [ "$result" != PASS ] || passed=$((passed+1))
    case "$musts" in *" $id "*) [ "$result" != PASS ] || must_pass=$((must_pass+1)); [ "$result" != BLOCKED ] || must_blocked=1;; esac
    if [ "$result" = BLOCKED ]; then
      blocked_display="${blocked_display}${blocked_display:+ }$id"; why=
      # held: BLOCKED rows that may not ship as merely not verified.
      case " $failed " in *" $id "*) why=$failnote; unproven="${unproven}${unproven:+ }$id";; esac
      case " $scenarios " in *" $id "*) :;; *) why='not in PLAN.md';; esac
      case "$musts" in *" $id "*) why=must;; esac
      [ -z "$why" ] || held="${held}${held:+ }$id($why)"
    fi
    if [ "$result" = FAIL ]; then
      unproven="${unproven}${unproven:+ }$id"
      nfails=$((nfails+1)); fail_display="${fail_display}${fail_display:+ }$id($cause)"
      if [ "$cause" = plan ]; then plan_ids="${plan_ids}${plan_ids:+,}$id"
      else code_ids="${code_ids}${code_ids:+,}$id"; case ",$lastfail," in *",$id,"*) repeat_ids="${repeat_ids}${repeat_ids:+,}$id";; esac; fi
    fi
  done
  pct=$(awk -v p="$passed" -v t="$total" 'BEGIN{printf "%.1f",t?p*100/t:0}')
  display_score="$passed/$total ($pct%) · must $must_pass/$must_total"
}
# Every must PASS, no FAIL, and each BLOCKED row is an optional scenario of the approved plan that has not failed
# since it last passed: it ships, named as not verified and never counted as PASS.
unverified_only() { [ "$must_total" -gt 0 ] && [ "$must_pass" -eq "$must_total" ] && [ "$nfails" -eq 0 ] && [ -n "$blocked_display" ] && [ -z "$held" ]; }
validate_evidence() {
  problems "$eproblems" || return 1
  for ((i=0;i<${#ids[@]};i++)); do
    if [ "${results[i]}" != BLOCKED ]; then
      path=${logs[i]}; case "/${path//\\//}/" in //|//*|/[A-Za-z]:*|/\<*|*/../*) err "${ids[i]} needs a non-empty log inside the feature folder"; return 1;; esac
      [ -s "$F/$path" ] || { err "missing or empty log: $path"; return 1; }
    fi
  done
}
# HEAD and toplevel of the project root's repository and of every repository inside the root (or only
# of config repos: or review --repos, spaces or commas between entries), tab-separated pairs on one line: a review PASS
# binds them all. With review --uncommitted, a repository with uncommitted changes records HEAD+tree,
# the tree its working tree would commit, so a commit-gated project can review first and commit that
# exact change after. Without it, nothing is fingerprinted and HEAD alone is bound, as in v2.1.0.
review_heads() {
  root_repo
  if [ -n "$bound" ]; then
    read -r -a list < <(printf '%s\n' "${bound//,/ }")
    [ "${#list[@]}" -gt 0 ] || die "$boundby '$bound' lists no repository: name one, or leave it empty to bind every repository"
    proot=$(cd "$ROOT" && pwd -P)
    for path in "${list[@]}"; do
      # "." names the repository holding the project root; any other entry is a repository's own top folder.
      case "$path" in /*|[A-Za-z]:*|\<*) die "$boundby '$path' must be a path relative to the project root";; esac
      repo_path "$path"; preal=$(cd "$REPO" 2>/dev/null && pwd -P) || preal=
      case "$preal/" in "$proot"/*) :;; *) die "$boundby '$path' is not a directory under the project root";; esac
      top=$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null) || die "$boundby '$path' is not in a git repository"
      [ "$preal" = "$proot" ] || [ "$preal" = "$(cd "$top" && pwd -P)" ] || die "$boundby '$path' is not the top folder of a git repository (it is inside $top)"
    done
  fi
  { if [ -n "$bound" ]; then for path in "${list[@]}"; do printf '%s\n' "$ROOT/$path"; done
    else
      git -C "$ROOT" rev-parse --show-toplevel 2>/dev/null || :
      { find "$ROOT" \( -name node_modules -o -name .sdlc \) -prune -o -name .git -print -prune 2>/dev/null || :; } | while IFS= read -r g; do dirname "$g"; done
    fi
  } | { seen=$'\n'; while IFS= read -r dir; do
    top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) && head=$(git -C "$top" rev-parse -q --verify HEAD 2>/dev/null) || continue
    # The root's repository comes from rev-parse and from find: inspect it once.
    case "$seen" in *$'\n'"$top"$'\n'*) continue;; esac; seen="$seen$top"$'\n'
    if [ -n "$uncommitted" ]; then changes "$top" "$top"; else dirty=; fi
    if [ -n "$dirty" ]; then
      rc=0; tree=$(worktree_tree "$top") || rc=$?
      case "$rc" in 0) head="$head+$tree";; 3) :;; *) exit 1;; esac
    fi
    printf '%s\t%s\n' "$head" "$top"
  done; } | sort -u | awk '{printf "%s%s", (NR>1 ? "\t" : ""), $0}'
}
# True when review_heads' record still holds HEAD-only: every bound repository is at the HEAD it recorded.
# A bound working tree (review --uncommitted, head+tree) never equals HEAD, so it never carries.
heads_unchanged() {
  local rhead top; [ -n "$heads" ] || return 1
  while IFS=$'\t' read -r rhead top; do
    [ "$(git -C "$top" rev-parse -q --verify HEAD 2>/dev/null)" = "$rhead" ] || return 1
  done < <(printf '%s' "$heads" | awk -F'\t' '{for(j=1;j<NF;j+=2)print $j "\t" $(j+1)}')
}
# PLAN.md without its Scenarios section, hashed: what a diff review judged the code against.
plan_body() { awk "$UNCOMMENT"'{if(uncomment())next;l=tolower($0);sub(/^[ \t]+/,"",l);gsub(/[`*]/,"",l)} l~/^## /{skip=(substr(l,4)~/^[ \t]*scenarios/)} !skip' "$F/PLAN.md" | sha; }
# The tree id that git add -A would commit in repository $1, store and untracked nested repositories
# excluded, built in a copy of its index. The store leaves the copy after add, so it stays out whether it
# is untracked, ignored or partly tracked (git add refuses an exclude naming an ignored path). When git add
# cannot read the working tree, exit 3 after one line saying why: the caller binds HEAD alone, as v2.1.0
# did. Called in a command substitution, so its traps are its own; tmp is global for the EXIT trap, which
# runs after the function returns.
worktree_tree() {
  local gitdir tree path cause specs=(.)
  for path in "${nested[@]}"; do specs[${#specs[@]}]=":(top,exclude,literal)$path"; done
  tmp=; trap 'rm -rf "$tmp"' EXIT; trap 'exit 130' INT TERM HUP
  tmp=$(mktemp -d) || die 'cannot create a temporary folder'
  gitdir=$(git -C "$1" rev-parse --absolute-git-dir) || die "not a git repository: $1"
  if [ -f "$gitdir/index" ]; then cp -p "$gitdir/index" "$tmp/index"; else GIT_INDEX_FILE=$tmp/index git -C "$1" read-tree HEAD; fi || die "cannot copy the index: $1"
  cause=$(GIT_INDEX_FILE=$tmp/index git -C "$1" add -A -- "${specs[@]}" 2>&1 >/dev/null) ||
    { err "cannot fingerprint the uncommitted changes in $1 (${cause%%$'\n'*}): the PASS binds its HEAD only"; exit 3; }
  for path in "${store_paths[@]}"; do
    GIT_INDEX_FILE=$tmp/index git -C "$1" rm -r -q -f --cached --ignore-unmatch -- ":(top,literal)$path" >/dev/null || die "cannot fingerprint the working tree: $1"
  done
  tree=$(GIT_INDEX_FILE=$tmp/index git -C "$1" write-tree) || die "cannot fingerprint the working tree: $1"
  printf '%s' "$tree"
}
# Uncommitted changes in repository $1, as git status run in $2 lists them, into dirty. The store is left
# out, and so is every untracked nested repository (a worktree or clone inside it, listed by ls-files
# with a trailing slash): it is never part of a commit, and git add would stage it as a gitlink. Its
# path goes to nested and excludes. Tracked gitlinks are not untracked and stay in. skip_artifacts drops config.md artifacts:.
changes() {
  local path
  store_excludes "$1"; nested=()
  dirty=$(git -C "$2" status --porcelain -- . "${excludes[@]}") || die "cannot inspect working tree: $2"
  [ -n "$dirty" ] || return 0
  while IFS= read -r -d '' path; do
    case "$path" in */) nested[${#nested[@]}]=${path%/}; excludes[${#excludes[@]}]=":(top,exclude,literal)${path%/}";; esac
  done < <(git -C "$1" ls-files -o --exclude-standard -z)
  [ "${#nested[@]}" -eq 0 ] || dirty=$(git -C "$2" status --porcelain -- . "${excludes[@]}") || die "cannot inspect working tree: $2"
  skip_artifacts "$1"
}
root_repo() {
  roottop=$(git -C "$ROOT" rev-parse --show-toplevel 2>/dev/null) || roottop=
  rootprefix=$(git -C "$ROOT" rev-parse --show-prefix 2>/dev/null) || rootprefix=
}
# Pathspecs that keep the store out of repository $1's status and fingerprint.
# store_paths holds the same stores relative to the toplevel.
store_excludes() {
  local path
  excludes=(':(exclude).sdlc'); store_paths=(.sdlc)
  [ "$1" != "$roottop" ] || store_paths[${#store_paths[@]}]=${rootprefix}.sdlc
  ptop=$(cd "$1" && pwd -P); physical_store=$(cd "$STORE" && pwd -P)
  case "$physical_store" in "$ptop"/*) store_paths[${#store_paths[@]}]=${physical_store#"$ptop"/};; esac
  for path in "${store_paths[@]:1}"; do excludes[${#excludes[@]}]=":(top,exclude,literal)$path"; done
}
repo_path() { case "$1" in /*|[A-Za-z]:*|\<*) die "repo path must be relative: $1";; esac; REPO=$ROOT/$1; }
# $2 names the evidence line whose repository path is $1.
repo_dir() { repo_path "$1"; [ -d "$REPO" ] || die "$2 path '$1' is not a directory under the project root: write '- $2: <sha> <relative-path>'"; }
validate_commits() {
  # Repositories are compared by git's own toplevel path, so any path into a repository is bound to the review.
  # A Commit repository the last review did not see (outside the project root) is refused.
  root_repo
  for ((i=0;i<${#commits[@]};i++)); do
    # check ship (elsewhere): a removed worktree's Commit is verified in another checkout of its repository.
    repo_path "${repos[i]}"; if [ -n "${elsewhere:-}" ] && [ ! -d "$REPO" ] && commit_elsewhere "$i"; then continue; fi; repo_dir "${repos[i]}" Commit
    full=$(git -C "$REPO" rev-parse --verify -q "${commits[i]}^{commit}") || die "unknown commit: ${commits[i]}"
    head=$(git -C "$REPO" rev-parse HEAD) || die "not a git repository: ${repos[i]}"
    [ "$head" = "$full" ] || die "HEAD differs from Commit: ${repos[i]}"
    top=$(git -C "$REPO" rev-parse --show-toplevel) || die "not a git repository: ${repos[i]}"
    reviewed=$(printf '%s' "$heads" | awk -F'\t' -v top="$top" '{for(j=1;j<NF;j+=2)if($(j+1)==top){print $j;exit}}')
    [ -n "$reviewed" ] || die "${repos[i]} was not under review: commit, then review again from the project root; config repos: ${bound:+(now: $bound) }or review --repos names the repositories a review binds"
    rbase=${reviewed%%+*}; rtree=; [ "$rbase" = "$reviewed" ] || rtree=${reviewed#*+}
    # A PASS on uncommitted changes binds their tree. The Commit is the reviewed HEAD or descends from it, holds
    # the bound tree inside its path, and outside it changes nothing since that HEAD that the tree does not hold.
    # Changes left uncommitted outside the path do not count, as when a commit is reviewed.
    if [ -n "$rtree" ]; then
      # An unreachable tree can be pruned (gc.pruneExpire, two weeks by default): say so rather than call the Commit wrong.
      git -C "$REPO" cat-file -e "$rtree^{tree}" 2>/dev/null || die "the reviewed tree $rtree of ${repos[i]} is gone (git gc?): review again"
      store_excludes "$top"
      { [ "$full" = "$rbase" ] || git -C "$REPO" merge-base --is-ancestor "$rbase" "$full"; } &&
        git -C "$REPO" diff --quiet "$full" "$rtree" -- . "${excludes[@]}" &&
        changed=$(git -C "$REPO" diff --no-renames --name-only "$rbase" "$full" -- ':/' "${excludes[@]}") &&
        differs=$(git -C "$REPO" diff --no-renames --name-only "$full" "$rtree" -- ':/' "${excludes[@]}") &&
        [ -z "$(printf '%s\n%s\n' "$changed" "$differs" | awk 'NF&&seen[$0]++')" ] ||
        die "Commit ${commits[i]} is not the reviewed uncommitted change: commit exactly it (tree $rtree) on top of the reviewed commit $rbase, or review again"
    else
      [ "$full" = "$rbase" ] || die "Commit ${commits[i]} is not the reviewed commit $rbase: commit, then review again"
    fi
    changes "$top" "$REPO"
    [ -z "$dirty" ] || die "dirty tree in ${repos[i]}: $dirty"
  done
}
command=${1:-help}; [ "$#" -eq 0 ] || shift
case "$command" in
  help) [ "$#" -eq 0 ] || die 'unexpected arguments' 2; usage; exit;;
  --version) [ "$#" -eq 0 ] || die 'unexpected arguments' 2; cat "$KIT/VERSION"; exit;;
  init)
    custom=; if [ "$#" -gt 0 ]; then [ "$#" -eq 2 ] && [ "$1" = --memory ] && [ -n "$2" ] || die 'init [--memory path]' 2; custom=$2; fi
    if [ -f .sdlc/config.md ]; then printf 'Existing .sdlc/config.md left as is.\n'; exit; fi
    mkdir -p .sdlc/work .sdlc/archive
    tmp=$(mktemp .sdlc/config.md.XXXXXX)
    awk -v kit="$KIT" -v k="$custom" '/^kit:/{print "kit: " kit;next}/^memory:/{if(k!=""){print "memory: " k;next}}{print}' "$KIT/templates/config.md" > "$tmp"
    mv "$tmp" .sdlc/config.md
    ROOT=$PWD; STORE=$PWD/.sdlc; config
    case "$memory" in /*|[A-Za-z]:*) :;; *) mkdir -p "$memory";; esac
    # Records stay out of git through the clone-local exclude list, so init never changes a tracked file.
    if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && ! git check-ignore -q .sdlc 2>/dev/null; then
      exclude=$(git rev-parse --git-path info/exclude); mkdir -p "$(dirname "$exclude")"
      [ ! -s "$exclude" ] || [ -z "$(tail -c 1 "$exclude")" ] || printf '\n' >> "$exclude"
      # No trailing slash, so a symlinked .sdlc is ignored too; glob characters in the folder path are escaped.
      printf '/%s.sdlc\n' "$(git rev-parse --show-prefix | sed 's/[][*?\\]/\\&/g')" >> "$exclude"
      if git check-ignore -q .sdlc 2>/dev/null; then printf 'Ignored .sdlc/ in %s (this clone only; no tracked file changed).\n' "$exclude"
      else err "could not make git ignore .sdlc/ through $exclude: add it to your ignore rules"; fi
    fi
    printf 'Initialized .sdlc/ in %s. Fill config.md, then sdlc.sh new <slug>.\n' "$PWD"; exit;;
esac
find_store; case "$command" in approve|review|score|close|ship) LOCKING=1;; esac
case "$command" in
  memory|dream) store_command "$command" "$@";;
  stats|ship) "${command}_command" "$@";;
  new) new_feature "$@";;
  status)
    selected=; asjson=0
    for arg in "$@"; do case "$arg" in --json) [ "$asjson" -eq 0 ] || die 'duplicate --json' 2; asjson=1;; *) [ -z "$selected" ] || die 'status [slug] [--json]' 2; selected=$arg; valid_slug "$selected";; esac; done
    if [ "$asjson" -eq 1 ]; then printf '{"store":'; json "$STORE"; printf ',"human_gates":'; json "$gates"; printf ',"features":['
    else printf 'Store: %s · human_gates: %s · kit: %s\n' "$STORE" "$gates" "$(cat "$KIT/VERSION")"; fi
    names=(); if [ -n "$selected" ]; then feature "$selected"; names[0]=$selected; else for path in "$STORE"/work/*; do
      [ -d "$path" ] || continue; name=${path##*/}; if is_slug "$name"; then names[${#names[@]}]=$name; else err "skipped $name: not a valid slug"; fi
    done; fi
    links=$(follow_links); sep=; [ "$asjson" -eq 0 ] || NOW=$(date +%s)
    for name in "${names[@]}"; do
      [ -n "$selected" ] || feature "$name"
      derive
      if [ "$asjson" -eq 0 ]; then stage_now; printf '%s %s %s%s %s score=%s' "$slug" "$phase" "$STATE" "$stagenote" "$action" "${score:--}"; status_links; printf '\n'
      else
        printf '%s{"slug":' "$sep"; json "$slug"; printf ',"phase":'; json "$phase"; printf ',"state":'; json "$STATE"; printf ',"action":'; json "$action"; printf ',"score":'; json "$score"; printf ',"route":'; json "$dest"
        printf ',"returns_plan":%s,"returns_build":%s,"review_fails":%s' "$rp" "$rb" "$fails"; status_extra; status_links; printf '}'; sep=,
      fi
    done
    [ "$asjson" -eq 0 ] || printf ']}\n';;
  next) [ "$#" -eq 1 ] || die 'next <slug>' 2; feature "$1"; derive; stage_now; printf '%s %s%s: %s\n' "$STATE" "$phase" "$stagenote" "$action"; exit "$exitcode";;
  check|approve)
    if [ "$command" = check ]; then [ "$#" -eq 2 ] || die 'check intent|plan|ship|shipping <slug>' 2; case "$1" in intent|plan|ship|shipping) :;; *) die 'gate must be intent, plan, ship or shipping' 2;; esac
    else { [ "$#" -eq 4 ] || { [ "$#" -eq 6 ] && [ "$5" = --sha ] && [[ $6 =~ ^[0-9a-fA-F]{64}$ ]]; }; } || die 'approve intent|plan <slug> --human|--agent note [--sha hex]' 2; case "$1" in intent|plan) :;; *) die 'gate must be intent or plan' 2;; esac; fi
    which=$1; feature "$2"
    if [ "$command" = check ]; then if "gate_$which"; then printf 'GATE OPEN\n'; if [ "$which" = ship ]; then score_counts; [ -z "$blocked_display" ] || printf 'NOT VERIFIED %s\n' "$blocked_display"; fi; else printf 'GATE CLOSED: %s\n' "$greason"; exit 1; fi
    else
      mutable; [ -f "$F/.state" ] || die 'legacy feature cannot be approved'
      case "$3" in --human) who=human;; --agent) who=agent;; *) die 'choose --human or --agent' 2;; esac
      note=$(one_line "$4"); [ -n "$note" ] || die 'approval note required' 2
      if [ "$which" = plan ] && [ "$who" = agent ] && stopped; then die "stopped for the human: $stopreason; resume with approve plan --human"; fi
      read_intent; problems "$iproblems" || exit 1; problems "$questions" || exit 1
      if [ "$which" = intent ]; then
        if [ "$who" = agent ] && human_gate intent; then die 'intent needs --human approval'; fi; if [ "$who" = human ] && lnote=$(printf '%s' "${note//[\`*]/}" | tr '[:upper:]' '[:lower:]') && [ "$(printf '%s' "$lnote" | LC_ALL=C wc -c)" -ge 12 ] && [[ $answers == *"$lnote"* ]]; then die 'that note answers a blocking question; it does not approve this intent: show the human At a glance, Risks and any assumed How sure we are area, ask "is this what you want?" and record their reply'; fi
        hash=$(sha < "$F/intent.md"); [ "$#" -eq 4 ] || [ "$hash" = "$(printf '%s' "$6" | tr 'A-F' 'a-f')" ] || die 'intent.md changed since it was shown'; if [ "$ish" = "$hash" ] && ! { human_gate intent && [ "$iwho" != human ] && [ "$who" = human ]; }; then printf 'intent already approved\n'; exit; fi; problems "$cproblems" || exit 1
        event; intent="$hash $who $seq $ts $note"
      else
        gate_intent || die "$greason"; read_plan; problems "$pproblems" || exit 1
        if [ "$who" = agent ]; then human_gate plan && die 'plan needs --human approval'; [ -z "$risks" ] || die "risk flags need --human approval: $risks"; fi
        plan_history
        if [ "$who" = agent ]; then problems "$violations" || exit 1
        elif [ -n "$violations" ]; then
          annotation=; [ -z "$removed" ] || annotation="removed: $removed"; [ -z "$dropped" ] || annotation="${annotation}${annotation:+; }must dropped: $dropped"; [ -z "$loosened" ] || annotation="${annotation}${annotation:+; }optional from QA: $loosened"
          note="$note ($annotation)"; kept=; for id in $scored; do case "; $removed;" in *"; $id;"*) :;; *) kept="${kept}${kept:+ }$id";; esac; done; scored=$kept
          for id in $(printf '%s' "$removed" | tr ';' ' '); do withdrawn="${withdrawn}${withdrawn:+ }$id"; done
        fi
        hash=$(sha < "$F/PLAN.md"); [ "$#" -eq 4 ] || [ "$hash" = "$(printf '%s' "$6" | tr 'A-F' 'a-f')" ] || die 'PLAN.md changed since it was shown'
        if [ "$who" = agent ] && pending_plan && [ "$psh" = "$hash" ]; then die 'PLAN.md unchanged since Evidence routed to plan'; fi
        if [ "$psh" = "$hash" ] && [ "$pish" = "$ihash" ] && [ -z "$removed" ] && ! pending_plan && ! stopped; then
          if human_gate plan && [ "$pwho" != human ] && [ "$who" = human ]; then
            # Same inputs: upgrade the receipt without invalidating review or resetting its failure cap.
            problems "$uproblems" || exit 1
            event; plan="$hash $ihash $who $seq $ts $note"; save_state; log_event approve plan "human: $note"
            printf 'plan approved by human.\n'; exit
          fi
          printf 'plan already approved\n'; exit
        fi; problems "$uproblems" || exit 1
        # Only the human or a counted return to plan resets the review FAIL cap; an agent re-approval keeps it.
        keep=$fails; if [ "$who" = human ] || pending_plan; then keep=0; baseline=; local_causes=; proof_retries=0; rescue=; fi
        # The build's review PASS carries over when nothing it judged moved: every HEAD it bound is unchanged
        # and so is PLAN.md outside Scenarios, as when only a scenario or its procedure is retried.
        # A plan gap check that passed may add a round; any later round that is not PASS stops the carry.
        body=$(plan_body); carry=; read -r _ newbad _ < <(printf '%s\n' "$(verdicts "$rounds")")
        if [ "$verdict" = pass ] && [ "${newbad:-0}" = 0 ] && [ "$ventry" = "$entry" ] && [ "$planbody" = "$body" ] && [ "$pish" = "$ihash" ] && heads_unchanged; then
          case "$vnote" in 'carried: '*) carry=$vnote;; *) carry="carried: $vnote";; esac
        fi
        event; plan="$hash $ihash $who $seq $ts $note"; entry=$((entry+1)); fails=$keep; planbody=$body; planned=$newplanned
        if [ -n "$carry" ]; then review="pass $entry $seq $vsha $carry"; else review=; heads=; fi
        left=; for id in $withdrawn; do case " $scenarios " in *" $id "*) :;; *) left="${left}${left:+ }$id";; esac; done; withdrawn=$left
        # Rounds already in review.md (the plan gap check) cannot pass the build.
        read -r rounds _ < <(printf '%s\n' "$(verdicts)")
      fi
      save_state; log_event approve "$which" "$who: $note"; printf '%s approved. Run sdlc.sh next %s.\n' "$which" "$slug"
      [ -z "${carry:-}" ] || printf 'review PASS carried: the reviewed HEADs and PLAN.md outside Scenarios are unchanged. Phase 4: run QA, fill evidence.md, score.\n'
    fi;;
  review-scope)
    { [ "$#" -eq 1 ] || { [ "$#" -eq 2 ] && [ "$2" = --final ]; }; } || die 'review-scope slug [--final]' 2
    feature "$1"; mutable; gate_plan || die "$greason"
    read_intent; read_plan
    . "$KIT/lib/review-scope.sh"
    if [ -z "${2:-}$risks$uproblems" ] && [ "$itarget" = local ] && review_delta 2>/dev/null; then :
    else printf 'FULL review all changes, callers and unresolved findings independently.\n'; fi;;
  review)
    rusage='review <slug> pass|fail note, or review <slug> pass --uncommitted note; --repos "path ..." before the note names the repositories to bind'
    [ "$#" -ge 3 ] || die "$rusage" 2
    rslug=$1; rverdict=$2; shift 2; full_review=; cause_id=; uncommitted=; rrepos=
    # --repos replaces config repos: for this review only.
    while [ "$#" -gt 1 ]; do case "$1" in --full) [ -z "$full_review" ] || die "$rusage" 2; full_review=1; shift;;
      --local-cause)
      [ "$rverdict" = fail ] && [ -z "$cause_id" ] && [ "$#" -gt 2 ] && is_slug "$2" || die "$rusage" 2
      cause_id=$2; shift 2;;
      --uncommitted) [ -z "$uncommitted" ] || die "$rusage" 2; uncommitted=1; shift;;
      --repos) [ "$#" -gt 2 ] && [ -z "$rrepos" ] || die "$rusage" 2; rrepos=1; bound=$(one_line "$2"); boundby='review --repos'; shift 2;; *) die "$rusage" 2;; esac; done
    case "$1" in --full|--local-cause|--uncommitted|--repos) die "$rusage" 2;; esac
    [ -z "$rrepos" ] || [ -n "$bound" ] || die 'review --repos lists no repository: name one, or leave --repos out' 2
    set -- "$rslug" "$rverdict" "$1"; feature "$1"; mutable
    case "$2" in pass|fail) :;; *) die 'review verdict must be pass or fail' 2;; esac
    [ -z "$uncommitted$rrepos" ] || [ "$2" = pass ] || die '--uncommitted binds a PASS, as --repos does: review <slug> fail note' 2
    note=$(one_line "$3"); [ -n "$note" ] || die 'review note required' 2
    gate_plan || die "$greason"
    if [ "$2" = pass ] && [ -n "$local_causes" ] && [ -z "$full_review" ]; then
      die 'full independent final review required before PASS: review <slug> pass --full note'
    fi
    baseline=
    if [ -n "$cause_id" ]; then
      read_intent; read_plan
      [ "$itarget" = local ] && [ -z "$risks$uproblems" ] || repair_cap=0
    fi
    read -r nrounds _ actual_verdict < <(printf '%s\n' "$(verdicts)")
    [ -n "$actual_verdict" ] || die 'review.md has no VERDICT line'
    [ "$nrounds" -gt "$rounds" ] || die 'review.md has no new round since the last review or plan approval: the reviewer appends one'
    [ "$actual_verdict" = "$(printf '%s' "$2" | tr '[:lower:]' '[:upper:]')" ] || die "review.md's last VERDICT is $actual_verdict"
    vsha=$(git -C "$ROOT" rev-parse -q --verify HEAD 2>/dev/null) || vsha=-
    # Only a PASS binds heads: score needs one, and a FAIL is never scored.
    heads=; [ "$2" != pass ] || heads=$(review_heads)
    event; review="$2 $entry $seq $vsha $note"; rounds=$nrounds
    rescue=
    if [ "$rverdict" = fail ]; then
      # Unknown findings keep the conservative cap. Never reset a previous cap by changing mode.
      if [ -n "$cause_id" ] && [ "$repair_cap" -gt 0 ] && { [ "$fails" -eq 0 ] || [ -n "$local_causes" ]; }; then
        . "$KIT/lib/review-scope.sh"
        baseline=$(review_snapshot 2>/dev/null) || baseline=
        local_causes="${local_causes:+$local_causes }$cause_id"
        read -r total_local repeated < <(awk -v k="$cause_id" '{for(i=1;i<=NF;i++)if($i==k)n++;print NF,n}' <<< "$local_causes")
        if [ "$repeated" -eq 2 ] && [ "$total_local" -lt "$((3+repair_cap))" ]; then rescue=$cause_id; printf 'RESCUE astra-rescue %s\n' "$rescue"; fi
        if [ "$repeated" -gt "$fails" ]; then fails=$repeated; fi
        if [ "$total_local" -ge "$((3+repair_cap))" ]; then fails=3; fi
        printf 'local findings %s/%s, current cause %s (%s/3)\n' "$total_local" "$((3+repair_cap))" "$cause_id" "$repeated"
      else
        if [ -n "$local_causes" ]; then fails=$(awk '{print NF}' <<< "$local_causes"); local_causes=; fi
        fails=$((fails+1))
      fi
      printf 'review FAIL %s/3\n' "$fails"; [ "$fails" -lt 3 ] || printf '3 review FAILs this build: stop, the human decides\n'
    else printf 'review PASS. Phase 4: run QA, fill evidence.md, score.\n'; if printf '%s' "$heads" | awk -F'\t' '{for(j=1;j<NF;j+=2)if($j~/^[0-9a-f]+\+[0-9a-f]+$/)f=1}END{exit !f}'; then printf 'Uncommitted changes are bound, untracked unignored files included: a Commit must hold exactly those inside its path, on top of the reviewed HEAD. Amending or rebasing the reviewed HEAD itself needs a new review; a commit made on top of it may be reworded.\n'; fi; fi
    save_state; log_event review "$2" "round $nrounds${cause_id:+ cause=$cause_id}${rescue:+ adviser=astra-rescue}: $note";;
  score)
    attempt=; again=
    if [ "$#" -eq 3 ] && [ "$2" = --attempt ]; then
      case "$3" in 1|2) attempt=$3;; *) die 'invalid retry number' 2;; esac
    else [ "$#" -eq 1 ] || die 'score <slug> [--attempt N]' 2; fi
    feature "$1"; mutable; gate_plan || { rejudge && again=1; } || die "$greason"
    if [ -n "$attempt" ]; then
      [ "$dest" = evidence ] && [ "$rentry" = "$entry" ] && [ "$attempt" = "$proof_retries" ] && [ "$attempt" -le "$repair_cap" ] || die 'stale evidence retry'
    elif [ "$dest" = evidence ] && [ "$rentry" = "$entry" ]; then
      read_intent; read_plan; read_evidence
      route_current || die "score $slug --attempt $proof_retries required"
    fi
    read_intent; read_plan; read_evidence
    replay=0
    # A build return increments entry, so its unchanged evidence can replay until the next review.
    if [ "$rid" = "$eid" ] && [ "$dest" = build ] && [ "$entry" -eq "$((rentry+1))" ] && [ "$ventry" != "$entry" ]; then replay=1; fi
    if ! { [ "$verdict" = pass ] && [ "$ventry" = "$entry" ]; } && [ "$replay" -ne 1 ]; then die 'review PASS required for current build entry'; fi
    validate_evidence || exit 1; validate_commits; score_counts
    if { route_current && [ -z "$attempt$again" ]; } || [ "$replay" -eq 1 ]; then show_score; exit; fi
    scoring_entry=$entry
    local_gaps=1
    [ "$itarget" = local ] && [ "$target" = local ] && [ -z "$risks$uproblems" ] || local_gaps=0
    for ((i=0;i<total;i++)); do
      if [ "${results[i]}" = BLOCKED ] && [ "${causes[i]}" != local-evidence ]; then local_gaps=0; fi
    done
    if [ -n "$plan_ids" ]; then want=plan; reason="plan failures: $plan_ids"
    elif [ -n "$repeat_ids" ]; then want=plan; reason="$repeat_ids failed again after a build return"
    elif [ "$must_pass" -eq "$must_total" ] && [ "$((passed*100))" -ge "$((95*total))" ]; then want=deliver; reason='every must PASS; threshold met'
    elif [ "$nfails" -eq 0 ] && [ "$local_gaps" = 1 ] && [ -n "$blocked_display" ] && [ "$proof_retries" -lt "$repair_cap" ]; then
      proof_retries=$((proof_retries+1)); want=evidence; reason="local evidence $proof_retries/$repair_cap: $blocked_display"
    elif unverified_only; then want=deliver; reason='every must PASS'
    elif [ "$must_blocked" -eq 1 ] || [ "$nfails" -eq 0 ]; then want=human; reason="BLOCKED scenarios need the human: $held"
    else want=build; reason="code failures: $code_ids"; fi
    [ "$want" != deliver ] || [ -z "$blocked_display" ] || reason="$reason; not verified: $blocked_display"
    dest=$want; failed=$unproven
    case "$want" in
      plan) if [ "$rp" -ge 3 ]; then dest=human; reason="cap: 3 returns to plan; $reason"; else rp=$((rp+1)); reason="return $rp/3; $reason"; lastfail=; fi;;
      build) if [ "$rb" -ge 3 ]; then dest=human; reason="cap: 3 returns to build; $reason"; else rb=$((rb+1)); reason="return $rb/3: $(printf '%s' "$code_ids" | tr ',' ' ')"; entry=$((entry+1)); fails=0; local_causes=; rescue=; lastfail=$code_ids; fi;;
      deliver) lastfail=;;
    esac
    for id in "${ids[@]}"; do case " $scored " in *" $id "*) :;; *) scored="${scored}${scored:+ }$id";; esac; done
    repoids=$(repo_ids); event; route="$dest $eid $scoring_entry $seq $reason"; score="$passed/$total $pct must $must_pass/$must_total"; save_state; log_event score "$dest" "$display_score${fail_display:+ · fail $fail_display}${blocked_display:+ · blocked $blocked_display} · $reason"; show_score;;
  close) close_command "$@";;
  *) die "unknown command: $command" 2;;
esac
