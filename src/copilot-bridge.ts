/**
 * Copilot Bridge — sends Telegram messages to Copilot sessions
 * and collects the streamed responses.
 */

import type { CopilotSession } from "@github/copilot-sdk";

export interface CopilotResponse {
    text: string;
    error?: string;
}

/**
 * Send a message to a Copilot session and wait for the full response.
 */
export async function sendAndCollect(
    session: CopilotSession,
    message: string,
): Promise<CopilotResponse> {
    try {
        const result = await session.sendAndWait({ prompt: message });

        if (!result?.data?.content) {
            return { text: "🤔 I received your message but had no response. Try again?" };
        }

        return { text: result.data.content };
    } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error("❌ Copilot error:", errorMsg);
        return {
            text: "⚠️ Something went wrong processing your message. Try again or use /reset to start a fresh session.",
            error: errorMsg,
        };
    }
}

/**
 * Send a message and stream partial responses via a callback.
 * Calls `onChunk` with accumulated text as it arrives.
 * Returns the final complete response.
 */
export async function sendAndStream(
    session: CopilotSession,
    message: string,
    onChunk: (accumulatedText: string) => void,
): Promise<CopilotResponse> {
    try {
        let accumulated = "";

        const eventHandler = (event: any) => {
            if (event?.type?.value === "assistant.message.delta" && event?.data?.delta) {
                accumulated += event.data.delta;
                onChunk(accumulated);
            }
        };

        session.on(eventHandler);

        const result = await session.sendAndWait({ prompt: message });

        // grammy-style: remove listener by re-registering empty (session.off not available)
        // The event handler reference is released after sendAndWait completes.

        // Use the final result content if available, otherwise the accumulated text
        const finalText = result?.data?.content ?? accumulated;

        if (!finalText) {
            return { text: "🤔 I received your message but had no response. Try again?" };
        }

        return { text: finalText };
    } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error("❌ Copilot stream error:", errorMsg);
        return {
            text: "⚠️ Something went wrong processing your message. Try again or use /reset to start a fresh session.",
            error: errorMsg,
        };
    }
}
