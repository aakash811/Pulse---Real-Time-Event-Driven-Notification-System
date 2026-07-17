import { createLogger } from "../../config/logger.js";
import type { Event } from "../../types.js";

const logger = createLogger({ module: "email-stub" });

export async function sendEmailNotification(
  userId: string,
  event: Omit<Event, "createdAt">,
): Promise<void> {
  logger.info(
    { userId, eventId: event.eventId, channel: event.channel },
    "[email-stub] Would send email notification to user",
  );
}
