# Product Context

## Overview

Telegram bot that bridges user messages to persistent GitHub Copilot SDK sessions, providing an AI-powered personal assistant with access to the local file system, shell commands, and extensible custom tools.

## Core Features

- Conversational AI via Copilot SDK (all models available through Copilot CLI)
- Persistent sessions per Telegram chat (survive bot restarts)
- Built-in Copilot tools (file operations, git, web) enabled by default
- Custom tools: get_current_time, set_reminder, list_reminders, run_local_command
- User authorization via allowlist
- Long message splitting for Telegram's 4096 char limit

## Technical Stack

- TypeScript / Node.js (ESM)
- @github/copilot-sdk — Copilot CLI agent runtime
- grammy — Telegram Bot API framework
- zod — schema validation for tool parameters
- dotenv — environment configuration