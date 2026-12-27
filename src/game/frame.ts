/**
 * The order things happen within one frame, whatever order React mounted them in.
 * Any priority above zero also tells React Three Fiber that we do the drawing ourselves.
 */
export const Phase = { simulate: 1, camera: 2, character: 3, effects: 4, light: 5, ocean: 6, draw: 10, measure: 11 } as const
