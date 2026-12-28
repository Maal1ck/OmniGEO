/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type BBox = [number, number, number, number]; // [minX, minY, maxX, maxY]

export interface SpatialIndexItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  index: number;
}

interface STRNode {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  leaf: boolean;
  start: number;
  end: number;
  children?: STRNode[];
}

/**
 * Fast, zero-dependency packed Sort-Tile-Recursive (STR) R-tree for static bulk-loaded
 * bounding-box queries. Turns O(N * M) spatial joins into O((N + M) log M).
 */
export class PackedRTree {
  private readonly items: SpatialIndexItem[];
  private readonly root: STRNode | null;
  private readonly nodeSize: number;

  constructor(items: SpatialIndexItem[], nodeSize = 16) {
    this.nodeSize = Math.max(4, nodeSize);
    this.items = items.slice();
    this.root = this.items.length > 0 ? this.build(this.items) : null;
  }

  get size(): number {
    return this.items.length;
  }

  private build(items: SpatialIndexItem[]): STRNode {
    const n = items.length;
    if (n <= this.nodeSize) {
      return this.createLeaf(items, 0, n);
    }

    const leaves: STRNode[] = [];
    const sliceCount = Math.ceil(Math.sqrt(n / this.nodeSize));
    const sliceCapacity = sliceCount * this.nodeSize;

    items.sort((a, b) => a.minX - b.minX);

    for (let i = 0; i < n; i += sliceCapacity) {
      const sliceEnd = Math.min(i + sliceCapacity, n);
      const slice = items.slice(i, sliceEnd);
      slice.sort((a, b) => a.minY - b.minY);

      for (let k = 0; k < slice.length; k++) {
        items[i + k] = slice[k];
      }

      for (let j = i; j < sliceEnd; j += this.nodeSize) {
        const end = Math.min(j + this.nodeSize, sliceEnd);
        leaves.push(this.createLeaf(items, j, end));
      }
    }

    let level = leaves;
    while (level.length > 1) {
      const nextLevel: STRNode[] = [];
      for (let i = 0; i < level.length; i += this.nodeSize) {
        const children = level.slice(i, Math.min(i + this.nodeSize, level.length));
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let c = 0; c < children.length; c++) {
          const child = children[c];
          if (child.minX < minX) minX = child.minX;
          if (child.minY < minY) minY = child.minY;
          if (child.maxX > maxX) maxX = child.maxX;
          if (child.maxY > maxY) maxY = child.maxY;
        }
        nextLevel.push({
          minX,
          minY,
          maxX,
          maxY,
          leaf: false,
          start: 0,
          end: 0,
          children,
        });
      }
      level = nextLevel;
    }

    return level[0];
  }

  private createLeaf(items: SpatialIndexItem[], start: number, end: number): STRNode {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = start; i < end; i++) {
      const item = items[i];
      if (item.minX < minX) minX = item.minX;
      if (item.minY < minY) minY = item.minY;
      if (item.maxX > maxX) maxX = item.maxX;
      if (item.maxY > maxY) maxY = item.maxY;
    }
    return { minX, minY, maxX, maxY, leaf: true, start, end };
  }

  /**
   * Returns indices of all indexed items whose bounding box intersects [minX, minY, maxX, maxY].
   */
  search(minX: number, minY: number, maxX: number, maxY: number): number[] {
    const results: number[] = [];
    if (!this.root) return results;

    const stack: STRNode[] = [this.root];
    const items = this.items;

    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxX < minX || node.minX > maxX || node.maxY < minY || node.minY > maxY) {
        continue;
      }

      if (node.leaf) {
        for (let i = node.start; i < node.end; i++) {
          const item = items[i];
          if (item.maxX >= minX && item.minX <= maxX && item.maxY >= minY && item.minY <= maxY) {
            results.push(item.index);
          }
        }
      } else if (node.children) {
        const children = node.children;
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          if (child.maxX >= minX && child.minX <= maxX && child.maxY >= minY && child.minY <= maxY) {
            stack.push(child);
          }
        }
      }
    }

    return results;
  }

  /**
   * Streams matching item indices to a callback and stops early when the callback returns true.
   * Avoids allocating an array when only the first matching feature is needed.
   */
  searchSome(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (index: number) => boolean
  ): boolean {
    if (!this.root) return false;

    const stack: STRNode[] = [this.root];
    const items = this.items;

    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxX < minX || node.minX > maxX || node.maxY < minY || node.minY > maxY) {
        continue;
      }

      if (node.leaf) {
        for (let i = node.start; i < node.end; i++) {
          const item = items[i];
          if (item.maxX >= minX && item.minX <= maxX && item.maxY >= minY && item.minY <= maxY) {
            if (visitor(item.index)) return true;
          }
        }
      } else if (node.children) {
        const children = node.children;
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          if (child.maxX >= minX && child.minX <= maxX && child.maxY >= minY && child.minY <= maxY) {
            stack.push(child);
          }
        }
      }
    }

    return false;
  }
}
