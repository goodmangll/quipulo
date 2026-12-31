/** See withBundleFreshnessCheck.js. Types only; logic is not duplicated. */
declare const plugin: ((config: unknown) => unknown) & {
    /** The snippet appended to build.gradle (for unit tests) */
    buildSnippet: () => string;
    MARK: string;
};
export = plugin;
