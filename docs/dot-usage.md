# Using Dot with Minha Rotina

## Connect once

Ask Dot to open <https://pirestracker-nine.vercel.app> in its browser. If it needs a login, take over the browser and complete the app's GitHub sign-in yourself, then return control. Dot's browser has its own session, separate from your personal browser.

Do not give Dot Supabase keys or passwords in chat. The app login is enough to use the interface.

## Instructions for Dot

Paste this into Dot's instructions:

> Help me keep my routine realistic and review my progress when I ask. Use Minha Rotina at https://pirestracker-nine.vercel.app as the source of truth. Review the routine and completion history, then summarize patterns and suggest small schedule adjustments that fit my current commitments. Ask before changing recurring activities or marking/unmarking a completion. Do not open or inspect the Finance section unless I explicitly ask. Treat estimates and old schedule entries as uncertain; ask me when a detail matters.

## Use it on demand

Examples:

- “Review this week's study and gym progress. Tell me what went well and suggest one realistic adjustment.”
- “Help me rearrange Thursday's study time around my class. Show me the proposed change before editing.”
- “I completed today's study session. Mark it complete for today.”

Routine updates and completion records are saved by the app to Supabase. Dot should use the app interface while signed in; this document does not grant database access or create an automatic check-in.
