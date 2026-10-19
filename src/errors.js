// One error type for expected failures. The message IS the code, exactly like
// your existing Error("SOLD_OUT"), so tests can check either .message or .code.
class DomainError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

module.exports = { DomainError };
