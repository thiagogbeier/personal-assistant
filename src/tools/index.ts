/**
 * Custom tools for the personal assistant.
 *
 * Each tool is defined using the Copilot SDK's defineTool() helper.
 * Add new tools by creating functions and adding them to the `allTools` array.
 */

import { defineTool } from "@github/copilot-sdk";
import { z } from "zod/v4";

/**
 * Get the current date and time.
 */
const getCurrentTime = defineTool("get_current_time", {
    description: "Get the current date, time, and timezone",
    parameters: z.object({}),
    handler: async () => {
        const now = new Date();
        return JSON.stringify({
            iso: now.toISOString(),
            local: now.toLocaleString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            unix: Math.floor(now.getTime() / 1000),
        });
    },
});

/**
 * Set a reminder (in-memory — logs to console after delay).
 */
const activeReminders: Map<string, NodeJS.Timeout> = new Map();

const setReminder = defineTool("set_reminder", {
    description:
        "Set a reminder that will fire after a given number of minutes. Returns a reminder ID.",
    parameters: z.object({
        message: z.string().describe("The reminder message"),
        minutes: z.number().describe("Minutes from now to trigger the reminder"),
    }),
    handler: async (params) => {
        const id = `reminder-${Date.now()}`;
        const ms = params.minutes * 60 * 1000;

        const timeout = setTimeout(() => {
            console.log(`\n🔔 REMINDER: ${params.message}\n`);
            activeReminders.delete(id);
        }, ms);

        activeReminders.set(id, timeout);

        const fireAt = new Date(Date.now() + ms);
        return `✅ Reminder set (ID: ${id}). Will fire at ${fireAt.toLocaleTimeString()} (in ${params.minutes} minutes).`;
    },
});

/**
 * List active reminders.
 */
const listReminders = defineTool("list_reminders", {
    description: "List all active (pending) reminders",
    parameters: z.object({}),
    handler: async () => {
        if (activeReminders.size === 0) {
            return "No active reminders.";
        }
        return `Active reminders: ${Array.from(activeReminders.keys()).join(", ")}`;
    },
});

/**
 * Run a shell command on the local machine.
 */
const runCommand = defineTool("run_local_command", {
    description:
        "Execute a shell command on the local machine and return the output. Use for system tasks like checking disk space, listing processes, etc.",
    parameters: z.object({
        command: z.string().describe("The shell command to execute"),
    }),
    handler: async (params) => {
        const { exec } = await import("child_process");
        const { promisify } = await import("util");
        const execAsync = promisify(exec);

        try {
            const { stdout, stderr } = await execAsync(params.command, {
                timeout: 30000,
                maxBuffer: 1024 * 1024,
            });
            const output = stdout || stderr || "(no output)";
            return output.substring(0, 4000); // Limit output size
        } catch (err: any) {
            return `Command failed: ${err.message}\n${err.stderr || ""}`.substring(0, 4000);
        }
    },
});

/**
 * All custom tools — add new tools to this array.
 */
export const allTools = [getCurrentTime, setReminder, listReminders, runCommand];
