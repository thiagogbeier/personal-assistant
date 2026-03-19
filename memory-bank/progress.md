# Progress

## Done

- [x] Initialize project (TypeScript, ESM, dependencies)
- [x] Config loader (dotenv, user allowlist, system prompt)
- [x] Session manager (per-chat Copilot sessions, resume/create/reset)
- [x] Copilot bridge (send messages, collect responses)
- [x] Telegram bot (grammy, commands, auth middleware, typing indicators)
- [x] Custom tools (get_current_time, set_reminder, list_reminders, run_local_command)
- [x] Entry point with graceful shutdown

## Doing

- [ ] Testing with real Telegram bot token

## Next

- [ ] Add streaming responses (edit Telegram messages as chunks arrive)
- [ ] Add image/document support via Copilot SDK attachments
- [ ] Add more custom tools (web search, calendar, notes)
- [ ] Add inline keyboard for common actions
- [ ] Deploy to server (headless CLI mode)