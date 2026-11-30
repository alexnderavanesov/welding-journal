// Change with the result shape: server calculations and browser queries must
// never reuse a result that lacks fields required by the current interface.
export const STATISTICS_RESULT_VERSION = 38
export const STATISTICS_CACHE_NAMESPACE = `statistics:v${STATISTICS_RESULT_VERSION}:scope2`
