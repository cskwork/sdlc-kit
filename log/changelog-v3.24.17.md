# sdlc-kit v3.24.17

## Cards with no recommended answer
- **[Get an AI suggestion] on the card**: a reply or choice card that has no `suggest`, no `choices --pick` and no command now says "No suggested reply yet" and offers one button. The AI reads the card and its documents and proposes the one line to send, with a short reason. The person sends it with [Send this reply], or edits it first with [Edit, then send]. A reply with a blank only the person can fill (`[name]`, `<link>`) has no one-click send.
- The suggestion is kept in the card's AI conversation, so it is still there after a reload.

## Agents ask with an answer
- `wait <id> "<question>" --suggest "<reply>"` sets the question and the recommended reply in one write.
- `wait` without a recommended answer, choice pick or command prints a note on stderr. The exit code is unchanged.
- AGENT.md: every `wait` carries the recommended answer.
