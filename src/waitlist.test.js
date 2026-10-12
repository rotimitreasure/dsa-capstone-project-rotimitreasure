const test = require("node:test");
const assert = require("node:assert/strict");

const { WaitlistQueue } = require("./waitlist");

test("waitlist serves people in FIFO order", () => {
  const queue = new WaitlistQueue();

  queue.enqueue("Ada");
  queue.enqueue("Chidi");
  queue.enqueue("Emeka");

  assert.equal(queue.dequeue(), "Ada");
  assert.equal(queue.dequeue(), "Chidi");
  assert.equal(queue.dequeue(), "Emeka");
});

test("dequeue returns null when the waitlist is empty", () => {
  const queue = new WaitlistQueue();

  assert.equal(queue.dequeue(), null);
});

test("peek shows the first person without removing them", () => {
  const queue = new WaitlistQueue();

  queue.enqueue("Ada");
  queue.enqueue("Chidi");

  assert.equal(queue.peek(), "Ada");
  assert.equal(queue.peek(), "Ada");
  assert.equal(queue.size, 2);
});
