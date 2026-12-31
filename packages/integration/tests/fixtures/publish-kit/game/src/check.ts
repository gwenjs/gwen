import { fallOf } from "@publish-kit/drops";

/** A speed below zero, which the kit warns of in dev. No bundler knows its value. */
export const checked = fallOf(-1 - Math.random());
