class WaitlistNode {
  constructor(person) {
    this.person = person;
    this.next = null;
  }
}

class WaitlistQueue {
  constructor() {
    this.head = null;
    this.tail = null;
    this.size = 0;
  }

  enqueue(person) {
    const newNode = new WaitlistNode(person);

    if (this.head === null) {
      this.head = newNode;
      this.tail = newNode;
    } else {
      this.tail.next = newNode;
      this.tail = newNode;
    }

    this.size += 1;
  }

  dequeue() {
    if (this.head === null) {
      return null;
    }

    const person = this.head.person;
    this.head = this.head.next;

    if (this.head === null) {
      this.tail = null;
    }

    this.size -= 1;

    return person;
  }

  peek() {
    if (this.head === null) {
      return null;
    }

    return this.head.person;
  }

  isEmpty() {
    return this.head === null;
  }
}

module.exports = {
  WaitlistQueue
};
