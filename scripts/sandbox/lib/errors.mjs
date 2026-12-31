export class SandboxError extends Error {
    constructor(message) {
        super(message);
        this.name = "SandboxError";
    }
}
