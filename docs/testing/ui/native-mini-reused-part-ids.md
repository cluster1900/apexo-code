# BUG-20261203-001 Native mini drops replies that reuse a part ID

## Scope and reproduction

Configure MiniMax-M3.1-Flash as an OpenAI-compatible provider, start `apexo --mini --session-protocol native`, and send two prompts requesting distinct short replies. The second reply was present in the durable assistant message, but mini showed the turn summary with no response text. The live transcript should show both replies in order.

## Root cause and fix

The provider reused `text-0` in two assistant messages. The mini transport and its scrollback reducer used the raw part ID across the entire session, so the second message's part matched an already completed part. The mini transport now scopes each assistant part ID to its message and part type for both live updates and replay. Tool call IDs still come from the native transcript.

## Verification

`bun script/grok-native-local-terminal.mjs` passed from `packages/apexo`, including the second prompt. A real PTY run with MiniMax confirmed that both replies appeared in mini and were saved under their respective assistant messages. The composer remained responsive after terminal resize. Compatibility mini and both fullscreen transports also displayed and saved two MiniMax replies during the acceptance run.
