/** An expected error with an HTTP status, shown to the user as-is. */
export class DomainError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
