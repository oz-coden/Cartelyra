/** Priority queue for the frontier of a single search. */
export class MinHeap<T> {
  private readonly items: T[] = [];
  constructor(private readonly before: (a: T, b: T) => boolean) {}

  push(value: T) {
    const a = this.items;
    let i = a.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(value, a[parent])) break;
      a[i] = a[parent];
      i = parent;
    }
    a[i] = value;
  }

  pop(): T | undefined {
    const a = this.items;
    if (a.length < 2) return a.pop();
    const first = a[0], last = a.pop()!;
    let i = 0;
    while (2 * i + 1 < a.length) {
      let child = 2 * i + 1;
      if (child + 1 < a.length && this.before(a[child + 1], a[child])) child++;
      if (!this.before(a[child], last)) break;
      a[i] = a[child];
      i = child;
    }
    a[i] = last;
    return first;
  }
}
