// A merge sort written by hand. We do NOT use Array.prototype.sort here.
//
// Big O: O(n log n) time in every case, O(n) extra memory.
// Stable: when compare(a, b) is 0, the item that came first stays first.
// Pure: returns a NEW array and never touches the one it was given.

const { DomainError } = require("./errors");

function mergeSort(items, compare) {
  if (!Array.isArray(items)) {
    throw new DomainError("VALIDATION");
  }
  if (typeof compare !== "function") {
    throw new DomainError("VALIDATION");
  }
  return sortCopy(items, compare);
}

// Always returns a fresh array, even for 0 or 1 items.
function sortCopy(items, compare) {
  if (items.length <= 1) return items.slice();
  const middle = Math.floor(items.length / 2);
  const left = sortCopy(items.slice(0, middle), compare);
  const right = sortCopy(items.slice(middle), compare);
  return merge(left, right, compare);
}

function merge(left, right, compare) {
  const result = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    // "<= 0" is what makes the sort stable: on a tie, take from the LEFT first.
    if (compare(left[i], right[j]) <= 0) {
      result.push(left[i]);
      i += 1;
    } else {
      result.push(right[j]);
      j += 1;
    }
  }
  while (i < left.length) result.push(left[i++]);
  while (j < right.length) result.push(right[j++]);
  return result;
}

module.exports = { mergeSort };
