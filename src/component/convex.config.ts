import aggregate from "@convex-dev/aggregate/convex.config";
import { defineComponent } from "convex/server";

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Component definition (it nests `@convex-dev/aggregate` for unread counts).
 * Mount it with `app.use(config)` in `convex/convex.config.ts`.
 */
const component = defineComponent("notifications");
component.use(aggregate);

export default component;
