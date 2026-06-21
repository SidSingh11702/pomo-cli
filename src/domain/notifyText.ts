/**
 * Notification text composition — pure builders for the desktop-notification
 * `{ title, message }` pairs fired at block and break boundaries.
 *
 * Mirrors the Notifier-content concern from the design document. These
 * functions are pure: they perform no I/O (the actual `node-notifier` call and
 * sound playback live in the adapter layer) and depend only on their inputs.
 *
 * When a work block carries a task label, the composed completion message
 * includes that label as a substring so the user can tell which task just
 * finished (Requirement 3.4, design Property 6). A label is considered present
 * only when it is non-null and non-empty; an empty or whitespace-only-but-empty
 * label is treated as absent and produces a generic message.
 *
 * See design.md "Components & Interfaces → Adapters → Notifier" and
 * "Correctness Properties → Property 6".
 */

/** A composed desktop notification: a short title and a longer message body. */
export interface NotificationText {
  title: string;
  message: string;
}

/**
 * True when a task label is present and usable — non-null and non-empty.
 *
 * An empty string carries no information, so it is treated as "no label" and
 * yields a generic message rather than an empty fragment.
 */
function hasLabel(taskLabel: string | null): taskLabel is string {
  return taskLabel !== null && taskLabel.length > 0;
}

/**
 * Compose the notification fired when a work block completes.
 *
 * When `taskLabel` is present (non-null, non-empty), the returned `message`
 * contains that label as a substring; otherwise a generic work-ended message
 * is produced.
 *
 * @param taskLabel The task label associated with the work block, or `null`.
 * @returns The work-ended notification `{ title, message }`.
 */
export function workEndedNotification(
  taskLabel: string | null,
): NotificationText {
  const title = "Work block complete";
  const message = hasLabel(taskLabel)
    ? `Time for a break — you finished "${taskLabel}".`
    : "Time for a break.";
  return { title, message };
}

/**
 * Compose the notification fired when a break completes.
 *
 * When `taskLabel` is present (non-null, non-empty), the returned `message`
 * contains that label as a substring (e.g. to cue the next task); otherwise a
 * generic break-ended message is produced.
 *
 * @param taskLabel The task label to surface for the upcoming work block, or
 *   `null` when none is set.
 * @returns The break-ended notification `{ title, message }`.
 */
export function breakEndedNotification(
  taskLabel: string | null,
): NotificationText {
  const title = "Break over";
  const message = hasLabel(taskLabel)
    ? `Back to work — "${taskLabel}".`
    : "Back to work.";
  return { title, message };
}
