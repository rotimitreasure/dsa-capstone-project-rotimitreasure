const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeSort } = require("./sorting");

const byNumber = (a, b) => a - b;

test("mergeSort sorts numbers from smallest to largest", () => {
  assert.deepEqual(mergeSort([5, 2, 9, 1, 5, 6, 0], byNumber), [0, 1, 2, 5, 5, 6, 9]);
});

test("mergeSort handles an empty list and a single item", () => {
  assert.deepEqual(mergeSort([], byNumber), []);
  assert.deepEqual(mergeSort([7], byNumber), [7]);
});

test("mergeSort returns a NEW array and leaves the original untouched", () => {
  const original = Object.freeze([3, 1, 2]);
  const sorted = mergeSort(original, byNumber);
  assert.deepEqual(sorted, [1, 2, 3]);
  assert.deepEqual([...original], [3, 1, 2]);
  assert.notEqual(sorted, original);
  const alreadySorted = [1, 2];
  assert.notEqual(mergeSort(alreadySorted, byNumber), alreadySorted);
});

test("mergeSort is stable: equal items keep their original order", () => {
  const people = [
    { name: "a", age: 30 },
    { name: "b", age: 20 },
    { name: "c", age: 30 },
    { name: "d", age: 20 },
    { name: "e", age: 30 },
  ];
  const sorted = mergeSort(people, (x, y) => x.age - y.age);
  assert.deepEqual(sorted.map((p) => p.name), ["b", "d", "a", "c", "e"]);
});

test("mergeSort matches a known-good answer on 500 numbers", () => {
  const numbers = Array.from({ length: 500 }, (_, i) => (i * 7919) % 211);
  const expected = [...numbers].sort(byNumber); // fine to use .sort in a TEST
  assert.deepEqual(mergeSort(numbers, byNumber), expected);
});

test("mergeSort rejects bad input with VALIDATION", () => {
  assert.throws(() => mergeSort("nope", byNumber), { code: "VALIDATION" });
  assert.throws(() => mergeSort([1, 2], undefined), { code: "VALIDATION" });
});
