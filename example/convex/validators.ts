import { v } from "convex/values";

/** Opaque host payload, passed to the client unchanged so its `payloadValidator` decides. */
export const payloadValue = v.any();

export const notificationView = v.object({
  createdAt: v.number(),
  notificationId: v.string(),
  payload: v.optional(payloadValue),
  readAt: v.optional(v.number()),
  subjectRef: v.string(),
  type: v.string(),
});

export const paginated = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(notificationView),
  pageStatus: v.optional(
    v.union(
      v.literal("SplitRecommended"),
      v.literal("SplitRequired"),
      v.null(),
    ),
  ),
  splitCursor: v.optional(v.union(v.string(), v.null())),
});
